# VeriMind: multi-model AI chat

Ask several AI models the same question, compare their answers side by side and merge them into one answer. Users pay with credits; guests can try a few free models without an account.

## Live

| What | Link | Hosted on |
|---|---|---|
| User app | https://llmchat-app.vercel.app | Vercel (free) |
| Guest chat | https://llmchat-app.vercel.app/guest | Vercel (free) |
| Admin panel | https://llmchat-admin.vercel.app | Vercel (free) |
| API | https://llmchat-backend-f4r5.onrender.com/api/v1/ | Render (free, Docker) |
| Database | n/a | Neon (Postgres) |

The free backend sleeps after 15 minutes without use. The first request then takes up to about a minute.

## Folders

The user app and the admin panel share one backend:

| Folder | What it is | Port |
|---|---|---|
| `chat-ai-backend/` | Express + Prisma API (Postgres) | 8000 |
| `chat-ai-frontend-main/` | User app (Next.js) | 3000 |
| `llm_admin-huzaifa/llm_admin-huzaifa/` | Admin panel (React) | 3001 |
| `e2e/` | Automated tests (Playwright, own database, fake AI provider) | n/a |

- `PROJECT_AUDIT.md`: what was found missing or broken, and the state of each fix.
- `ADMIN_PANEL_CHANGES.md`: what changed on each admin page.
- `e2e/README.md`: how to run the tests.

## First-time setup

You need Node.js 20 or newer and a Postgres database (for example Neon).

1. Install packages in each app:
   ```bash
   cd chat-ai-backend && npm ci --legacy-peer-deps
   cd ../chat-ai-frontend-main && npm install
   cd ../llm_admin-huzaifa/llm_admin-huzaifa && npm install
   ```
   The backend needs `--legacy-peer-deps` because `openai` 4 lists an older `zod` as an optional peer. The app doesn't use that part of `openai`.
2. Create the settings files from the examples and fill them in:
   - `chat-ai-backend/.env` from `chat-ai-backend/.env.example` (at least `DATABASE_URL` and `JWT_SECRET`);
   - `chat-ai-frontend-main/.env.local` from `.env.local.example`;
   - `llm_admin-huzaifa/llm_admin-huzaifa/.env` from `.env.example`.
   
   Google sign-in also needs `chat-ai-backend/serviceAccountKey.json` (Firebase console > Project settings > Service accounts).
3. Set up the database, from `chat-ai-backend/`:
   - **The existing Neon database:** `npx prisma db push`. Do not run `migrate deploy` on it; it was built without migration history.
   - **A new, empty database:** `npx prisma migrate deploy`.
   - Then, for either database: `npx prisma generate`.
4. Add the default credit price and the free trial plan: `npm run seed-defaults`.
5. Create an admin account: `npm run create-admin`.

## Running

From the workspace root:

```bash
npm run dev
```

This starts all three apps. Open:
- the user app at http://localhost:3000 (the guest page is at `/guest`);
- the admin panel at http://localhost:3001.

## Stopping an answer

While the models are writing, the Submit button becomes **Stop**:
- the message box is free again at once;
- the prompt stays in the chat, marked as stopped, and can be edited with the pencil;
- the answers are dropped and their credits are given back.

Closing the tab is not a stop: the answer is still finished, saved and charged.

How it works: the browser gives each message a `requestId` and sends it to `POST /api/v1/ai/chat/stop`. Users can only stop their own messages. Running requests are kept in memory (`services/stopRequests.js`), so this works with one backend instance.

## Deployment

A push to `main` updates all three live apps.

| App | Host | Root directory | Settings |
|---|---|---|---|
| Backend | Render, Docker, Virginia | `chat-ai-backend` | everything needed from `.env.example`, plus `FIREBASE_SERVICE_ACCOUNT` |
| User app | Vercel, Next.js | `chat-ai-frontend-main` | `NEXT_PUBLIC_API_URL` |
| Admin panel | Vercel, Create React App | `llm_admin-huzaifa/llm_admin-huzaifa` | `REACT_APP_API_URL` |

- Both API URLs must end with `/api/v1/`, including the last slash.
- On Render, `FRONTEND_URL` is the user app's address. `CORS_ORIGINS` is the user app and admin addresses, separated by a comma, without a slash at the end.
- `FIREBASE_SERVICE_ACCOUNT` holds the whole content of `serviceAccountKey.json`.
- Google sign-in works only on domains listed in Firebase console > Authentication > Settings > Authorized domains.
- Don't set `PORT` on Render; it sets its own.
- Never commit `.env` files or `serviceAccountKey.json`.

Known limits of the free hosting:
- **Emails are not sent** (password reset, verification codes, invoices), because Render's free plan blocks email ports.
- **Uploaded files are lost** when the backend restarts or goes to sleep.
- The live app and local development currently use the **same database**. Deleting something locally deletes it live.

## How credits work

- Each model has a cost per million input and output tokens, and a margin. Admins set these in the admin panel under Models.
- Every answer is charged from the real token usage that the provider reports:
  `credits = (input / 1M × input cost + output / 1M × output cost) × margin × credits per dollar`.
- Before calling any model, the app checks that the balance covers an estimate. If it doesn't, the request is refused with "not enough credits".
- Plans give credits:
  - the free trial is given once, at sign-up;
  - paid plans are bought through Stripe. A yearly plan gives 12 months of credits at the start;
  - an admin can also assign a plan or adjust credits by hand.
- A renewal or a new plan **replaces** the old plan's credits. Referral credits and credits given by an admin are kept. Plan credits are spent first.
- A user has one plan at a time:
  - an upgrade starts at once and costs less if plan credits are unused;
  - a cheaper plan starts at the next renewal;
  - a cancelled plan works until the end of the paid period.
- A plan can only use the models linked to it in the admin panel. A plan with no linked models can use every enabled model.
- **Guests:**
  - they need no account and pay nothing;
  - they can only use models marked "Guest" in the admin panel;
  - they get 10 messages a day by default (the limit can be changed in the admin panel);
  - each message goes to at most 2 models.

## Admin panel

- **Dashboard:** users, answers, revenue, guest use, and credits used per model.
- **Users:** see balances, add or remove credits, ban or unban, see a user's usage, assign a plan.
- **Models:**
  - add or edit models;
  - test a model's API key;
  - turn a model on or off;
  - allow a model for guests;
  - set the daily guest limit.
- **Plans** and **Sales.**

## Tests

```bash
cd e2e && npm install && npx playwright install chromium
npx playwright test                      # everything
E2E_API_ONLY=1 npx playwright test api-  # API tests only, needs less memory
```

The tests start their own Postgres and a fake AI provider. They never touch the real database, real AI keys, Stripe or email.

## Troubleshooting

- **The live app is slow or the first message fails:** the free backend was asleep. Wait a minute and try again.
- **`npm install` in the backend fails with `ERESOLVE`:** use `npm ci --legacy-peer-deps`.
- **"Port 8000 is already in use":** an old backend is still running. Stop it, or close the terminal that runs it.
- **`prisma generate` fails with `EPERM ... query_engine-windows.dll.node`:** a running backend locks that file. Stop the backend and run the command again.
- **Every model fails:** open the admin panel, go to Models and press "Test all". The result tells you which keys are wrong or out of credit.
