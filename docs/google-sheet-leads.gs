/**
 * Zenith Learning: receives new leads from the website backend and adds one
 * row per lead to the "Leads" tab of this spreadsheet.
 *
 * Paste this whole file into Extensions → Apps Script of the leads sheet.
 * Setup steps: backend/docs/GOOGLE_SHEET_LEADS.md
 */

// Must be exactly the same as GOOGLE_SHEET_WEBHOOK_SECRET in the backend .env.
const SECRET = 'PASTE_GOOGLE_SHEET_WEBHOOK_SECRET_HERE';

const SHEET_NAME = 'Leads';
const HEADERS = [
  'Date & time (IST)',
  'Name',
  'Email',
  'Phone',
  'Course',
  'Message',
  'Form / source',
  'Page',
  'Page title',
  'Status',
  'Lead ID',
];

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: 'bad request' });
  }
  if (!data || data.secret !== SECRET) return reply({ ok: false, error: 'unauthorised' });

  // One writer at a time, so two leads arriving together never overwrite each other.
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = book.getSheetByName(SHEET_NAME) || book.insertSheet(SHEET_NAME);
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS);
      sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
    sheet.appendRow([
      data.createdAt,
      text(data.name),
      text(data.email),
      text(data.phone),
      text(data.course),
      text(data.message),
      text(data.source),
      text(data.pagePath),
      text(data.pageTitle),
      text(data.status),
      text(data.leadId),
    ]);
    return reply({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

/** Stores the value as plain text: keeps the "+" on phone numbers and stops formulas. */
function text(value) {
  const s = value == null ? '' : String(value);
  return s ? "'" + s : '';
}

function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
