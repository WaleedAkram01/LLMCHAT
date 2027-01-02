# End-to-end tests

Playwright tests that run the real frontend, backend and database together.

```bash
cd e2e
npm install
npx playwright install chromium
npm test              # run everything (5 to 12 minutes)
npm run test:ui       # interactive mode
npm run report        # open the last HTML report
```

## What the test run starts

`global-setup.js` builds a throwaway stack. Nothing touches your real database, API keys, Stripe account or email:

| Piece | Port | Notes |
|---|---|---|
| Embedded PostgreSQL | 54329 | Fresh database each run, built with `prisma migrate deploy` |
| Mock LLM server | 4010 | OpenAI-compatible; echoes prompts so tests can check exactly what reached the model |
| Mock Stripe server | 4011 | In memory; buys, renews, declines cards (`infra/mockStripe.js`) |
| Backend | 5055 | Real `server.js`; every secret from `.env` is overridden with a test value |
| Frontend | 3055 | `next dev` pointed at the test backend |

Logs for each run are in `.state/backend.log` and `.state/frontend.log`.

## On a computer with little memory

`next dev` needs about 1 GB of free memory and can crash, which shows up as page-load timeouts. Run the API tests without it:

```bash
E2E_API_ONLY=1 npx playwright test api-
```

For the browser tests, use a production build:
1. Build the user app with `NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1/`. Do this in a copy of the folder, so a running dev server is not disturbed.
2. Start it there with `npx next start -p 3055`.
3. Run `E2E_API_ONLY=1 npx playwright test ui-`.

Last full run, 2026-12-12: 95 API tests passed (1 skipped, it needs the frontend) and all 8 browser tests passed.

## Test suites

- **`api-security.spec.js`**:
  - authentication on every protected route
  - users can't read or act on each other's data
  - API keys never leak and are encrypted at rest
  - file-path injection and upload ownership
  - conversation isolation between users
  - input validation, including Prisma operator injection
- **`api-billing.spec.js`**:
  - charges use the token counts the provider reports
  - failed models aren't merged or charged
  - concurrent requests never push a balance below zero
- **`api-stripe-webhook.spec.js`**:
  - webhook signature check
  - a payment is credited only once, even when the same event arrives again or several times at the same moment
  - a renewal replaces the old plan credits; a failed one gives nothing
  - when a subscription ends, the plan and its credits end
- **`api-plan-change.spec.js`**: buying, upgrades, downgrades, yearly plans, cancel and resume, refused cards, renewals without a webhook
- **`ui-billing.spec.js`** runs in the browser: the plans page from first purchase to cancel
- **`api-stop.spec.js`**:
  - a stopped prompt stays, its answer is dropped and refunded
  - Stop doesn't wait for the model, and works even if it arrives before the message
  - users can't stop each other's messages
  - closing the page doesn't lose the answer
- **`ui-stop.spec.js`** runs in the browser: the Stop button frees the message box, no late answer appears, and the next message works
- **`ui-chat.spec.js`** runs in the browser:
  - login and logout
  - chatting with several models
  - file upload
  - history kept after a page reload
  - public share links
  - route protection
