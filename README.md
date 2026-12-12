# VeriMind: multi-model AI chat

Ask several AI models the same question, compare their answers side by side and merge them into one answer. Users pay with credits; guests can try a few free models without an account.

The workspace has three apps that share one backend:

| Folder | What it is | Port |
|---|---|---|
| `chat-ai-backend/` | Express + Prisma API (Postgres) | 8000 |
| `chat-ai-frontend-main/` | User app (Next.js) | 3000 |
| `llm_admin-huzaifa/llm_admin-huzaifa/` | Admin panel (React) | 3001 |
| `e2e/` | Automated tests (Playwright, own database, fake AI provider) | n/a |

`PROJECT_AUDIT.md` lists what was found missing or broken and the state of each fix.

## First-time setup

You need Node.js 20 or newer and a Postgres database (for example Neon).

1. Install packages in each app:
   ```bash
   cd chat-ai-backend && npm install
   cd ../chat-ai-frontend-main && npm install
   cd ../llm_admin-huzaifa/llm_admin-huzaifa && npm install
   ```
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

## How credits work

- Each model has a cost per million input and output tokens, and a margin. Admins set these in the admin panel under Models.
- Every answer is charged from the real token usage that the provider reports:
  `credits = (input / 1M × input cost + output / 1M × output cost) × margin × credits per dollar`.
- Before calling any model, the app checks that the balance covers an estimate. If it doesn't, the request is refused with "not enough credits".
- Plans add credits:
  - the free trial is given at sign-up;
  - paid plans are bought through Stripe;
  - an admin can also assign a plan or adjust credits by hand.
- **BASIC plans** can only use the models linked to them. Trial and **STANDARD** plans can use every enabled model.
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

- **"Port 8000 is already in use":** an old backend is still running. Stop it, or close the terminal that runs it.
- **`prisma generate` fails with `EPERM ... query_engine-windows.dll.node`:** a running backend locks that file. Stop the backend and run the command again.
- **Every model fails:** open the admin panel, go to Models and press "Test all". The result tells you which keys are wrong or out of credit.
