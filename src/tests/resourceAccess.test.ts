import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import jwt from 'jsonwebtoken';

Object.assign(process.env, {
  NODE_ENV: 'test', LOG_LEVEL: 'silent', MONGO_URI: 'mongodb://127.0.0.1/resource-tests',
  JWT_ACCESS_SECRET: 'resource-tests-access-secret', JWT_REFRESH_SECRET: 'resource-tests-refresh-secret',
  AWS_REGION: 'us-east-1', AWS_BUCKET_NAME: 'resource-tests', AWS_ACCESS_KEY_ID: 'test-access',
  AWS_SECRET_ACCESS_KEY: 'test-secret', CDN_BASE_URL: 'https://media.test',
});
const { Lead } = await import('../modules/lead/lead.model.js');
const { parseResourceAccess, resolveResourceAccess, signResourcePass } = await import('../utils/resourceAccess.js');
const { generateAccessToken, verifyAccessToken } = await import('../modules/auth/auth.jwt.js');

const leadId = '0000000000000000000000aa';
const context = { course: 'Physics', source: 'mind-map', pagePath: '/mind-maps/x', pageTitle: 'Mind map: X' };
const details = { name: 'Test Visitor', email: 'visitor@example.com', phone: '9876543210' };

let created: Record<string, unknown>[] = [];
let leadExists = true;
mock.method(Lead, 'create', async (doc: Record<string, unknown>) => {
  created.push(doc);
  return { ...doc, _id: leadId };
});
mock.method(Lead, 'exists', async () => (leadExists ? { _id: leadId } : null));
beforeEach(() => { created = []; leadExists = true; });
after(() => mock.restoreAll());

const rejectsAsExpired = (promise: Promise<unknown>) =>
  assert.rejects(promise, (err: { statusCode?: number; code?: string }) =>
    err.statusCode === 403 && err.code === 'RESOURCE_ACCESS_EXPIRED');

test('lead details create one lead and return a reusable pass', async () => {
  const first = await resolveResourceAccess(parseResourceAccess(details), context);
  assert.equal(created.length, 1);
  assert.equal(created[0].source, 'mind-map');
  assert.equal(first.leadId, leadId);

  // The pass unlocks further resources without creating another lead.
  const second = await resolveResourceAccess(parseResourceAccess({ token: first.accessToken }), context);
  assert.equal(created.length, 1);
  assert.equal(second.leadId, leadId);
});

test('a pass is refused once its lead has been deleted', async () => {
  const token = signResourcePass(leadId);
  leadExists = false;
  await rejectsAsExpired(resolveResourceAccess({ token }, context));
});

test('forged, expired and admin session tokens are not accepted as a pass', async () => {
  const forged = jwt.sign({ leadId }, 'not-the-secret', { audience: 'zenith-resource-access' });
  await rejectsAsExpired(resolveResourceAccess({ token: forged }, context));

  const adminSession = generateAccessToken({ userId: leadId, role: 'admin', sessionId: 's' });
  await rejectsAsExpired(resolveResourceAccess({ token: adminSession }, context));
});

test('a pass cannot be used as an admin session token', () => {
  assert.throws(() => verifyAccessToken(signResourcePass(leadId)));
});

test('the access body must be lead details or a pass, with specific field errors', () => {
  assert.throws(() => parseResourceAccess({}));
  assert.throws(() => parseResourceAccess({ token: '' }));
  assert.throws(() => parseResourceAccess({ ...details, email: 'bad' }), /Enter a valid email address/);
  assert.deepEqual(parseResourceAccess(details), details);
});
