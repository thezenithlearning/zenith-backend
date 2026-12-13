import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { authorize, protect } from '../../middlewares/auth.middleware.js';
import { AppError } from '../../errors/AppError.js';
import { ATTACHMENT_TYPES_LABEL, MAX_ATTACHMENTS, isAllowedAttachment } from '../../utils/resourceAttachments.js';
import * as c from './pyq.controller.js';

const router = Router();
const admin = [protect, authorize('admin')];

// In-memory intake (validated again by magic bytes in the service):
//   pdf          the main PYQ paper – PDF only
//   attachments  extra files (answer sheet, mark scheme…) – PDF or image
const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 + MAX_ATTACHMENTS },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'attachments') {
      if (!isAllowedAttachment(file)) {
        cb(new AppError(`Additional files must be ${ATTACHMENT_TYPES_LABEL} files`, 400, 'BAD_REQUEST'));
        return;
      }
      cb(null, true);
      return;
    }
    const isPdf =
      file.mimetype === 'application/pdf' && path.extname(file.originalname).toLowerCase() === '.pdf';
    if (!isPdf) {
      cb(new AppError('Only PDF files are allowed for PYQs', 400, 'BAD_REQUEST'));
      return;
    }
    cb(null, true);
  },
}).fields([
  { name: 'pdf', maxCount: 1 },
  { name: 'attachments', maxCount: MAX_ATTACHMENTS },
]);

// Access requests create leads – throttle to blunt scripted spam. Visitors with
// a resource pass open several files in a row, hence the higher ceiling.
const accessLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({
      status: 'fail',
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests. Please try again in a few minutes.',
    });
  },
});

// Previews and downloads are free but stream whole files; keep scrapers in check.
const fileLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

// Public
router.get('/', c.listPublic);
router.get('/slug/:slug', c.getPublicBySlug);
router.get('/:id/preview', fileLimiter, c.preview);
router.get('/:id/download', fileLimiter, c.download);
router.post('/:id/access', accessLimiter, c.access);

// Admin
router.get('/admin', ...admin, c.listAdmin);
router.get('/admin/:id', ...admin, c.getAdminById);
router.post('/', ...admin, pdfUpload, c.create);
router.post('/bulk-delete', ...admin, c.bulkRemove);
router.put('/:id', ...admin, pdfUpload, c.update);
router.patch('/:id', ...admin, pdfUpload, c.update);
router.patch('/:id/status', ...admin, c.updateStatus);
router.delete('/:id', ...admin, c.remove);

export default router;
