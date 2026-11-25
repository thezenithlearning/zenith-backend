import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import mongoose, { type Model } from 'mongoose';
import Course from '../modules/course/course.model.js';
import CourseCategory from '../modules/courseCategory/courseCategory.model.js';
import BlogCategory from '../modules/blogCategory/blogCategory.model.js';
import Blog from '../modules/blog/blog.model.js';
import { Faq } from '../modules/faq/faq.model.js';
import { Pyq } from '../modules/pyq/pyq.model.js';

interface Topic {
  key: string; category: string; course: string; tag: string; description: string;
  lessons: string[];
  questions: [string, string[], number, string][];
}
// Deterministic identities isolate this fixture set from user-authored content.
export const sampleId = (key: string) => new mongoose.Types.ObjectId(createHash('sha256').update('zenith-sample-v1:' + key).digest('hex').slice(0, 24));
const publicRoot = path.resolve('../frontend/public');
const origin = process.env.SEED_ASSET_ORIGIN || 'http://localhost:3000';
if (!/^https?:\/\/[^/]+\/?$/.test(origin)) throw new Error('SEED_ASSET_ORIGIN must be an HTTP(S) origin');
const url = (file: string) => new URL(file, origin).href;
const topics: Topic[] = JSON.parse(await readFile('src/scripts/fixtures/sample-content.json', 'utf8'));
const write = process.argv.includes('--write');
const verify = process.argv.includes('--verify');
const published = { status: 'published', publishedAt: new Date('2026-11-06T00:00:00Z'), publishAt: null };
const picture = (key: string) => ({ chemistry: 'science', english: 'sat' }[key] || key);

async function fileAsset(file: string, mimeType: string) {
  const info = await stat(path.join(publicRoot, file));
  return {
    url: url(file), storageKey: url(file), mimeType, originalName: path.basename(file),
    size: info.size, extension: path.extname(file).slice(1), uploadedAt: new Date('2026-11-06T00:00:00Z'),
    altText: 'Sample learning illustration',
  };
}

