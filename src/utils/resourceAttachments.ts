import path from 'node:path';
import { Schema, Types } from 'mongoose';
import { z } from 'zod';
import { AppError } from '../errors/AppError.js';
import type { IUploadedFile } from '../types/uploaded-file.type.js';
import { uploadFile } from './fileUpload.js';

/**
 * Additional files on a free resource (PYQ, mind map): answer sheets, mark
 * schemes, solutions, notes… Each has a label shown to visitors and is released
 * by the same lead-form unlock as the resource's main file.
 *
 * Multipart fields understood on create/update:
 *   attachments        the new files (repeatable)
 *   attachmentLabels   JSON array of labels, one per new file, same order
 *   attachmentsKeep    JSON array of { id, label } for existing files to keep,
 *                      in display order. Existing files not listed are removed.
 *                      Omit it to leave existing files untouched.
 */

export const MAX_ATTACHMENTS = 10;

export interface IResourceAttachment {
  _id: Types.ObjectId;
  label: string;
  file: IUploadedFile;
}

const AttachmentFileSchema = new Schema<IUploadedFile>(
  {
    url: { type: String, required: true, trim: true },
    storageKey: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    originalName: { type: String, required: true, trim: true },
    size: { type: Number, required: true, min: 0 },
    extension: { type: String, required: true, trim: true, lowercase: true },
    uploadedAt: { type: Date, required: true, default: Date.now },
    etag: { type: String, trim: true },
    width: { type: Number, min: 0 },
    height: { type: Number, min: 0 },
    pages: { type: Number, min: 0 },
  },
  { _id: false },
);

/** Keeps its own _id so the admin form can rename or remove one file. */
export const ResourceAttachmentSchema = new Schema<IResourceAttachment>({
  label: { type: String, required: true, trim: true, maxlength: 80 },
  file: { type: AttachmentFileSchema, required: true },
});

// ─── accepted file types ──────────────────────────────────────────────────────

const ALLOWED: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
};

export const ATTACHMENT_TYPES_LABEL = 'PDF, PNG, JPG or WEBP';

/** Multer pre-check on the client-sent type and extension. */
export const isAllowedAttachment = (file: Express.Multer.File): boolean =>
  Boolean(ALLOWED[file.mimetype]?.includes(path.extname(file.originalname).toLowerCase()));

/** Real file type from its first bytes, so a renamed file cannot slip through. */
const sniff = (buffer?: Buffer): string | null => {
  if (!buffer || buffer.length < 12) return null;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return null;
};

const assertAttachmentFile = (file: Express.Multer.File): void => {
  if (sniff(file.buffer) !== file.mimetype) {
    throw new AppError(
      `"${file.originalname}" is not a valid ${ATTACHMENT_TYPES_LABEL} file`,
      400,
      'BAD_REQUEST',
    );
  }
};

// ─── request fields ───────────────────────────────────────────────────────────

const jsonField = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => {
    if (typeof v !== 'string') return v;
    if (!v.trim()) return undefined;
    try {
      return JSON.parse(v);
    } catch {
      return v; // fails the schema below with a clear message
    }
  }, schema);

const labelSchema = z.string().trim().max(80, 'File labels must be 80 characters or fewer');

/** Spread into a create/update zod schema. */
export const attachmentInputShape = {
  attachmentLabels: jsonField(z.array(labelSchema).max(MAX_ATTACHMENTS).optional()),
  attachmentsKeep: jsonField(
    z
      .array(z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid file id'), label: labelSchema }))
      .max(MAX_ATTACHMENTS)
      .optional(),
  ),
};

export interface AttachmentInput {
  attachmentLabels?: string[];
  attachmentsKeep?: { id: string; label: string }[];
}

// ─── building the new list ────────────────────────────────────────────────────

/** "answer-sheet_2024.pdf" → "answer sheet 2024" */
const labelFromName = (name: string): string =>
  path.basename(name, path.extname(name)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Additional file';

type StoredAttachment = { _id?: Types.ObjectId; label: string; file: IUploadedFile };

/**
 * Works out the resource's attachment list after a create/update and uploads
 * the new files. Returns:
 *   attachments  the final list to save (or undefined: leave the field as is)
 *   uploadedKeys storage keys uploaded now (delete them if saving fails)
 *   removedKeys  storage keys dropped (delete them once saving succeeded)
 */
export const applyAttachmentChanges = async (opts: {
  existing: StoredAttachment[];
  input: AttachmentInput;
  newFiles: Express.Multer.File[];
  folder: string;
  resourceTitle: string;
  uploadedKeys: string[];
}): Promise<{ attachments?: StoredAttachment[]; removedKeys: string[] }> => {
  const { existing, input, newFiles, folder, resourceTitle, uploadedKeys } = opts;
  if (input.attachmentsKeep === undefined && newFiles.length === 0) {
    return { attachments: undefined, removedKeys: [] };
  }

  newFiles.forEach(assertAttachmentFile);

  // Existing files to keep, in the order sent, with their (possibly new) labels.
  const byId = new Map(existing.map((a) => [String(a._id), a]));
  const keepList = input.attachmentsKeep ?? existing.map((a) => ({ id: String(a._id), label: a.label }));
  const kept: StoredAttachment[] = keepList.map(({ id, label }) => {
    const current = byId.get(id);
    if (!current) throw new AppError('One of the files to keep no longer exists. Reload and try again.', 400, 'BAD_REQUEST');
    return { _id: current._id, label: label || current.label, file: current.file };
  });
  const keptIds = new Set(kept.map((a) => String(a._id)));
  const removedKeys = existing.filter((a) => !keptIds.has(String(a._id))).map((a) => a.file.storageKey);

  if (kept.length + newFiles.length > MAX_ATTACHMENTS) {
    throw new AppError(`A resource can have at most ${MAX_ATTACHMENTS} additional files`, 400, 'VALIDATION_ERROR');
  }

  const added: StoredAttachment[] = [];
  for (const [index, file] of newFiles.entries()) {
    const label = input.attachmentLabels?.[index]?.trim() || labelFromName(file.originalname);
    const stored = await uploadFile(file, folder, `${resourceTitle} ${label}`);
    uploadedKeys.push(stored.storageKey);
    added.push({ label, file: stored });
  }

  return { attachments: [...kept, ...added], removedKeys };
};

/** Public metadata (no file location) – safe to show before the visitor unlocks. */
export const ATTACHMENT_PUBLIC_FIELDS =
  'attachments._id attachments.label attachments.file.size attachments.file.mimeType attachments.file.extension attachments.file.pages';

/** File locations released to visitors after the lead-form unlock. */
export const toAttachmentAccess = (attachments: StoredAttachment[] = []) =>
  attachments.map((a) => ({
    id: String(a._id),
    label: a.label,
    file: {
      url: a.file.url,
      originalName: a.file.originalName,
      mimeType: a.file.mimeType,
      size: a.file.size,
    },
  }));
