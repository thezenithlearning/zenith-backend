// modules/lead/leadSheet.ts
// Copies each new lead into the Google Sheet, through the Apps Script web app
// deployed from that sheet (setup: docs/GOOGLE_SHEET_LEADS.md).
import { ENV } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import type { ILead } from './lead.model.js';

const TIMEOUT_MS = 10_000;

const istTime = (date: Date) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);

/**
 * Sends one lead to the sheet. Never throws: the lead is already saved in the
 * database, so a sheet problem is logged and must not fail the visitor's form.
 */
export const appendLeadToSheet = async (lead: ILead): Promise<void> => {
  const url = ENV.GOOGLE_SHEET_WEBHOOK_URL;
  if (!url) return; // sheet copy not configured

  const createdAt = lead.createdAt ?? new Date();
  const payload = {
    secret: ENV.GOOGLE_SHEET_WEBHOOK_SECRET ?? '',
    leadId: String(lead._id),
    createdAt: istTime(createdAt),
    name: lead.name ?? '',
    email: lead.email,
    phone: lead.phone,
    course: lead.course,
    message: lead.message ?? '',
    source: lead.source,
    pagePath: lead.pagePath ?? '',
    pageTitle: lead.pageTitle ?? '',
    status: lead.status,
  };

  try {
    // Apps Script answers a POST with a redirect to the result; fetch follows it.
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let ok = res.ok;
    try {
      ok = ok && (JSON.parse(text) as { ok?: boolean }).ok === true;
    } catch {
      ok = false; // not JSON: usually a Google sign-in page, i.e. wrong access setting
    }
    if (!ok) {
      logger.warn({ leadId: payload.leadId, status: res.status, body: text.slice(0, 300) }, 'Google Sheet rejected the lead');
    }
  } catch (err) {
    logger.warn({ leadId: payload.leadId, err }, 'Could not send the lead to Google Sheet');
  }
};
