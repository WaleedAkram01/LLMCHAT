# Admin panel changes

What changed on each page of the admin panel, compared with the original project.

- **Live:** https://llmchat-admin.vercel.app (since 2026-12-12)
- **On the laptop:** http://localhost:3001

Both use the same database, so a change made in one shows in the other.

For the live version, `vercel.json` was added. Without it, refreshing a page such as `/users` would show "not found".

| Page | Done |
|---|---|
| Layout (sidebar, header, login) | yes |
| Users | yes |
| Dashboard | yes |
| Api keys (AI models) | yes |
| Plans | yes |
| Sales (Payments) | yes |
| Settings | yes |

---

## Layout: sidebar, header, login

**Before:**
- A tall blue header with "LLMchat" and "LLM admin panel".
- A narrow blue sidebar with big icons, white lines between items, and cut-off names ("Dashbo...").
- The login route was inside the page layout.

**Now:**
- No header.
- A white sidebar with the **LLMchat admin** name, one small icon per page, and the open page in grey.
- The admin email and **Log out** sit at the bottom of the sidebar.
- On small screens the sidebar shows icons only.
- Menu names: "Api keys" is now **AI models**; "Sales" is now **Payments**.
- After login the **Dashboard** opens first. Users moved to `/users`. An unknown link goes to the Dashboard.
- The login page uses the same style.
- The browser tab says "LLMchat Admin".
- Plain style on every page: the same title row, white boxes with a thin border on a light grey background, no colored icons, gradients or shadows.
- Fixed: the old menu gave React warnings in the console.

---

## Users

**Before:** name, email, plan, a plan drop-down in every row, and a Delete button.

**Now:** one clean table.

| User | Plan | Credits | ⋯ |
|---|---|---|---|
| name, with the email below it | the plan as a tag, or "No plan" | the balance (sortable) | the actions menu |

The **⋯** menu has:
- **Add / remove credits:** `1000` adds 1000 credits, `-1000` removes 1000. The balance never goes below 0.
- **Give a plan:** gives a plan without payment and adds its credits. Useful for the demo while Stripe is not settled. It used to sit as a drop-down in every row; now it is here.
- **View usage:** which models the user used, how many credits they spent, and their payments.
- **Ban / Unban:** a banned user can't log in or chat. Unban gives everything back.
- **Delete:** removes the user.

**Fixed behind the scenes:**
- Giving a plan no longer wipes credits the user bought.
- A plan can be given again once it has expired.
- Each plan given by hand shows on the Sales page as $0.

---

## Dashboard (new page)

**Before:** there was no Dashboard. The menu started at Users. An old `HomePage` file existed, but it was fully commented out, was not in the menu, and only showed fake "blogs" data from a template. It was deleted.

**Now:** a new first menu item. A read-only overview; nothing can be changed here.

**Top row (4 numbers):**
- **Users:** total users, new this week.
- **AI answers:** every answer a model gave (5 models on one question = 5 answers).
- **Revenue:** money from Stripe payments. Plans given by an admin ($0) are not counted.
- **Guest messages:** messages sent from the `/guest` page without an account.

**Activity:** a Recharts bar chart of AI answers per day for the last 14 days. Hover a bar to see the count.

**Answers per model:** each model with its number of answers and a thin bar. Next to the title: how many models are on.

**Newest users:** the last 5 sign-ups, with how long ago.

**Most active users:** the 5 users with the most AI answers.

**While loading:** grey placeholder boxes (antd Skeleton).

**Fixed:**
- Removed the "Our cost" column. We use free keys, so it showed money we never paid.
- Removed the Refresh button. Opening the page loads fresh data.
- The hand-made chart is replaced with Recharts.
- Admin-given $0 plans were counted as payments.
- The chart skipped days with no answers.

---

## Api keys (now titled "AI models")

**Before:**
- A "Credits ratio" box at the top.
- An "Add New API Key" form that opens and closes.
- A table: Name, API Key (first 8 letters), Model, Status, Pricing, Last modified, and Edit / Delete buttons.

**Now:**
- **Top:** two small settings boxes side by side:
  - **Credits for $1:** how many credits one dollar of model cost is worth. Changed from 100 to **10,000** on Dec 11, 2026, so one answer costs about 100–200 credits and the plan credit amounts make sense.
  - **Guest messages per day:** the limit for people without an account (10 now). 0 turns guest chat off.
- **Add model** button: opens a pop-up form. The same form is used for Edit.
- **Test all keys** button: checks every model's key in one go.
- **Table:**

| Model | On | Guests | Price per 1M tokens | Key check | ⋯ |
|---|---|---|---|---|---|
| name, with the model id below | switch: off = hidden from users | switch: on = usable on the `/guest` page | provider price in / out, and our margin | ✓ works, or ✗ with the reason | Test key, Edit, Delete |

- **Removed from the table:** the half-shown API key (no use to read) and "Last modified".

**Fixed behind the scenes:**
- A model unticked as "Available" when added used to be saved as on anyway.
- Negative or empty costs were accepted. A negative cost **gave** users credits.
- Delete removed the model's billing history. A model that has been used is now turned off instead.
- Testing a key never charges anyone.

---

## Plans

**Before:**
- A collapsible "Add New Subscription" form.
- A table with Name, Type, Pricing, Credits, Models, Status, and yellow Edit and red Delete buttons.
- 👍 meant "credits carry over".
- The delete confirmation was a browser pop-up.

**Now:**
- One card per plan:
  - name, and a Trial or Hidden tag;
  - price ("$20 / month, or $200 / year"), or "Free";
  - credits, how many days it lasts, its models, and whether credits carry over;
  - a ⋯ menu with Edit and Delete.
- **+ Add plan** and Edit open the same popup form:
  - Name, Description;
  - Type: Standard / Basic / Free trial, with one line saying what each type means;
  - monthly and yearly price, hidden for a free trial;
  - credits and days;
  - models, shown only for Basic plans, because only Basic plans are limited to chosen models;
  - "Show to users" and "Unused credits carry over" switches.
- Delete asks first. If any user has the plan, it is hidden instead of deleted, and they keep it.

**Fixed:**
- Clearing a price on edit used to keep the old price. Now it removes it.
- The "Renewal type" field was confusing, so it is gone; it is set by itself.

---

## Sales (now "Payments")

**Before:**
- A "Refreshed transactions" message popped up twice every time the page opened.
- A Refresh button.
- A long Payment ID column.

**Now:**
- 3 boxes: Total revenue, Paid orders, Given by admin.
- A search box (user or plan).
- A table: User, Plan, Amount, Credits, Type ("Paid" or "Given by admin"), Date. Newest first; you can sort by amount or date.

---

## Settings

**Before:** a large centered "Admin Settings" card with a heading line and a full-width button.

**Now:** a small "Change password" card that shows who is signed in and says other devices are logged out after a change. It works the same way as before.
