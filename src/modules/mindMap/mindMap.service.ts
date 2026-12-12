import sharp from 'sharp';
import { MindMap } from './mindMap.model.js';
import type { AccessInput, CreateMindMapInput, UpdateMindMapInput } from './mindMap.validation.js';
import { resolveResourceAccess } from '../../utils/resourceAccess.js';
import { AppError } from '../../errors/AppError.js';
import { deleteFile, uploadFile } from '../../utils/fileUpload.js';
import { logger } from '../../config/logger.js';
import {
  ATTACHMENT_PUBLIC_FIELDS,
  applyAttachmentChanges,
  toAttachmentAccess,
} from '../../utils/resourceAttachments.js';
import {
  assertCategoryExists,
  escapeRegex,
  liveFilter,
  notFound,
  pageMeta,
  paginate,
  resolveCategoryId,
  resolvePublishing,
  statusFilter,
  uniqueSlug,
  withPublishView,
  type PublishStatus,
} from '../../utils/publishing.js';

const CATEGORY_FIELDS = 'name slug';
const UPLOAD_FOLDER = 'mind-maps';

interface ListParams {
  category?: string;
  search?: string;
  page: number;
  limit: number;
  status?: PublishStatus;
}

// Public payloads never expose the file location – it is only released by
// `requestAccess` after the visitor has filled the lead form.
const PUBLIC_SELECT = `title slug description category topic keywords seoTitle seoDescription accessCount publishedAt publishAt createdAt file.size file.mimeType file.extension file.pages file.width file.height ${ATTACHMENT_PUBLIC_FIELDS}`;

/** Every stored file of a mind map: the map and its additional files. */
const storageKeysOf = (m: { file?: { storageKey?: string }; attachments?: { file?: { storageKey?: string } }[] }) =>
  [m.file?.storageKey, ...(m.attachments ?? []).map((a) => a.file?.storageKey)].filter(
    (key): key is string => Boolean(key),
  );

/** Accepted mind map formats, checked by magic bytes rather than the client-sent type. */
const sniff = (buffer?: Buffer): string | null => {
  if (!buffer || buffer.length < 12) return null;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
};

const assertMindMapFile = (file: Express.Multer.File): void => {
  const detected = sniff(file.buffer);
  if (!detected || detected !== file.mimetype) {
    throw new AppError('Upload a PNG, JPG, WEBP or PDF file', 400, 'BAD_REQUEST');
  }
};

const cleanupKey = async (storageKey?: string): Promise<void> => {
  if (!storageKey) return;
  try {
    await deleteFile(storageKey);
  } catch (error) {
    logger.warn({ err: error, storageKey }, 'Failed to delete stored mind map file');
  }
};

const buildFilter = async (params: ListParams, publicOnly: boolean) => {
  const and: Record<string, unknown>[] = [];

  if (publicOnly) and.push(liveFilter());
  else {
    const sf = statusFilter(params.status);
    if (sf) and.push(sf);
  }

  const categoryId = await resolveCategoryId(params.category);
  if (categoryId === null) return null;
  if (categoryId) and.push({ category: categoryId });

  if (params.search) {
    const rx = new RegExp(escapeRegex(params.search), 'i');
    and.push({ $or: [{ title: rx }, { topic: rx }, { keywords: rx }] });
  }

  return and.length ? { $and: and } : {};
};

const resolveSlug = async (slug: string | undefined, title: string, excludeId?: string) => {
  if (slug) {
    if ((await uniqueSlug(MindMap, slug, excludeId)) !== slug) {
      throw new AppError('That slug is already in use', 400, 'VALIDATION_ERROR');
    }
    return slug;
  }
  return uniqueSlug(MindMap, title, excludeId);
};

// ─── public ───────────────────────────────────────────────────────────────────