// This script deliberately has no delete operation and never updates existing documents.
const entries: { model: Model<any>; data: Record<string, unknown> }[] = [];
try {
  if (write || verify) {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required');
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  }
  for (const [i, topic] of topics.entries()) {
    const existingCategory = write || verify
      ? await CourseCategory.findOne({ $or: [{ name: topic.category }, { slug: topic.key }] }).lean()
      : null;
    const categoryId = existingCategory?._id ?? sampleId('category-' + topic.key);
    if (!existingCategory) entries.push({ model: CourseCategory, data: {
      _id: categoryId, name: topic.category, slug: topic.key, description: topic.description,
    } });
    const blogCategory = write || verify ? await BlogCategory.findOne({ slug: 'study-guides' }).lean() : null;
    if (i === 0 && !blogCategory) entries.push({ model: BlogCategory, data: { _id: sampleId('blog-category'), name: 'Study Guides', slug: 'study-guides' } });
    const banner = await fileAsset('courses/' + picture(topic.key) + '.svg', 'image/svg+xml');
    entries.push({ model: Course, data: {
      _id: sampleId('course-' + topic.key), title: topic.course + ' (Sample)', slug: 'sample-' + topic.key + '-foundation',
      category: topic.key, subCategory: topic.tag, shortDescription: topic.description,
      status: 'active', price: 4999 + i * 1000, discountedPrice: 3999 + i * 1000, currency: 'INR',
      bannerImage: banner, level: 'beginner', durationWeeks: 8 + i * 2, language: 'English', format: 'Live online',
      heroHeadline: topic.course, keywords: [topic.key, 'sample', 'foundation'], purchaseUrl: '',
      cms: '<h2>About this sample course</h2><p>' + topic.description + '</p><p>This is demonstration content for previewing the learning platform.</p>',
      highlights: [{ label: 'Format', value: 'Guided practice' }, { label: 'Includes', value: 'Revision and feedback' }],
      whatYouWillLearn: topic.lessons, requirements: ['A notebook and a stable internet connection'],
      whoIsThisFor: ['Students reviewing ' + topic.category.toLowerCase() + ' fundamentals'],
      curriculum: topic.lessons.map((description, j) => ({ title: 'Lesson ' + (j + 1), description, label: 'Module ' + (j + 1) })),
      faqs: [{ question: 'Is this a sample course?', answer: 'Yes. It demonstrates the catalogue, curriculum and enquiry flow.' }],
    } });
    entries.push({ model: Blog, data: {
      _id: sampleId('blog-' + topic.key), title: 'A practical guide to ' + topic.category.toLowerCase() + ' revision',
      slug: 'sample-' + topic.key + '-revision-guide', category: 'Study Guides', status: 'published',
      description: topic.description, postedBy: 'Zenith Learning · Sample Content', postingDate: published.publishedAt,
      keyword: [topic.key, 'revision', 'sample'], banner,
      content: '<p><em>Sample learning article for the Zenith preview.</em></p><h2>Start with one clear idea</h2><p>' + topic.lessons[0] +
        '</p><h2>Work through an example</h2><p>' + topic.lessons[1] + '</p><h2>Check your understanding</h2><p>' + topic.lessons[2] +
        '</p><h2>Build a short revision routine</h2><p>Spend ten minutes recalling the idea without looking at your notes. Then answer a question and compare your reasoning with the explanation. Record the step that caused difficulty so you can revisit it in your next session.</p><h2>Try it yourself</h2><p>' +
        topic.questions[0][0] + '</p><p><strong>Worked answer:</strong> ' + topic.questions[0][3] + '</p>',
    } });
    const generalFaqs = [
      ['How do I choose a sample course?', 'Open Courses, browse by subject and read the curriculum. Use the enquiry button to discuss your learning goals.'],
      ['Where can I find practice papers?', 'Open PYQs in Free Resources and choose a subject. Each paper comes with an answer guide.'],
      ['Where can I ask a subject question?', 'Browse QnA in Free Resources for answers to common subject questions, or contact our team.'],
      ['How do I talk to the Zenith team?', 'Use the Contact Us page or the enquiry button on any course to share your goals.'],
      ['Are the sample papers official past papers?', 'No. The seeded papers contain original practice questions and answer guides. They are clearly labelled as samples, not official previous-year papers.'],
    ];
    entries.push({ model: Faq, data: { _id: sampleId('faq-' + topic.key), scope: 'general',
      question: generalFaqs[i][0], answer: generalFaqs[i][1], sortOrder: 100 + i, ...published } });
    entries.push({ model: Faq, data: { _id: sampleId('qna-' + topic.key), scope: 'qna', category: categoryId,
      question: topic.questions[0][0], answer: topic.questions[0][3], sortOrder: i, ...published } });
    entries.push({ model: Pyq, data: {
      _id: sampleId('pyq-' + topic.key), title: topic.category + ' Sample Practice Paper', slug: 'sample-' + topic.key + '-practice-paper',
      category: categoryId, description: 'Original sample questions with an answer guide. Demonstration material, not an official previous-year paper.',
      examName: 'Foundation Practice (Sample)', year: 2026, keywords: [topic.key, 'sample'],
      pdf: { ...await fileAsset('sample-content/' + topic.key + '-practice.pdf', 'application/pdf'), pages: 2 }, ...published,
    } });
  }
  // Validate the complete batch and local media BEFORE any database mutation.
  const validated = [];
  for (const { model, data } of entries) {
    const document = new model(data);
    await document.validate();
    validated.push({ model, data: document.toObject() });
  }
  let inserted = 0;
  for (const { model, data } of validated) {
    if (write) {
      const result = await model.updateOne({ _id: data._id }, { $setOnInsert: data }, { upsert: true, timestamps: false });
      inserted += result.upsertedCount;
    }
    if (verify && !(await model.exists({ _id: data._id }))) throw new Error('Missing seeded ' + model.modelName);
  }
  console.log(JSON.stringify({ mode: write ? 'write' : verify ? 'verify' : 'validate', documents: validated.length, inserted,
    content: { courses: 5, blogs: 5, generalFaqs: 5, qna: 5, papers: 5 } }, null, 2));
} catch (error) {
  // Do not print connection strings or credentials from driver errors.
  console.error('Sample content operation failed:', error instanceof mongoose.Error.ValidationError ? error.message : (error as Error).name);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
