import type { Request, Response } from 'express';
import * as service from './pyq.service.js';
import { streamFile } from '../../utils/filePreview.js';
import { parseResourceAccess } from '../../utils/resourceAccess.js';
import {
  adminListSchema,
  bulkDeleteSchema,
  createPyqSchema,
  idParamSchema,
  fileQuerySchema,
  publicListSchema,
  slugParamSchema,
  statusSchema,
  updatePyqSchema,
} from './pyq.validation.js';

// Express 5 forwards rejected promises from async handlers to the error middleware.

export const listPublic = async (req: Request, res: Response) => {
  const result = await service.listPublicPyqs(publicListSchema.parse(req.query));
  res.json({ success: true, data: result.pyqs, pagination: result.pagination });
};

export const getPublicBySlug = async (req: Request, res: Response) => {
  const { slug } = slugParamSchema.parse(req.params);
  res.json({ success: true, data: await service.getPublicPyqBySlug(slug) });
};

export const access = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const data = await service.requestAccess(id, parseResourceAccess(req.body));
  res.status(201).json({ success: true, message: 'Access granted', data });
};

/** The paper (or an additional file) for reading on its page. */
export const preview = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const { attachment } = fileQuerySchema.parse(req.query);
  await streamFile(await service.getPublicFile(id, attachment), res);
};

/** The same file, saved to the visitor's device. Free, no lead form. */
export const download = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const { attachment } = fileQuerySchema.parse(req.query);
  const file = await service.getPublicFile(id, attachment);
  await streamFile(file, res, file.name);
  if (req.method === 'GET' && res.writableFinished) await service.recordDownload(id);
};

export const listAdmin = async (req: Request, res: Response) => {
  const result = await service.listAdminPyqs(adminListSchema.parse(req.query));
  res.json({ success: true, data: result.pyqs, pagination: result.pagination, stats: result.stats });
};

export const getAdminById = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  res.json({ success: true, data: await service.getAdminPyq(id) });
};

/** Files from multer `.fields()`: the main `pdf` and any `attachments`. */
const uploads = (req: Request) => {
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;
  return { pdf: files.pdf?.[0], attachments: files.attachments ?? [] };
};

export const create = async (req: Request, res: Response) => {
  const { pdf, attachments } = uploads(req);
  const data = await service.createPyq(createPyqSchema.parse(req.body), pdf, attachments);
  res.status(201).json({ success: true, message: 'PYQ created successfully', data });
};

export const update = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const { pdf, attachments } = uploads(req);
  const data = await service.updatePyq(id, updatePyqSchema.parse(req.body), pdf, attachments);
  res.json({ success: true, message: 'PYQ updated successfully', data });
};

export const updateStatus = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const data = await service.updatePyqStatus(id, statusSchema.parse(req.body));
  res.json({ success: true, message: 'PYQ status updated', data });
};

export const remove = async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  await service.deletePyq(id);
  res.json({ success: true, message: 'PYQ deleted successfully' });
};

export const bulkRemove = async (req: Request, res: Response) => {
  const { ids } = bulkDeleteSchema.parse(req.body);
  res.json({
    success: true,
    message: 'PYQs deleted successfully',
    data: await service.bulkDeletePyqs(ids),
  });
};
