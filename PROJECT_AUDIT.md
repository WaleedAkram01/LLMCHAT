# Project Audit: what is broken, what is missing, what to fix

Last updated: 2026-12-12

Apps:
- `chat-ai-frontend-main`: user app (Next.js, port 3000)
- `chat-ai-backend`: API (Express + Prisma, port 8000)
- `llm_admin-huzaifa`: admin panel (React CRA)

The original versions (from the `.zip` files) were compared with the current code. **No user feature was removed** since the original. Most bugs below were already in the original.

Status values: `todo` · `done` · `needs-user` (only you can do it) · `ask-first` (waiting for your decision)

---

## 0. Summary for the demo

| Priority | Area | Items |
|---|---|---|
| P0 | Security + demo-breakers | SEC-1..3, CHAT-1..6, AUTH-1..3, BILL-1..3, BUILD-1 |
| P1 | Guest mode (new) | GUEST-1..4 |
| P2 | Admin panel | ADM-1..12 |
| P3 | Missing user features | USER-1..6 |
| P4 | Stripe | STRIPE-1..7 (ask-first) |
| P4 | No plan may lose money: real AI prices + credit rate | BILL-6 (ask-first) |
| P5 | Setup / docs | DOC-1..4 |
| P6 | Going live | DEPLOY-1..6 |
| Only you | Keys, secrets | TODO-1..4 |

---

## 1. How tokens / credits are consumed (current code)

1. The user sends a message from `Input.jsx`, with the selected models, merge, think and web-search flags, and files. It goes to `POST /api/v1/ai/chat`.
2. The backend checks login, validates the input (max 10 models) and checks that the user owns the chat.
3. Balance pre-check: an **estimate** of 200 input and 500 output tokens per model, plus the merger. If the balance is too low, the request returns **402**.
4. Each model is called in parallel. The provider reports real token usage (`prompt_tokens` / `completion_tokens`). If it reports nothing, the estimate is about 4 characters per token.
5. Each successful model is charged separately:

   ```
   credits = ( input/1M × inputCostPer1MTokens
             + output/1M × outputCostPer1MTokens ) × marginMultiplier × creditsPerDollar
   ```

   - `inputCostPer1MTokens`, `outputCostPer1MTokens` and `marginMultiplier` are set per model by the admin (`AiModel` table).
   - `creditsPerDollar` is set by the admin on the "credits ratio" screen (`TokenPricing` table).
   - The charge is atomic: the user row is locked, `totalTokens = max(old − cost, 0)`, and a `ModelUsageRecord` is written.
6. Failed models are **not** charged.
7. Merger: one extra call to the model named in `MERGER_MODEL_NAME` (default "Groq"), charged the same way.
8. Think mode: an extra "reasoning" call, charged at the price of the database row with the same name.
9. Web search: only tokens are charged; per-search fees are not.

How the original did it: it charged a **fixed estimate** per call (200/500 tokens) instead of real usage. When the balance was too low it raised an error and then ignored it, so the answer was free.

Known gaps: BILL-3 and BILL-6 below. BILL-6 explains how the margin works and what each plan can cost us.

---

## 2. Security

### SEC-1: Provider API keys leak on public endpoints (CRITICAL) — `done`
- **Where:** `chat-ai-backend/src/controllers/subscriptionController.js` (`include: { aiModel: true }` in 4 places).
- **Impact:** `GET /subscriptions`, `/subscriptions/visible`, `/subscriptions/trial` and `/subscriptions/:id` need no login. They return each model row **including its `key`**, so anyone who opens the pricing page can see the provider keys in devtools. The keys are stored in plain text because `KEY_ENCRYPTION_SECRET` is not set.
- **Fix:** select only safe model fields (no `key`). Add e2e tests for these endpoints.

### SEC-2: A user can edit someone else's message — `done`
- **Where:** `aiController.js` (edit branch, ~line 800). The message is looked up by id only.
- **Fix:** also check that the message's chat belongs to the logged-in user.

### SEC-3: Admin login reveals which emails exist and which are admins — `done`
- **Where:** `adminAuthController.js:27-40`
- **Fix:** return the same "Invalid credentials" message in every case.

