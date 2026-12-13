import { Pyq } from './pyq.model.js';
import type { AccessInput, CreatePyqInput, UpdatePyqInput } from './pyq.validation.js';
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

interface ListParams {
  category?: string;
  search?: string;
  year?: number;
  page: number;
  limit: number;
  status?: PublishStatus;
}

// Public payloads do not expose the PDF location. Reading and downloading are
// free, without a lead form, and go through `getPublicFile`.
const PUBLIC_SELECT = `title slug description category examName year keywords seoTitle seoDescription accessCount publishedAt publishAt createdAt pdf.size pdf.pages ${ATTACHMENT_PUBLIC_FIELDS}`;

const assertPdf = (file: Express.Multer.File): void => {
  const looksLikePdf = file.buffer?.subarray(0, 5).toString('latin1') === '%PDF-';
  if (file.mimetype !== 'application/pdf' || !looksLikePdf) {
    throw new AppError('Only valid PDF files can be uploaded', 400, 'BAD_REQUEST');
  }
};

const cleanupKey = async (storageKey?: string): Promise<void> => {
  if (!storageKey) return;
  try {
    await deleteFile(storageKey);
  } catch (error) {
    logger.warn({ err: error, storageKey }, 'Failed to delete stored PYQ file');
  }
};

/** Every stored file of a PYQ: the paper and its additional files. */
const storageKeysOf = (pyq: { pdf?: { storageKey?: string }; attachments?: { file?: { storageKey?: string } }[] }) =>
  [pyq.pdf?.storageKey, ...(pyq.attachments ?? []).map((a) => a.file?.storageKey)].filter(
    (key): key is string => Boolean(key),
  );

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

  if (params.year) and.push({ year: params.year });

  if (params.search) {
    const rx = new RegExp(escapeRegex(params.search), 'i');
    and.push({ $or: [{ title: rx }, { examName: rx }, { keywords: rx }] });
  }

  return and.length ? { $and: and } : {};
};

const resolveSlug = async (slug: string | undefined, title: string, excludeId?: string) => {
  if (slug) {
    if ((await uniqueSlug(Pyq, slug, excludeId)) !== slug) {
      throw new AppError('That slug is already in use', 400, 'VALIDATION_ERROR');
    }
    return slug;
  }
  return uniqueSlug(Pyq, title, excludeId);
};

// ─── public ───────────────────────────────────────────────────────────────────

