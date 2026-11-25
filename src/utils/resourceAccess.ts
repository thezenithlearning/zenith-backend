import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { AppError } from '../errors/AppError.js';
import { createLead } from '../modules/lead/lead.service.js';
import { Lead } from '../modules/lead/lead.model.js';
import { publicLeadSchema } from './publishing.js';

/**
 * One lead form unlocks every free resource (PYQs, mind maps…).
 *
 * The first request carries the visitor's details: a lead is created and a
 * signed "resource pass" is returned. Later requests send only that pass, so
 * the visitor is not asked again and no duplicate leads are created. File URLs
 * are still released one resource at a time, only to holders of a valid pass.
 */

const AUDIENCE = 'zenith-resource-access';
const PASS_TTL = '180d';

// Derived from the access-token secret but distinct from it, so a resource
// pass can never be accepted as an admin session token (or vice versa).
const secret = (): string => {
  const base = process.env.JWT_ACCESS_SECRET;
  if (!base) throw new Error('Missing required env var: JWT_ACCESS_SECRET');
  return createHmac('sha256', base).update(AUDIENCE).digest('hex');
};

export const signResourcePass = (leadId: string): string =>
  jwt.sign({ leadId }, secret(), { audience: AUDIENCE, expiresIn: PASS_TTL });

const verifyResourcePass = (token: string): string | null => {
  try {
    const payload = jwt.verify(token, secret(), { audience: AUDIENCE }) as { leadId?: unknown };
    return typeof payload.leadId === 'string' ? payload.leadId : null;
  } catch {
    return null;
  }
};

const passSchema = z.object({ token: z.string().trim().min(10).max(2000) });
export type ResourceAccessInput = z.infer<typeof passSchema> | z.infer<typeof publicLeadSchema>;

/**
 * Parses the body of every `POST /<resource>/:id/access`: a pass from an
 * earlier unlock, or lead details. Validating only the shape that was sent
 * keeps field messages specific ("Enter a valid email address").
 */
export const parseResourceAccess = (body: unknown): ResourceAccessInput =>
  body && typeof body === 'object' && 'token' in body ? passSchema.parse(body) : publicLeadSchema.parse(body);

export interface LeadContext {
  course: string;
  source: string;
  pagePath: string;
  pageTitle: string;
}

/**
 * Resolves who is asking for a resource. Lead details create a lead and a new
 * pass; a pass is checked (signature, expiry, lead still exists) and reused.
 */
export const resolveResourceAccess = async (
  input: ResourceAccessInput,
  context: LeadContext,
): Promise<{ leadId: string; accessToken: string }> => {
  if ('token' in input) {
    const leadId = verifyResourcePass(input.token);
    if (!leadId || !(await Lead.exists({ _id: leadId }))) {
      throw new AppError(
        'Your access has expired. Please fill the form again.',
        // 403, not 401: the dashboard client treats 401 as an expired admin session.
        403,
        'RESOURCE_ACCESS_EXPIRED',
      );
    }
    return { leadId, accessToken: input.token };
  }

  const lead = await createLead({
    name: input.name,
    email: input.email,
    phone: input.phone,
    course: context.course,
    source: context.source,
    pagePath: context.pagePath,
    pageTitle: context.pageTitle.slice(0, 290),
  });
  const leadId = String(lead._id);
  return { leadId, accessToken: signResourcePass(leadId) };
};