---

### SEC-4: Google accounts could be logged into with their Firebase UID — `done`
- Google sign-up stored a hash of the Firebase UID as the password. A UID is not a secret, so anyone who knew it could log in with email + UID.
- **Fix:** new Google accounts have no password; login never accepts the UID; `npm run clear-google-passwords` cleared the 1 old account on the live database (2026-12-09).

### SEC-5: Changing the password with a typo logged the user out — `done`
- A wrong current password returned 401, which the app treats as "session expired". Now 400.
- Google-only accounts crashed with a 500 here; now they get a clear message.

## 3. Chat & UX

### CHAT-1: New messages stop showing after 10 exchanges — `done`
- **Where:** `conversationController.js:192,225` (default limit 10); the frontend never asks for more (`chatRelatedApi.js:145`).
- **Impact:** in a long demo conversation, from the 11th message on, nothing new appears.
- **Fix:** load the latest messages, plus "load older".

### CHAT-2: A failed model disappears silently — `done`
- **Where:** `aiController.js:1774-1796`. The error text is never saved. The chat page reloads from the database, so the failed answer is just missing.
- **Impact:** a model with a broken key shows nothing. If **all** selected models fail, the user sees their prompt with nothing under it.
- **Fix:** save and show an error card ("Model X is unavailable right now"), and show a toast when all models fail.

### CHAT-3: Broken models can still be selected — `done`
- **Where:** `getAvailableModels` lists every `isAvailable` row, with no health check.
- **Status of keys (tested 2026-12-09 with the new admin "Test" button):**
  - Working: Groq, Deepseek, Mistral, GPT-OSS-120B, Qwen3.
  - Broken: Chat-Gpt (invalid key), Gemini (400 error), Grok, Perplexity and Claude (out of credits).
  - The 5 broken models were disabled in the database. Re-enable each one from the admin panel (click its status) once its key works.
- **Fix:**
  - Add an admin "Test key" button.
  - Mark the broken models unavailable.
  - Make think mode and the merger respect `isAvailable`.
  - Change think mode's fallback from Grok (which is broken) to a working model.

### CHAT-4: Error messages are hidden — `done`
- **Where:** `Input.jsx:249` always shows "Failed to send message". `ModelSelector.jsx:36` always shows "Failed to load AI models".
- **Fix:** show the real reason: not enough credits (402), no active plan (404), or the service being busy.

### CHAT-5: Empty conversations pile up after a failed send — `done`
- **Where:** `Input.jsx:191-208`. The conversation is created before sending.
- **Fix:** if the first send fails, delete the empty conversation.

### CHAT-6: Edit message is half-broken — `done`
- **Problems:**
  - The "(edited)" marker is never saved.
  - The old prompt may show twice.
  - An edit re-runs every model ever used in the conversation, not the current selection.
  - Errors are silent.
- **Where:** `conversationController.js:283-335`, `ChatHistory.jsx:243-246, 356`, `useChatData.js:200`.

### CHAT-7: Merge failures are silent — `done`
- **Problems:**
  - If only one model succeeds, the merge is skipped without a message.
  - Web-search error text can end up inside the merged answer.
- **Where:** `aiController.js:1792-1802`, `useChatData.js:142`.

### CHAT-8: Web search is fake for Deepseek and Mistral — `done`
- Real search works only for Groq gpt-oss, Grok, Perplexity, OpenAI and Gemini. For other models the app still adds "based on web search results".
- **Fix:** show the web-search toggle only for models that support it, or label it honestly.

### CHAT-9: Small upload bugs — `done` (partly)
- Fixed: PDFs now always go to the models as extracted text (the broken, uncharged Gemini summary was removed), and attachments show their real size.
- Still open: images are sent to every selected model, and models that can't read images return an error card (now visible instead of silent).
- Images are sent to models that can't read images, and those models then fail silently.
- The PDF summary uses `geminiModel.apiKey` where the field is `key`, so it always falls back to truncated text.
- The file size shown under an attachment is wrong.

