# Sample content

Run commands from `backend/`.

- `npm run seed:check`: validate all sample documents and local media without connecting to MongoDB.
- `npm run seed:content`: connect using `MONGO_URI` from `.env` and insert missing sample records.
- `npm run seed:verify`: confirm all expected sample identities exist.
- `npm run test:sample-content`: read-only checks against the public Express routes using the configured database.

The seed creates five courses, five blog posts, five general FAQs, five subject Q&As,
five untimed MCQ sets, five timed mock tests, five practice-paper downloads and five demo videos.
Each quiz contains five questions with answer explanations. Five subject categories and
one blog category are reused if present or inserted if absent.

Stable IDs and insert-only upserts make reruns safe. Existing records, including edited
sample records, are never replaced. There is no reset or delete command.
The whole batch is validated before writing, but database writes are sequential rather
than transactional; a failed run can be safely rerun to insert the remaining records.

Media lives in `frontend/public/sample-content/`; course/blog illustrations reuse
`frontend/public/courses/`. Original practice papers are marked as samples, not official
past papers. Videos are 24-second silent teaching slides with database-stored transcripts.

`SEED_ASSET_ORIGIN` defaults to `http://localhost:3000`. Set it to the origin serving the
frontend before seeding another environment. URLs are stored as absolute URLs to avoid
the upload CDN rewriting local fixture paths. Deploy the public assets alongside the frontend.
Because existing sample records are preserved, changing this setting on a rerun does not
rewrite their URLs; use the content dashboard or an explicit migration to change existing URLs.

To regenerate media from the repository root, install `reportlab`, `Pillow`, and
`imageio-ffmpeg`, then run `python backend/src/scripts/generate-sample-media.py`.
The fixture JSON is the shared source of questions for PDFs and database quizzes.
The media generator uses Arial from Windows Fonts.

Start both apps for local testing: `npm run dev` in backend and frontend. Point the
frontend's `NEXT_PUBLIC_API_URL` to that running backend. The new public destinations are
`/mcqs` and `/demo-videos`; timed tests remain at `/classwise-flash-card`.
