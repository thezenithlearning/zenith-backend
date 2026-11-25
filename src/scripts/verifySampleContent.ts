import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../app.js';

const keys = ['mathematics', 'physics', 'chemistry', 'biology', 'english'];
const id = (key: string) => createHash('sha256').update('zenith-sample-v1:' + key).digest('hex').slice(0, 24);
const get = async (route: string) => {
  const response = await request(app).get('/api/v1' + route);
  assert.equal(response.status, 200, 'HTTP response for ' + route);
  assert.equal(response.body.success, true);
  return response.body.data;
};
try {
  assert.ok(process.env.MONGO_URI, 'MONGO_URI is required');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  const lists: [string, string][] = [
    ['/courses?status=active&limit=100', 'course'],
    ['/blogs?status=published&limit=100', 'blog'],
    ['/faqs?scope=general&limit=100', 'faq'],
    ['/faqs?scope=qna&limit=100', 'qna'],
    ['/pyqs?limit=100', 'pyq'],
  ];
  for (const [route, kind] of lists) {
    const rows = await get(route);
    assert.ok(Array.isArray(rows), kind + ' must return an array');
    for (const key of keys) assert.ok(rows.some(row => row._id === id(kind + '-' + key)), kind + ' missing ' + key);
    console.log('PASS public list:', kind, '(5 seeded records)');
  }
  for (const key of keys) {
    const course = await get('/courses/slug/sample-' + key + '-foundation');
    assert.ok(course.bannerImage.url.includes('/courses/'));
    assert.equal(new URL(course.bannerImage.url).pathname.endsWith('.svg'), true);
    await get('/blogs/slug/sample-' + key + '-revision-guide');
    const paper = await readFile(path.resolve('../frontend/public/sample-content/' + key + '-practice.pdf'));
    assert.equal(paper.subarray(0, 5).toString(), '%PDF-');
  }
  console.log('PASS detail endpoints and PDFs');
} catch (error) {
  console.error(error instanceof assert.AssertionError ? error.message : 'Verification failed: ' + (error as Error).name);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