### CHAT-10: Stop button — `done` (2026-12-12)
- **Before:** Stop only closed the browser's request. The server guessed from the closed connection, so closing the tab also counted as a stop, and the page had to keep reloading to find out what was saved.
- **Now:**
  - each message has a `requestId`, and Stop calls `POST /ai/chat/stop` with it;
  - the prompt stays in the chat, marked as stopped; the answers are dropped and refunded;
  - the message box is free at once;
  - closing the tab no longer loses the answer;
  - an edit without any model is refused before the old answers are removed;
  - stopped prompts are not sent to the models as context.
- **Where:** `services/stopRequests.js`, `aiController.js`, `Input.jsx`, `chat/page.jsx`, `PendingMessage.jsx`.
- **Limit:** running requests are kept in memory, so it works with one backend instance.
- **Tests:** `e2e/tests/api-stop.spec.js` (10 tests) and `ui-stop.spec.js` (browser).

---

## 4. Auth

### AUTH-1: An expired login is not handled — `done`
- **Where:** `apiSlice.js` has no 401 handling.
- **Impact:** the user still looks logged in while every call fails ("Authentication error" in the credits box).
- **Fix:** on a 401, log out and go to the login page.

### AUTH-2: Sign-out doesn't clear the previous user's data — `done`
- **Where:** `authSlice.js:22-27`.
- **Impact:** user B can see or inherit user A's open conversation.
- **Fix:** reset the chat, credits and API cache on logout.

### AUTH-3: The "verify your email" screen can never appear — `done`
- **Where:** `page.js:111` turns every 401 into "Incorrect password".
- **Fix:** read the backend's reason, and show the code-entry screen for unverified users.

### AUTH-4: Email verification did nothing — `done` (switched off until email works)
- **Where:** `register` set `emailVerified: true` straight away, so the emailed code was never needed.
- **Impact:** any made-up email got a free trial (500,000 credits) and referral credits, so fake accounts could farm credits.
- **Fix:**
  - with `REQUIRE_EMAIL_VERIFICATION=true`, a new email sign-up must enter the 6-digit code first;
  - the free trial and referral credits are given only after the code is entered;
  - the code lasts 10 minutes and locks after 5 wrong tries;
  - signing up again with an unverified email sends a new code;
  - if the email can't be sent, the sign-up is undone with a clear message, so nobody gets stuck;
  - `EMAIL_TRANSPORT=log` writes emails to the log, for tests.
- **Tests:** `e2e/tests/api-email-verification.spec.js` and `api-referral.spec.js`.
- **Live:** off for now, because Gmail rejects the current `EMAIL_USER` / `EMAIL_PASSWORD` (see TODO-5).

---

## 5. Billing / tokens

### BILL-1: A fresh database is missing the required rows — `done`
- With no `TokenPricing` row, **every chat fails with a 500 error**.
- With no trial `Subscription` row, **new users get 0 credits** and see "Subscription Expired".
- **Fix:** an idempotent seed script that creates both if they are missing.

### BILL-2: Think mode is charged before the balance check — `done`
- A user can pay for "thinking" and then get a 402 anyway.
- Think and merge are priced by row **name**, which may be a different model from the one actually called.
- **Fix:** run the balance check first, and price by the model actually used.

### BILL-3: The pre-check is an estimate, so the last message can be partly free — `todo`
- Two requests sent at the same time can both pass the check. The final charge is capped at the remaining balance.
- Acceptable for the demo; documented here.

### BILL-4: Paid plan rules are only enforced in the UI — `done`
- The chat endpoint ignored plan expiry and the plan's model list; it checked only the balance.
- **Fix:** one rule in `services/planAccess.js`, used by both the model list and the chat endpoint:
  - the plan must be active and not expired (403 "no active plan" otherwise);
  - a paid plan wins over the trial;
  - a BASIC plan allows only its linked models (403 naming the model otherwise).
- **Found on the live database:** the Basic plan had **no models linked**, so a Basic buyer would have seen "No AI models available". A BASIC plan with no linked models now allows every model, and Basic was linked to the cheap models (see below).

### BILL-5: Deleting a conversation deleted its billing records — `done`
- Usage records cascaded with the chat, so the dashboard and per-user usage lost those charges.
- **Fix:** usage records now keep `userId` and survive the delete (`chatId` becomes empty). The 97 live records were backfilled.