export const listPublicPyqs = async (params: ListParams) => {
  const filter = await buildFilter(params, true);
  const { skip, limit } = paginate(params.page, params.limit);
  if (!filter) return { pyqs: [], pagination: pageMeta(0, params.page, limit) };

  const [pyqs, total] = await Promise.all([
    Pyq.find(filter)
      .sort({ year: -1, publishedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select(PUBLIC_SELECT)
      .populate('category', CATEGORY_FIELDS)
      .lean(),
    Pyq.countDocuments(filter),
  ]);
  return { pyqs, pagination: pageMeta(total, params.page, limit) };
};

export const getPublicPyqBySlug = async (slug: string) => {
  const pyq = await Pyq.findOne({ slug, ...liveFilter() })
    .select(PUBLIC_SELECT)
    .populate('category', CATEGORY_FIELDS)
    .lean();
  if (!pyq) throw notFound('PYQ');
  return pyq;
};

/**
 * Lead-form unlock. The website no longer asks for it on PYQs; kept for pages
 * still running the previous frontend.
 */
export const requestAccess = async (id: string, input: AccessInput) => {
  const pyq = await Pyq.findOne({ _id: id, ...liveFilter() }).populate<{
    category: { name: string };
  }>('category', CATEGORY_FIELDS);
  if (!pyq) throw notFound('PYQ');

  const { leadId, accessToken } = await resolveResourceAccess(input, {
    course: pyq.category.name,
    source: 'pyq',
    pagePath: `/pyqs/${pyq.slug}`,
    pageTitle: `PYQ: ${pyq.title}`,
  });

  await Pyq.updateOne({ _id: pyq._id }, { $inc: { accessCount: 1 } });

  return {
    leadId,
    accessToken,
    title: pyq.title,
    file: {
      url: pyq.pdf.url,
      storageKey: pyq.pdf.storageKey,
      originalName: pyq.pdf.originalName,
      mimeType: pyq.pdf.mimeType,
      size: pyq.pdf.size,
    },
    attachments: toAttachmentAccess(pyq.attachments),
  };
};

/** A stored file of a live paper: the paper itself, or one of its additional files. */
export const getPublicFile = async (id: string, attachmentId?: string) => {
  const pyq = await Pyq.findOne({ _id: id, ...liveFilter() })
    .select('title pdf.storageKey pdf.mimeType pdf.originalName attachments')
    .lean();
  if (!pyq) throw notFound('PYQ');
  const file = attachmentId
    ? pyq.attachments?.find((a) => String(a._id) === attachmentId)?.file
    : pyq.pdf;
  if (!file?.storageKey) throw notFound('File');
  return {
    storageKey: file.storageKey,
    mimeType: file.mimeType,
    name: file.originalName || `${pyq.title}.pdf`,
  };
};

/** Counts a download for the dashboard. */
export const recordDownload = async (id: string): Promise<void> => {
  await Pyq.updateOne({ _id: id }, { $inc: { accessCount: 1 } });
};

// ─── admin ────────────────────────────────────────────────────────────────────

export const listAdminPyqs = async (params: ListParams) => {
  const filter = await buildFilter(params, false);
  const { skip, limit } = paginate(params.page, params.limit);
  const now = new Date();

  const [rows, total, all, live, scheduled, draft] = await Promise.all([
    filter
      ? Pyq.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .populate('category', CATEGORY_FIELDS)
          .lean()
      : Promise.resolve([]),
    filter ? Pyq.countDocuments(filter) : Promise.resolve(0),
    Pyq.countDocuments({}),
    Pyq.countDocuments(liveFilter(now)),
    Pyq.countDocuments({ status: 'scheduled', publishAt: { $gt: now } }),
    Pyq.countDocuments({ status: 'draft' }),
  ]);

  return {
    pyqs: rows.map((r) => withPublishView(r)),
    pagination: pageMeta(total, params.page, limit),
    stats: { total: all, published: live, scheduled, draft },
  };
};

export const getAdminPyq = async (id: string) => {
  const pyq = await Pyq.findById(id).populate('category', CATEGORY_FIELDS).lean();
  if (!pyq) throw notFound('PYQ');
  return withPublishView(pyq);
};

export const createPyq = async (
  input: CreatePyqInput,
  file?: Express.Multer.File,
  attachmentFiles: Express.Multer.File[] = [],
) => {
  if (!file) throw new AppError('Upload the PYQ PDF file', 400, 'VALIDATION_ERROR');
  assertPdf(file);
  await assertCategoryExists(input.category);

  const { status, publishAt, slug, attachmentLabels, attachmentsKeep, ...rest } = input;
  const publishing = resolvePublishing({ status, publishAt });
  const finalSlug = await resolveSlug(slug, rest.title);

  // Everything uploaded during this request, removed again if anything fails.
  const uploadedKeys: string[] = [];
  try {
    const pdf = await uploadFile(file, 'pyq', rest.title);
    uploadedKeys.push(pdf.storageKey);
    const { attachments = [] } = await applyAttachmentChanges({
      existing: [],
      input: { attachmentLabels, attachmentsKeep },
      newFiles: attachmentFiles,
      folder: 'pyq',
      resourceTitle: rest.title,
      uploadedKeys,
    });
    const pyq = await Pyq.create({ ...rest, slug: finalSlug, pdf, attachments, ...publishing });
    return await getAdminPyq(String(pyq._id));
  } catch (error) {
    await Promise.all(uploadedKeys.map(cleanupKey));
    throw error;
  }
};

export const updatePyq = async (
  id: string,
  input: UpdatePyqInput,
  file?: Express.Multer.File,
  attachmentFiles: Express.Multer.File[] = [],
) => {
  const pyq = await Pyq.findById(id);
  if (!pyq) throw notFound('PYQ');
  if (input.category) await assertCategoryExists(input.category);
  if (file) assertPdf(file);

  const { status, publishAt, slug, attachmentLabels, attachmentsKeep, ...rest } = input;
  if (slug && slug !== pyq.slug) pyq.slug = await resolveSlug(slug, pyq.title, id);
  pyq.set(rest);
  if (status) pyq.set(resolvePublishing({ status, publishAt }, pyq.toObject()));

  const oldKey = pyq.pdf.storageKey;
  const uploadedKeys: string[] = [];
  let removedKeys: string[] = [];
  try {
    if (file) {
      const pdf = await uploadFile(file, 'pyq', pyq.title);
      uploadedKeys.push(pdf.storageKey);
      pyq.set('pdf', pdf);
    }
    const change = await applyAttachmentChanges({
      existing: pyq.toObject().attachments ?? [],
      input: { attachmentLabels, attachmentsKeep },
      newFiles: attachmentFiles,
      folder: 'pyq',
      resourceTitle: pyq.title,
      uploadedKeys,
    });
    if (change.attachments) pyq.set('attachments', change.attachments);
    removedKeys = change.removedKeys;
    await pyq.save();
  } catch (error) {
    await Promise.all(uploadedKeys.map(cleanupKey));
    throw error;
  }

  // Saved: now drop the files that were replaced or removed.
  await Promise.all([...(file ? [oldKey] : []), ...removedKeys].map(cleanupKey));
  return getAdminPyq(id);
};

export const updatePyqStatus = async (
  id: string,
  input: { status: PublishStatus; publishAt?: Date },
) => {
  const pyq = await Pyq.findById(id);
  if (!pyq) throw notFound('PYQ');
  pyq.set(resolvePublishing(input, pyq.toObject()));
  await pyq.save();
  return getAdminPyq(id);
};

export const deletePyq = async (id: string) => {
  const pyq = await Pyq.findByIdAndDelete(id);
  if (!pyq) throw notFound('PYQ');
  await Promise.all(storageKeysOf(pyq).map(cleanupKey));
};

export const bulkDeletePyqs = async (ids: string[]) => {
  const docs = await Pyq.find({ _id: { $in: ids } }).select('pdf.storageKey attachments.file.storageKey');
  const result = await Pyq.deleteMany({ _id: { $in: ids } });
  await Promise.all(docs.flatMap(storageKeysOf).map(cleanupKey));
  return { deletedCount: result.deletedCount ?? 0 };
};
