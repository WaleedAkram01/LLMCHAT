# Project Audit: what is broken, what is missing, what to fix

Last updated: 2026-12-17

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
| P4 | Stripe | STRIPE-1..6 (done 2027-01-02), STRIPE-7 open |
| P4 | No plan may lose money: real AI prices + credit rate | BILL-6 (done; plan prices ask-first) |
| P5 | Setup / docs | DOC-1..4 |
| P6 | Going live | DEPLOY-1..6 |
| Only you | Keys, secrets | TODO-1..4 |

---

## 1. How tokens / credits are consumed (current code)

1. The user sends a message from `Input.jsx`, with the selected models, merge, think and web-search flags, and files. It goes to `POST /api/v1/ai/chat`.
2. The backend checks login, validates the input (max 10 models) and checks that the user owns the chat.
3. Balance pre-check: an **estimate** per model from the real prompt, files and history, assuming a full-length answer (4,096 tokens), plus think and merge calls. If the balance is too low, the request returns **402**. Each model is sent only its own earlier answers, at most 3,000 tokens of history.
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
9. Web search: tokens plus a fee per search ($0.025 OpenAI/xAI, $0.005 others), with the same margin.

How the original did it: it charged a **fixed estimate** per call (200/500 tokens) instead of real usage. When the balance was too low it raised an error and then ignored it, so the answer was free.

BILL-6 below explains how the margin works, the real prices and what each plan can cost us.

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

### BILL-3: The pre-check is an estimate, so the last message can be partly free — `done`
- The check now uses the real prompt, files and history and a full-length answer (BILL-6).
- Still open: two requests sent at the same moment can both pass the check. The final charge is capped at the remaining balance, so the loss is at most one request.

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

### BILL-6: Credits, real AI prices and plan prices must match, so no plan loses money — `done` (plan prices: `ask-first`)

**The rule.** If a user spends every credit, the most a plan can cost us is:

```
max AI cost of a plan = plan credits ÷ ( marginMultiplier × creditsPerDollar )
```

This holds only when the model costs in the admin panel are the providers' **real** prices.

**Done on 2026-12-17**

| What | Before | Now |
|---|---|---|
| `creditsPerDollar` (admin → credits ratio) | 10,000 | **50,000** (margin stays 2, so 100,000 credits = $1 of real AI cost) |
| Model costs (admin → models) | Round guesses ($5–$10 per 1M) | Real prices (table below) |
| Free trial for new users | 500,000 credits, 365 days | **100,000 credits, 30 days** (existing users keep theirs) |
| `scripts/seedDefaults.js` (new database) | 100 credits per $1 | Same as live: 50,000, trial 100,000 for 30 days |

The old values are saved in the scratchpad file `pricing-backup-2026-12-17.json`.