### BILL-6: Credits, real AI prices and plan prices must match, so no plan loses money — `ask-first`

**Nothing has been changed yet.** Live values were read on 2026-12-12.

**The rule.** The most a plan can cost us, if the user spends every credit, is:

```
max AI cost of a plan = plan credits ÷ ( marginMultiplier × creditsPerDollar )
```

This is only true when the model costs in the admin panel are the provider's **real** prices. Today they are guesses.

**Today:** `marginMultiplier` = 2 and `creditsPerDollar` = 10,000, so 20,000 credits stand for $1 of AI cost.

| Plan | Price | Credits | Max AI cost by the rule | Result |
|---|---|---|---|---|
| Free trial | $0 | 500,000 | $25 | −$25 per user |
| Basic (monthly) | $20 | 1,000,000 | $50 | −$30 |
| Standard (monthly) | $40 | 2,000,000 | $100 | −$60 |

**Why we are not losing that much today.** The costs saved for our working models are far above the real ones, which hides the problem:

| Model | Saved cost (in / out per 1M) | Real price (in / out per 1M) | Worst real cost of 1,000,000 credits today |
|---|---|---|---|
| Groq (`openai/gpt-oss-20b`) | $5 / $10 | $0.17 / $0.36 | about $1.80 |
| GPT-OSS-120B | $5 / $10 | $0.33 / $0.71 | about $3.55 |
| Qwen3 (`qwen/qwen3.8-27b`) | $5 / $10 | $0.80 / $4.00 | **$20, all of Basic's price** |
| Mistral (`mistral-small-latest`) | $10 / $10 | $0.15 / $0.60 | about $3 |
| Deepseek (`deepseek-chat`) | $10 / $10 | $0.30 / $1.20 (peak hours) | about $6 |