export const listPublicMindMaps = async (params: ListParams) => {
  const filter = await buildFilter(params, true);
  const { skip, limit } = paginate(params.page, params.limit);
  if (!filter) return { mindMaps: [], pagination: pageMeta(0, params.page, limit) };

  const [mindMaps, total] = await Promise.all([
    MindMap.find(filter)
      .sort({ publishedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select(PUBLIC_SELECT)
      .populate('category', CATEGORY_FIELDS)
      .lean(),
    MindMap.countDocuments(filter),
  ]);
  return { mindMaps, pagination: pageMeta(total, params.page, limit) };
};

export const getPublicMindMapBySlug = async (slug: string) => {
  const mindMap = await MindMap.findOne({ slug, ...liveFilter() })
    .select(PUBLIC_SELECT)
    .populate('category', CATEGORY_FIELDS)
    .lean();
  if (!mindMap) throw notFound('Mind map');
  return mindMap;
};

/** Captures the lead (or checks the visitor's resource pass), then releases the file location. */
export const requestAccess = async (id: string, input: AccessInput) => {
  const mindMap = await MindMap.findOne({ _id: id, ...liveFilter() }).populate<{
    category: { name: string };
  }>('category', CATEGORY_FIELDS);
  if (!mindMap) throw notFound('Mind map');

  const { leadId, accessToken } = await resolveResourceAccess(input, {
    course: mindMap.category.name,
    source: 'mind-map',
    pagePath: `/mind-maps/${mindMap.slug}`,
    pageTitle: `Mind map: ${mindMap.title}`,
  });

  await MindMap.updateOne({ _id: mindMap._id }, { $inc: { accessCount: 1 } });

  return {
    leadId,
    accessToken,
    title: mindMap.title,
    file: {
      url: mindMap.file.url,
      storageKey: mindMap.file.storageKey,
      originalName: mindMap.file.originalName,
      mimeType: mindMap.file.mimeType,
      size: mindMap.file.size,
    },
    attachments: toAttachmentAccess(mindMap.attachments),
  };
};

// ─── free read-only preview ────────────────────────────────────────────────────

/** Longest side of the preview image: sharp enough to read, smaller than the original. */
const PREVIEW_MAX_PX = 2400;
const PREVIEW_CACHE_SIZE = 30;
const previewCache = new Map<string, { body: Buffer; contentType: string }>();

/**
 * The mind map for reading on its page, without the lead form. Images are
 * re-encoded to a resized WebP, so the original file and its location are only
 * released by `requestAccess` (download).
 */
export const getPreview = async (id: string) => {
  const mindMap = await MindMap.findOne({ _id: id, ...liveFilter() })
    .select('file.url file.mimeType file.storageKey')
    .lean();
  if (!mindMap?.file?.url) throw notFound('Mind map');

  const cacheKey = `${id}:${mindMap.file.storageKey}`;
  const cached = previewCache.get(cacheKey);
  if (cached) return cached;

  const res = await fetch(mindMap.file.url);
  if (!res.ok) {
    logger.warn({ status: res.status, id }, 'Mind map preview: could not read the stored file');
    throw new AppError('The preview is not available right now', 502, 'INTERNAL');
  }
  const original = Buffer.from(await res.arrayBuffer());

  const preview =
    mindMap.file.mimeType === 'application/pdf'
      ? { body: original, contentType: 'application/pdf' }
      : {
          body: await sharp(original)
            .rotate()
            .resize({ width: PREVIEW_MAX_PX, height: PREVIEW_MAX_PX, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 85 })
            .toBuffer(),
          contentType: 'image/webp',
        };

  previewCache.set(cacheKey, preview);
  if (previewCache.size > PREVIEW_CACHE_SIZE) previewCache.delete(previewCache.keys().next().value as string);
  return preview;
};

// ─── admin ────────────────────────────────────────────────────────────────────

export const listAdminMindMaps = async (params: ListParams) => {
  const filter = await buildFilter(params, false);
  const { skip, limit } = paginate(params.page, params.limit);
  const now = new Date();

  const [rows, total, all, live, scheduled, draft] = await Promise.all([
    filter
      ? MindMap.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .populate('category', CATEGORY_FIELDS)
          .lean()
      : Promise.resolve([]),
    filter ? MindMap.countDocuments(filter) : Promise.resolve(0),
    MindMap.countDocuments({}),
    MindMap.countDocuments(liveFilter(now)),
    MindMap.countDocuments({ status: 'scheduled', publishAt: { $gt: now } }),
    MindMap.countDocuments({ status: 'draft' }),
  ]);

  return {
    mindMaps: rows.map((r) => withPublishView(r)),
    pagination: pageMeta(total, params.page, limit),
    stats: { total: all, published: live, scheduled, draft },
  };
};

export const getAdminMindMap = async (id: string) => {
  const mindMap = await MindMap.findById(id).populate('category', CATEGORY_FIELDS).lean();
  if (!mindMap) throw notFound('Mind map');
  return withPublishView(mindMap);
};

export const createMindMap = async (
  input: CreateMindMapInput,
  file?: Express.Multer.File,
  attachmentFiles: Express.Multer.File[] = [],
) => {
  if (!file) throw new AppError('Upload the mind map file', 400, 'VALIDATION_ERROR');
  assertMindMapFile(file);
  await assertCategoryExists(input.category);

  const { status, publishAt, slug, attachmentLabels, attachmentsKeep, ...rest } = input;
  const publishing = resolvePublishing({ status, publishAt });
  const finalSlug = await resolveSlug(slug, rest.title);

  // Everything uploaded during this request, removed again if anything fails.
  const uploadedKeys: string[] = [];
  try {
    const stored = await uploadFile(file, UPLOAD_FOLDER, rest.title);
    uploadedKeys.push(stored.storageKey);
    const { attachments = [] } = await applyAttachmentChanges({
      existing: [],
      input: { attachmentLabels, attachmentsKeep },
      newFiles: attachmentFiles,
      folder: UPLOAD_FOLDER,
      resourceTitle: rest.title,
      uploadedKeys,
    });
    const mindMap = await MindMap.create({ ...rest, slug: finalSlug, file: stored, attachments, ...publishing });
    return await getAdminMindMap(String(mindMap._id));
  } catch (error) {
    await Promise.all(uploadedKeys.map(cleanupKey));
    throw error;
  }
};

export const updateMindMap = async (
  id: string,
  input: UpdateMindMapInput,
  file?: Express.Multer.File,
  attachmentFiles: Express.Multer.File[] = [],
) => {
  const mindMap = await MindMap.findById(id);
  if (!mindMap) throw notFound('Mind map');
  if (input.category) await assertCategoryExists(input.category);
  if (file) assertMindMapFile(file);

  const { status, publishAt, slug, attachmentLabels, attachmentsKeep, ...rest } = input;
  if (slug && slug !== mindMap.slug) mindMap.slug = await resolveSlug(slug, mindMap.title, id);
  mindMap.set(rest);
  if (status) mindMap.set(resolvePublishing({ status, publishAt }, mindMap.toObject()));

  const oldKey = mindMap.file.storageKey;
  const uploadedKeys: string[] = [];
  let removedKeys: string[] = [];
  try {
    if (file) {
      const stored = await uploadFile(file, UPLOAD_FOLDER, mindMap.title);
      uploadedKeys.push(stored.storageKey);
      mindMap.set('file', stored);
    }
    const change = await applyAttachmentChanges({
      existing: mindMap.toObject().attachments ?? [],
      input: { attachmentLabels, attachmentsKeep },
      newFiles: attachmentFiles,
      folder: UPLOAD_FOLDER,
      resourceTitle: mindMap.title,
      uploadedKeys,
    });
    if (change.attachments) mindMap.set('attachments', change.attachments);
    removedKeys = change.removedKeys;
    await mindMap.save();
  } catch (error) {
    await Promise.all(uploadedKeys.map(cleanupKey));
    throw error;
  }

  // Saved: now drop the files that were replaced or removed.
  await Promise.all([...(file ? [oldKey] : []), ...removedKeys].map(cleanupKey));
  return getAdminMindMap(id);
};

export const updateMindMapStatus = async (
  id: string,
  input: { status: PublishStatus; publishAt?: Date },
) => {
  const mindMap = await MindMap.findById(id);
  if (!mindMap) throw notFound('Mind map');
  mindMap.set(resolvePublishing(input, mindMap.toObject()));
  await mindMap.save();
  return getAdminMindMap(id);
};

export const deleteMindMap = async (id: string) => {
  const mindMap = await MindMap.findByIdAndDelete(id);
  if (!mindMap) throw notFound('Mind map');
  await Promise.all(storageKeysOf(mindMap).map(cleanupKey));
};

export const bulkDeleteMindMaps = async (ids: string[]) => {
  const docs = await MindMap.find({ _id: { $in: ids } }).select('file.storageKey attachments.file.storageKey');
  const result = await MindMap.deleteMany({ _id: { $in: ids } });
  await Promise.all(docs.flatMap(storageKeysOf).map(cleanupKey));
  return { deletedCount: result.deletedCount ?? 0 };
};
