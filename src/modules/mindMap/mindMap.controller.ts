import type { Request, Response } from 'express';
import * as service from './mindMap.service.js';
import { streamFile } from '../../utils/filePreview.js';
import { parseResourceAccess } from '../../utils/resourceAccess.js';
import {
  adminListSchema,
  bulkDeleteSchema,
  createMindMapSchema,
  fileQuerySchema,
  idParamSchema,
  publicListSchema,
  slugParamSchema,
  statusSchema,
  updateMindMapSchema,
} from './mindMap.validation.js';

// Express 5 forwards rejected promises from async handlers to the error middleware.

export const listPublic = async (req: Request, res: Response) => {
  const result = await service.listPublicMindMaps(publicListSchema.parse(req.query));
  res.json({ success: true, data: result.mindMaps, pagination: result.pagination });
};

export const getPublicBySlug = async (req: Request, res: Response) => {
  const { slug } = slugParamSchema.parse(req.params);
  res.json({ success: true, data: await service.getPublicMindMapBySlug(slug) });
};

export const access = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const data = await service.requestAccess(id, parseResourceAccess(req.body));
  res.status(201).json({ success: true, message: 'Access granted', data });
};

/** The mind map (or an additional file) for viewing on its page. */
export const preview = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const { attachment } = fileQuerySchema.parse(req.query);
  const file = await service.getPublicFile(id, attachment);
  if (attachment || !file.mimeType.startsWith('image/')) {
    await streamFile(file, res);
    return;
  }
  const body = await service.getImagePreview(file.storageKey);
  res.set({
    'Content-Type': 'image/webp',
    'Content-Disposition': 'inline',
    'Cache-Control': 'public, max-age=600',
    'X-Robots-Tag': 'noindex',
  });
  res.send(body);
};

/** The original file, saved to the visitor's device. Free, no lead form. */
export const download = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const { attachment } = fileQuerySchema.parse(req.query);
  const file = await service.getPublicFile(id, attachment);
  await streamFile(file, res, file.name);
  if (req.method === 'GET' && res.writableFinished) await service.recordDownload(id);
};

export const listAdmin = async (req: Request, res: Response) => {
  const result = await service.listAdminMindMaps(adminListSchema.parse(req.query));
  res.json({ success: true, data: result.mindMaps, pagination: result.pagination, stats: result.stats });
};

export const getAdminById = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  res.json({ success: true, data: await service.getAdminMindMap(id) });
};

/** Files from multer `.fields()`: the main `file` and any `attachments`. */
const uploads = (req: Request) => {
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;
  return { file: files.file?.[0], attachments: files.attachments ?? [] };
};

export const create = async (req: Request, res: Response) => {
  const { file, attachments } = uploads(req);
  const data = await service.createMindMap(createMindMapSchema.parse(req.body), file, attachments);
  res.status(201).json({ success: true, message: 'Mind map created successfully', data });
};

export const update = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const { file, attachments } = uploads(req);
  const data = await service.updateMindMap(id, updateMindMapSchema.parse(req.body), file, attachments);
  res.json({ success: true, message: 'Mind map updated successfully', data });
};

export const updateStatus = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const data = await service.updateMindMapStatus(id, statusSchema.parse(req.body));
  res.json({ success: true, message: 'Mind map status updated', data });
};

export const remove = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  await service.deleteMindMap(id);
  res.json({ success: true, message: 'Mind map deleted successfully' });
};

export const bulkRemove = async (req: Request, res: Response) => {
  const { ids } = bulkDeleteSchema.parse(req.body);
  res.json({
    success: true,
    message: 'Mind maps deleted successfully',
    data: await service.bulkDeleteMindMaps(ids),
  });
};