The real prices come from third-party pages found on 2026-12-12 ([Groq GPT-OSS](https://omidsaffari.com/blog/groq-pricing), [Groq Qwen](https://plugsky.com/articles/groq-pricing), [Mistral](https://www.maximem.ai/blog/mistral-api-pricing-2026), [DeepSeek](https://costgoat.com/pricing/deepseek-api)). Sources disagree on some of them: Groq seems to have raised GPT-OSS prices around 1 December, and no source names `deepseek-chat` itself. **Check each provider's own pricing page before saving a price.**

**Two ways this becomes a real loss:**
1. **Saving the real prices but leaving the rate at 10,000.** The first table then becomes true: Basic can cost $50. Prices and rate must change together.
2. **Turning on an expensive model with its current saved cost.** Chat-Gpt (`gpt-4o`) is saved as $5 / $5 and Claude as $10 / $10, and their real output prices are higher than that. They are switched off today. Correct their costs before switching them on.

**Proposed change:** real model prices **and** `creditsPerDollar` = **50,000** (margin stays 2, so 100,000 credits stand for $1 of real AI cost).

| Plan | Price | Max AI cost | Minimum left for us |
|---|---|---|---|
| Free trial, as now (500,000) | $0 | $5 | −$5 per user |
| Free trial, reduced to 100,000 | $0 | $1 | −$1 per user |
| Basic (monthly) | $20 | $10 | **+$10** |
| Standard (monthly) | $40 | $20 | **+$20** |

- "Left for us" is before payment fees, hosting and tax. A user who doesn't spend every credit leaves us more.
- Plan prices, paid credits and Stripe stay as they are.
- It is fairer to users too. An average Groq message so far (about 5,800 tokens in, 560 out) costs about 700 credits today and would cost about 120. Qwen3 gets a little dearer: about 165 → 225 credits.
- Changing only the rate, without the real prices, would make every chat 5 times dearer for users. Don't do that either.

**Other places where money can leak:**

| # | Leak | Suggested fix |
|---|---|---|
| 1 | Free trial: 500,000 credits for 365 days, and fake sign-ups are easy while email verification is off | Trial of 100,000 credits for 30 days; turn verification on (TODO-5) |
| 2 | The whole chat history is sent with every message. One real call had 346,987 input tokens | Send only the latest part of a long chat |
| 3 | The balance check assumes 200 tokens in and 500 out (BILL-3), so the last message can cost more than the balance, and we pay the rest | Estimate from the real length of the history |
| 4 | Answers have no length limit (only Perplexity has one, 4,000 tokens) | Set a limit for every model |
| 5 | Guests: 10 free messages a day (30 per IP address). Their tokens are recorded but not turned into a cost, and there is no limit for all guests together | Allow only the cheapest model, record usage, add a daily total limit |
| 6 | Stopped answers are refunded, but the provider still charges us | Accept for now; limit refunds per day if it is abused |
| 7 | Web-search fees per search are not charged | Add a fixed credit charge per search |
| 8 | Referral: 10,000 credits for the referrer (max 20 friends), 5,000 for the friend | Fine at the new rate: $2 at most per referrer |

**Yearly plans: good for us, unfair to the buyer.** A yearly Basic costs $200 but gives its 1,000,000 credits **once**, the same as one $20 month (`purchaseController.js`, `creditTokensOnce`). Giving 12 months of credits would cost us at most $120 of $200 at the new rate, so there is still at least $80 left. This touches the payment code, so it waits for your decision with section 9.

**Order of work:**
1. Confirm the real prices on the providers' own pages.
2. In the same sitting, save the real prices (admin → models) and set the rate to 50,000 (admin → credits ratio). Do it when nobody is chatting.
3. Set the same rate in `scripts/seedDefaults.js`, so a new database starts correctly.
4. Reduce the free trial for new users. Existing balances stay as they are.
5. Send one message with each working model and check the charge: `real cost × 2 × 50,000`.
6. Fix leaks 2, 3 and 4, then 5 and 7, with tests.
7. Correct slide 14: "Credit limits keep our cost under control".
8. Check provider prices again every month; they change.

---

## 6. Guest mode (new feature)

Fact: **neither the original nor the current version had guest chat.** The original's "chat without login" was a security hole (anyone could spend any user's credits by sending that user's id).

### GUEST-1: Backend guest chat endpoint — `done`
- `POST /api/v1/guest/session` gives a signed guest token; `POST /api/v1/guest/chat` sends a message. No login.
- Only models marked **Guest allowed**. On the live database these are the free Groq models: Groq (gpt-oss-20b), GPT-OSS-120B and Qwen3.
- Tested live on 2026-12-09: Groq and Qwen3 both answered a guest message.
- At most 2 models per message.
- No think mode, web search, upload or merge.

### GUEST-2: Guest limit — `done`
- 10 messages per day per guest by default (admin can change it).
- Tracked by guest token **and** IP (an IP gets at most 3× the limit, so a new token does not reset it), in a `GuestUsage` table.
- The route is also rate-limited.

### GUEST-3: Guest UI — `done`
- A separate `/guest` page (linked from the login page: "Try it first without an account").
- A banner: "Guest: X messages left today. Sign up for more."
- History is kept only in the browser (localStorage).
- When the limit is reached, a sign-up pop-up appears.

### GUEST-4: Admin controls for guests — `done`
- A "Guest allowed" toggle per model.
- A setting for the daily guest limit.

---

## 7. Admin panel

### ADM-1: The admin app is not started with the project, and its port clashes — `done`
- It starts on port 3000 (the same port as the user app), and the API URL is hardcoded.
- **Fix:** port 3001, the API URL taken from the `REACT_APP_API_URL` setting, and started by the root `npm run dev`.

### ADM-2: There is no dashboard — `done`
- There is no overview of users, messages, credits used per model, or revenue.
- The data already exists in `ModelUsageRecord` and `Transaction`.

### ADM-3: User balance can't be seen or edited; users can't be banned — `done`
- The users table doesn't show the balance.
- There is no endpoint or UI to add or remove credits, ban or unban a user, or see a user's usage.

### ADM-4: Deleting a user doesn't cancel their Stripe subscription — `ask-first`
- Fixed: login now rejects deleted users (401) and banned users (403).
- Still open: cancelling the Stripe subscription on delete. It touches Stripe, so it waits for your decision.

### ADM-5: Model form bugs — `done`
- Unticking "Available" when creating a model is ignored.
- Negative or empty costs are accepted. A negative cost **adds** credits to the user.
- The default margin is 20 in the database but 2 in the form and controller.
- There is no quick on/off toggle.

### ADM-6: Deleting a model wipes its billing history — `done`
- The delete cascades to `ModelUsageRecord`.
- **Fix:** soft-disable the model instead.

### ADM-7: Plan prices must be whole dollars — `done`
- `priceMonthly` and `priceYearly` are `Int`, but the form allows 9.99, which crashes.
- **Fix:** store prices as decimals.

### ADM-8: Plan edit bugs — `done` (except Stripe)
- Clearing a price sets it to 0, while Stripe still sells it at the old price. **Fixed:** a blank field keeps its value; 0 removes that price and its Stripe price id.
- The "at least one price" check never runs. **Fixed.**
- Old Stripe prices are never archived. **Waits for the Stripe decision.**

### ADM-9: A plan can't be deleted once any user has had it — `done`
- The database blocks the delete.
- **Fix:** hide or archive the plan instead.

### ADM-10: Manual plan assignment bugs — `done`
- A plan the user ever had can't be assigned again.
- Assignment can **wipe purchased credits** (`carryOverTokens=false`).
- The steps don't run in one database transaction.
- Nothing appears on the Sales page.

### ADM-11: Session handling — `done`
- An expired token shows empty tables instead of the login page. **Fixed:** any 401 sends the admin to the login page.
- The token is printed to the browser console. **Fixed.**
- Admin password change doesn't log out old sessions. **Fixed** for admins and users: a password change or reset signs out every other session (`User.passwordChangedAt`); the session that made the change gets a new token and stays signed in. A wrong current password is now a 400, so it no longer logs the admin out.

### ADM-12: Dead code — `done` (small leftovers)
- Removed: `API_ROUTES`, `HomePage`, the firebase import in settings, `webpack.config.js` (it pointed to a missing file), debug `console.log`s.
- Left on purpose: `userSlice` (harmless, wired into the store) and the `"myadmin": "file:"` self-dependency (removing it needs a reinstall).

---

## 8. Missing user features (the backend already supports them)

| ID | Feature | Status |
|---|---|---|
| USER-1 | Rename / delete a conversation in the sidebar (pencil and bin on each row; delete asks first) | `done` |
| USER-2 | Profile page (`/profile`, in the menu): name, credits, change password | `done` |
| USER-3 | Credits refresh right after a purchase (today it waits up to 5 minutes) | `done` |
| USER-4 | Error toasts show the real message (`error.data.message`) | `done` |
| USER-5 | "New conversation" opens the new conversation; the dialog fits on phones | `done` |
| USER-6 | Remove dead code: `CheckoutForm.jsx`, `Responses.jsx`, unused API hooks | `done` |
| USER-7 | Dark mode (CSS present but commented out) | `todo` (low priority) |

---

## 9. Stripe / payments — `ask-first`

What works today:
- Monthly and yearly **subscriptions** through Stripe Checkout (redirect).
- The success page activates the plan and adds credits once.
- A webhook exists for renewals, updates and cancellations.

What is wrong or missing:

| ID | Problem |
|---|---|
| STRIPE-1 | "Upgrade" creates a **second** subscription, so the user is billed twice |
| STRIPE-2 | Stripe API `2025-03-31.basil` moved `current_period_end`, so plan end dates are wrong (always now + 30 days or 1 year) |
| STRIPE-3 | No cancel-subscription button and no payment-history page (the backend routes exist) |
| STRIPE-4 | Cancel takes effect immediately, although the code comment says "at period end" |
| STRIPE-5 | `STRIPE_WEBHOOK_SECRET` is missing, so the webhook returns 500 |
| STRIPE-6 | Every checkout syncs **all** plans with Stripe first (slow, many API calls) |
| STRIPE-7 | No one-time credit packs (top-ups); subscriptions only |

**Decision needed from you:**
- subscriptions only, credit packs only, or both;
- test mode for the demo, or live.

---

## 10. Setup & docs

### BUILD-1: `next build` will likely fail — `done`
- `/subscriptions` and `/payment-success` use `useSearchParams` without `<Suspense>`.

### DOC-1: The README is the default Next.js template — `done`
- A root `README.md` now covers setup, running all 3 apps, how credits work, the admin panel, tests and common problems.

### DOC-2: No `.env.example` files — `done`
- `chat-ai-backend/.env.example` lists every setting the backend reads; the frontend and admin examples are filled in.

### DOC-3: A fresh clone crashes — `done`
- It needed `serviceAccountKey.json` and `JWT_SECRET`.
- **Fix:** without the key file the backend now starts, logs a warning, and only Google sign-in is off (it answers "not set up"). A missing `JWT_SECRET` stops the server with a clear message. Both are in the README.

### DOC-4: A cold Neon database can fail the first chat — `done`
- Several controllers used their own Prisma client, without the retry wrapper.
- **Fix:** all controllers now use the shared client in `src/config/prisma.js`, which retries when the database is waking up.

### Note: the migration `20260924000000_sync_schema` is only for fresh databases
- Don't run `migrate deploy` on the existing Neon database.

---

## 11. Going live (2026-12-12)

| What | Where |
|---|---|
| Code | https://github.com/WaleedAkram01/LLMCHAT (private, branch `main`) |
| User app | https://llmchat-app.vercel.app |
| Admin panel | https://llmchat-admin.vercel.app |
| Backend | https://llmchat-backend-f4r5.onrender.com (Render free plan, Virginia) |

The README has the settings of each host. A push to `main` updates all three apps.

| ID | What | Status |
|---|---|---|
| DEPLOY-1 | One new GitHub repository for the three apps, without `.env`, key files or zips. The backend's old git history contains secrets, so it was not used; it is kept in `d:\verimind-backup\chat-ai-backend-old.git` and must never be pushed | `done` |
| DEPLOY-2 | Next.js 15.2.5 had a serious security hole and Vercel refuses it; now 15.2.9 | `done` |
| DEPLOY-3 | Docker build fixed: Prisma client is generated, Chrome is installed for invoices, and the `zod` / `openai` version conflict no longer stops the install | `done` |
| DEPLOY-4 | The Google key can be given as the `FIREBASE_SERVICE_ACCOUNT` setting, for hosts where the key file can't be uploaded | `done` |
| DEPLOY-5 | Live checks: pages load, only our two sites may call the API, admin data needs a login, a guest message was answered | `done` |
| DEPLOY-6 | Google sign-in, normal login, credits and the Stop button tried by hand on the live app | `needs-user` |

Known limits: the backend sleeps after 15 minutes; emails are blocked on Render's free plan; uploaded files are lost on a restart; live and local share one database.

---

## 12. Only you can do this — `needs-user`

| ID | Task |
|---|---|
| TODO-1 | Fix or recharge the provider keys: OpenAI and Gemini (invalid); Grok, Perplexity and Claude (no credits) |
| TODO-2 | **Urgent: rotate every secret.** Old ones are in the history of the previous backend repository, and keys were also pasted into a browser chat during deployment. Start with the database password, Stripe key and Gmail app password, then the AI keys and `JWT_SECRET`. Update both Render and the local `.env`; AI keys also in the admin panel. The new GitHub repository contains no secrets |
| TODO-3 | Set `KEY_ENCRYPTION_SECRET` (the same value on Render and locally, because both use one database) and `STRIPE_WEBHOOK_SECRET`. `CORS_ORIGINS` is set on Render |
| TODO-4 | Allow `localhost` in Firebase Auth for Google login on the laptop. The live app's domain was added on 2026-12-12 |
| TODO-5 | **Email sending is broken:** Gmail rejects `EMAIL_USER` / `EMAIL_PASSWORD` (535 "Username and Password not accepted"). Put a Gmail **App password** in the backend `.env`, then set `REQUIRE_EMAIL_VERIFICATION=true`. Until then, forgot-password emails don't arrive either. On the live backend a new password is not enough: Render's free plan blocks email ports, so it needs a paid plan or an email service that works over HTTPS |
