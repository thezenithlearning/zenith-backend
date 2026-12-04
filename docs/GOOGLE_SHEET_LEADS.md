# Leads → Google Sheet

Every lead saved by the backend (all website forms, the free-resource unlock form, and leads
added in the dashboard) is also added as a row in the Google Sheet. The dashboard stays the main
record: if the sheet is unreachable, the lead is still saved and the error is logged.

Sheet: https://docs.google.com/spreadsheets/d/1pTfncAUf2I8LPnXNa_xcEjlq1UCmDw_zQ3pLQdN5Loc/edit

## One-time setup (about 5 minutes)

Do this signed in as the Google account that owns the sheet.

1. Open the sheet → **Extensions → Apps Script**.
2. Delete the sample code, paste in everything from `docs/google-sheet-leads.gs`.
3. On the `SECRET` line, replace `PASTE_GOOGLE_SHEET_WEBHOOK_SECRET_HERE` with the value of
   `GOOGLE_SHEET_WEBHOOK_SECRET` from the backend `.env`. Click **Save**.
4. **Deploy → New deployment** → gear icon → **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone** (the secret is what keeps others out)
5. Click **Deploy**, allow the permissions Google asks for, and copy the **Web app URL**
   (it ends in `/exec`).
6. Put that URL in the backend `.env` as `GOOGLE_SHEET_WEBHOOK_URL=...`, on every server
   that runs the backend (local and production), then restart the backend.

The script creates a **Leads** tab with headings on the first lead.

## Changing the script later

After editing the script, use **Deploy → Manage deployments → Edit (pencil) → Version: New
version → Deploy**. This keeps the same URL. Creating a *new* deployment gives a new URL, which
would then have to be copied into `.env` again.

## Troubleshooting

Problems are logged by the backend as `Google Sheet rejected the lead` or
`Could not send the lead to Google Sheet`.

- **Response is an HTML sign-in page** → "Who has access" is not set to **Anyone**.
- **`unauthorised`** → `SECRET` in the script and `GOOGLE_SHEET_WEBHOOK_SECRET` in `.env` differ.
- **No rows and no log line** → `GOOGLE_SHEET_WEBHOOK_URL` is empty or the backend was not restarted.