| Model | Saved now (USD per 1M, in / out) | Source |
|---|---|---|
| Groq (`openai/gpt-oss-20b`) | 0.17 / 0.36 | [console.groq.com/docs/models](https://console.groq.com/docs/models) |
| GPT-OSS-120B | 0.33 / 0.71 | same |
| Qwen3 (`qwen/qwen3.8-27b`) | 0.80 / 4.00 | same |
| Mistral (`mistral-small-latest` = Mistral Small 4) | 0.15 / 0.60 | [docs.mistral.ai/inference/pricing](https://docs.mistral.ai/inference/pricing) |
| GLM-5.3-Flash (`zai-glm-5-3-flash`, on the Mistral key) | 0.15 / 0.50 | same as Mistral |
| Mistral-5-Flash (`mistral-5-flash`) | 0.21 / 0.60 | same as Mistral |
| Deepseek (`deepseek-chat`) | 0.30 / 1.20 | [api-docs.deepseek.com](https://api-docs.deepseek.com/quick_start/pricing): `deepseek-chat` is no longer listed, so the peak price of its successor `deepseek-flash` is used, the safe side |
| Chat-Gpt (`gpt-4o`, off) | 2.50 / 10.00 | [developers.openai.com/api/docs/pricing](https://developers.openai.com/api/docs/pricing) |
| Claude (`claude-sonnet-4-5`, off) | 3.00 / 15.00 | [platform.claude.com pricing](https://platform.claude.com/docs/en/about-claude/pricing): this model is **retired** on Anthropic's own API; switch to `claude-sonnet-4-6` (same price) before turning it on |
| Gemini, Grok, Perplexity (off) | 0.30 / 2.50, 0.30 / 0.50, 3.00 / 15.00 | Not found on the official pages; **check before turning them on** |
| Gemma-2, Compound-Beta (off) | unchanged | Shut down by Groq; can be deleted |

**What each plan can cost us now (if every credit is spent):**

| Plan | Price | Credits | Max AI cost | Minimum left for us |
|---|---|---|---|---|
| Free trial | $0 | 100,000 | $1 | −$1 per user |
| Basic (monthly) | $20 | 1,000,000 | $10 | **+$10** |
| Basic (yearly) | $200 | 12,000,000 | $120 | **+$80** |
| Standard (monthly) | $40 | 3,000,000 | $30 | **+$10** |
| Standard (yearly) | $400 | 36,000,000 | $360 | **+$40** (about $28 after card fees) |

"Left for us" is before payment fees (about $0.90 on $20), hosting and tax. A user who doesn't spend every credit leaves more.

For users, an average Groq message (about 5,800 tokens in, 560 out) went from about 700 credits to about 120. Qwen3 is a little dearer (about 165 → 225).

**Leaks closed in the code** (`services/usageLimits.js`, tests in `e2e/tests/api-usage-limits.spec.js`):

| # | Leak | Fix | Status |
|---|---|---|---|
| 1 | Every model was sent **all** models' earlier answers and the think notes. One call had 346,987 input tokens | Each model gets the prompts and only its own earlier answers (or the merged one), newest first, at most 3,000 tokens (`MAX_HISTORY_TOKENS`) | `done` |
| 2 | Answers had no length limit (only Perplexity had one) | Every call, including think, merge and OpenAI web search, is limited to 4,096 tokens (`MAX_OUTPUT_TOKENS`) | `done` |
| 9 | Groq allows 8,000 tokens per minute per model on our plan, and counts the history **plus** the answer limit. Longer requests were refused, and the app said "account out of credits" | History 3,000 + answer limit 4,096 fit under 8,000. A rate-limit error now says "the provider is busy, try again in a minute". Several big questions within one minute can still hit the limit: Groq's paid Dev tier raises it | `done` (Dev tier: `needs-user`) |
| 3 | The balance check assumed 200 tokens in and 500 out (BILL-3) | It now counts the real prompt, files and history, and a full-length answer; pictures count 1,500 tokens instead of their file size | `done` |
| 4 | Web search fees were not charged | A fee per search gets the same margin: $0.025 for OpenAI and xAI, $0.005 for the others (`WEB_SEARCH_FEE_USD` overrides). Groq publishes no search price | `done` |
| 5 | Guests: no limit for all guests together, and long browser history | All guests together: 500 messages a day (`GUEST_TOTAL_DAILY_LIMIT`); history at most 3,000 tokens | `done` |
| 6 | Fake sign-ups for free credits | Smaller trial (above). Email verification still needs the Gmail password (TODO-5) | `needs-user` |
| 7 | Stopped answers are refunded, but the provider still charges us | Accepted for now | `todo` |
| 8 | Two requests at the same moment can both pass the balance check | The charge never goes below zero, so the loss is at most one request | `todo` |

**Guest cost:** at 500 messages a day, guests cost about $1–2 a day with normal answers. The worst case is about $21 a day: every guest picks Qwen3 and GPT-OSS-120B and gets full-length answers. Turning off "Guest allowed" for Qwen3 (admin → models) brings the worst case to about $5.

**Waiting for your decision (`ask-first`):**
1. **Plan prices.** AI Fiesta sells 100+ models for $12 a month. A Basic plan at $10 with 500,000 credits would still leave at least $5. Changing prices creates new Stripe prices.

**Keep doing:** check the providers' prices every month and update them in the admin panel. When a price changes, the plans stay safe only if the credits rate and plan credits still follow the rule above.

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

### ADM-13: Deleting a user only hid them, so their email was stuck — `done` (2026-12-17)
- Delete only set `softDeleted`. The user then got "No user found" on login, "This account is not available" with Google, and "email already exists" on sign-up.
- Found live: on 2026-12-17 at 10:37–10:38 UTC four users were deleted from the admin panel, including user 1. User 1 was restored (30 conversations and credits were intact).
- **Fix:** Delete now removes the user for good: account, chats, plans, payments and uploaded files. The email can sign up again.
  - Credit usage records stay, for the usage totals.
  - Refused (409) while the user has a paid Stripe subscription running, because Stripe would keep charging. Cancel it first.
  - The admin popup says it can't be undone and shows the server's reason on failure.
- Tests: `e2e/tests/api-admin.spec.js` (delete, then sign up again; Stripe user refused).
- Users 2, 3, 4, 5, 9 and 12, hidden by the old delete, were removed for good on 2026-12-17 (none had a Stripe plan running).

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

## 9. Stripe / payments — `done` on 2027-01-02 (STRIPE-7 open)

**The rules**
- One user, one plan, one Stripe subscription.
- Every payment replaces the old plan credits with new ones. Referral and admin credits are kept (`User.planCredits` is the plan's part of `totalTokens`).
- A yearly plan gives 12 months of credits at the start.
- **Upgrade** (a higher charge): now. A new period starts, and the value of the unused credits comes off the bill in whole dollars. It goes by credits, not by days; otherwise someone could spend all credits and still get money back.
- **Downgrade** (same billing period): at the next renewal. Yearly to monthly: only after the year ends.
- **Cancel:** at the end of the paid period; can be undone until then.
- A plan opens only the models linked to it (admin → Plans). A new model is in no plan until you add it.

| Plan | Models |
|---|---|
| Free | Groq, GPT-OSS-120B, Qwen3, Mistral |
| Basic, Standard | the same 4, GLM-5.3-Flash, Mistral-5-Flash |

Deepseek is on, but in no plan.

**Where:** `services/billing.js` (Stripe), `services/planCredits.js` (giving plans and credits), `services/planAccess.js` (who may use what).

| ID | Problem | Fix |
|---|---|---|
| STRIPE-1 | "Upgrade" created a **second** subscription | `POST /purchase/change-plan` changes the running one; a second checkout is refused; extras are cancelled |
| STRIPE-2 | Plan end dates were wrong with API `2025-03-31.basil` | The date comes from the paid invoice |
| STRIPE-3 | No cancel button or payment history | Both are on the plans page, with "Manage card" (Stripe's page) |
| STRIPE-4 | Cancel took effect immediately | It waits for the period end |
| STRIPE-5 | No webhook, so renewals gave nothing | The app also asks Stripe itself once a period is over. The webhook is still needed for failed payments to show on time: `needs-user` (TODO-3) |
| STRIPE-6 | Every checkout synced all plans | Only the chosen plan's price is checked |
| STRIPE-7 | No one-time credit packs | `todo` |

**Not handled:** a refund or a dispute made in the Stripe dashboard does not take credits back.

**Live data changed on 2027-01-02** (`scripts/applyPlanRules.js`; old values in `d:\verimind-backup\plan-rules-*.json`): models and credits of all plans, and user 16: two duplicate Basic subscriptions cancelled, balance 4,100,000 → 3,000,000.

**After the next deploy:** run `node scripts/applyPlanRules.js --credits-only --apply` once.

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
