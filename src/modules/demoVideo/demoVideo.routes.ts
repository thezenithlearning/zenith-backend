import { Router } from 'express';
import { z } from 'zod';
import { DemoVideo } from './demoVideo.model.js';
import { liveFilter, escapeRegex, pageMeta } from '../../utils/publishing.js';

const router = Router();
const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  search: z.string().max(120).default(''),
});

router.get('/', async (req, res) => {
  const { page, limit, search } = listQuery.parse(req.query);
  const filter = { ...liveFilter(), ...(search ? { title: new RegExp(escapeRegex(search), 'i') } : {}) };
  const [data, total] = await Promise.all([
    DemoVideo.find(filter).select('title slug description category videoUrl posterUrl durationSeconds transcript')
      .populate('category', 'name slug').sort({ publishedAt: -1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    DemoVideo.countDocuments(filter),
  ]);
  res.json({ success: true, data, pagination: pageMeta(total, page, limit) });
});

export default router;
