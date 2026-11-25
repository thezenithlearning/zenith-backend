import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import jwt from 'jsonwebtoken';

Object.assign(process.env, {
  NODE_ENV: 'test', LOG_LEVEL: 'silent', MONGO_URI: 'mongodb://127.0.0.1/auth-tests',
  JWT_ACCESS_SECRET: 'auth-tests-access-secret', JWT_REFRESH_SECRET: 'auth-tests-refresh-secret',
  AWS_REGION: 'us-east-1', AWS_BUCKET_NAME: 'auth-tests', AWS_ACCESS_KEY_ID: 'test-access',
  AWS_SECRET_ACCESS_KEY: 'test-secret', CDN_BASE_URL: 'https://media.test',
});
const { User } = await import('../modules/auth/auth.model.js');
const { protect, authorize } = await import('../middlewares/auth.middleware.js');
const { generateAccessToken } = await import('../modules/auth/auth.jwt.js');
const adminId = '000000000000000000000001';
const readerId = '000000000000000000000002';
let role: 'admin' | 'user' = 'admin';
let missing = false;
let databaseError = false;
mock.method(User, 'findById', (id: string) => ({ select: () => ({ lean: async () => {
  if (databaseError) throw new Error('Database unavailable');
  return missing ? null : { _id: id, role: id === readerId ? 'user' : role };
} }) }));
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  res.status(err.statusCode ?? 500).json({ code: err.code ?? 'INTERNAL' });
};
function appFor(handlers: RequestHandler[] = [protect, authorize('admin')]) {
  const app = express();
  app.use(cookieParser());
  app.all('/probe', ...handlers, (_req, res) => res.sendStatus(204));
  app.use(errorHandler);
  return app;
}
const token = (claimedRole: 'admin' | 'user' = 'admin', userId = adminId) =>
  generateAccessToken({ userId, role: claimedRole, sessionId: 'test-session' });
beforeEach(() => { role = 'admin'; missing = false; databaseError = false; });
after(() => mock.restoreAll());

test('current database admin can CRUD even with a pre-promotion user token', async () => {
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    await request(appFor())[method]('/probe').set('Authorization', `Bearer ${token('user')}`).expect(204);
  }
});
test('bearer token takes precedence over a stale cookie from another account', async () => {
  await request(appFor()).post('/probe').set('Cookie', `accessToken=${token('user', readerId)}`)
    .set('Authorization', `Bearer ${token()}`).expect(204);
});
test('cookie-only admin clients remain supported', async () => {
  await request(appFor()).delete('/probe').set('Cookie', `accessToken=${token()}`).expect(204);
});
test('demoted users cannot retain access through an old admin token', async () => {
  role = 'user';
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    await request(appFor())[method]('/probe').set('Authorization', `Bearer ${token()}`).expect(403);
  }
});
test('unauthenticated, malformed, forged and expired tokens remain blocked', async () => {
  await request(appFor()).post('/probe').expect(401);
  for (const value of ['Basic invalid', 'Bearer invalid', `Bearer ${jwt.sign({ userId: adminId }, 'incorrect-signing-secret')}`, `Bearer ${jwt.sign({ userId: adminId }, process.env.JWT_ACCESS_SECRET!, { expiresIn: -1 })}`]) {
    await request(appFor()).post('/probe').set('Authorization', value).set('Cookie', `accessToken=${token()}`).expect(401);
  }
});
test('deleted users are rejected; database errors are not disguised as permission errors', async () => {
  missing = true;
  await request(appFor()).post('/probe').set('Authorization', `Bearer ${token()}`).expect(401);
  missing = false; databaseError = true;
  await request(appFor()).post('/probe').set('Authorization', `Bearer ${token()}`).expect(500);
});

test('all dashboard route guards allow current admins and reject ordinary users', async () => {
  // Exercise the actual registered guards only; never run CRUD controllers or
  // contact a database/storage provider in this regression suite.
  const modules = [
    'course/course.route', 'courseCategory/courseCategory.routes', 'blog/blog.route',
    'blogCategory/blogCategory.routes', 'faq/faq.routes',
    'pyq/pyq.routes', 'mindMap/mindMap.routes','pages/page.routes', 'programs/program.routes', 'lead/lead.routes',
    'user/user.routes', 'advertisement/advertisement.routes', 'dashboard/dashboard.routes',
    'file-upload/file.routes', 'file-upload/file.multipart',
  ];
  type Layer = { handle: RequestHandler; route?: { path: string; stack: Layer[]; methods: Record<string, boolean> } };
  let checked = 0;
  for (const module of modules) {
    const router = (await import(`../modules/${module}.js`)).default;
    const shared: RequestHandler[] = [];
    for (const layer of router.stack as Layer[]) {
      if (!layer.route) { shared.push(layer.handle); continue; }
      const chain = [...shared, ...layer.route.stack.map(item => item.handle)];
      const index = chain.indexOf(protect);
      if (index < 0) continue;
      assert.ok(chain[index + 1], `Missing role guard: ${module} ${layer.route.path}`);
      const app = appFor(chain.slice(index, index + 2));
      role = 'admin';
      const accepted = await request(app).post('/probe').set('Authorization', `Bearer ${token('user')}`);
      assert.equal(accepted.status, 204, `${module} ${layer.route.path}: admin denied`);
      role = 'user';
      const denied = await request(app).post('/probe').set('Authorization', `Bearer ${token()}`);
      assert.equal(denied.status, 403, `${module} ${layer.route.path}: ordinary user allowed`);
      checked++;
    }
  }
  assert.ok(checked >= 60, `Expected broad dashboard coverage, checked ${checked}`);
  console.log(`Verified admin/user authorization on ${checked} dashboard route guards.`);
});
