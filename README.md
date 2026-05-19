# FlowDesk

**Create a request portal for your business in minutes.**

---

## 1. What is FlowDesk?

FlowDesk is a lightweight SaaS web application that lets small business owners create named request workflows, share a unique public link for each one, collect structured customer requests, and manage every submission from a unified dashboard.

---

## 2. Who is it for?

- Freelancers and solopreneurs who receive client requests by email or DM and want a structured inbox.
- Small service businesses — designers, consultants, repair shops, agencies — that manage recurring customer enquiries.
- Anyone who wants the feel of a customer-facing ticketing portal without paying for enterprise software.

---

## 3. Why it exists

Most small businesses manage inbound requests through email threads or WhatsApp chats. Those channels have no status tracking, no categorisation, and no visibility into volume. FlowDesk gives owners a public form for every service type, a real status pipeline, and a single dashboard — in under two minutes of setup.

---

## 4. Create the Supabase project

1. Go to https://supabase.com and sign in or create a free account.
2. Click **New project**. Choose an organisation, give it a name (e.g. `flowdesk`), set a strong database password, and select a region close to your users.
3. Wait ~60 seconds for the project to provision.
4. Go to **Project Settings → API**.
5. Copy the **Project URL** and the **anon / public** key.

---

## 5. Exact SQL schema

Open **SQL Editor** in the Supabase dashboard and run the following in one block:

```sql
-- Enable UUID generation
create extension if not exists "pgcrypto";

-- profiles
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text,
  display_name text,
  created_at   timestamptz default now()
);

-- Auto-create a profile row whenever a new user signs up
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'display_name', new.email)
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- workflows
create table if not exists public.workflows (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  name          text not null,
  slug          text not null unique,
  description   text,
  categories    text[] default '{}',
  monthly_limit int  default 100,
  is_public     boolean default true,
  created_at    timestamptz default now()
);

-- requests
create table if not exists public.requests (
  id             uuid primary key default gen_random_uuid(),
  workflow_id    uuid not null references public.workflows(id) on delete cascade,
  customer_name  text not null,
  customer_email text not null,
  category       text not null,
  urgency        text not null check (urgency in ('Low', 'Medium', 'High')),
  message        text not null,
  status         text not null default 'New'
                   check (status in ('New', 'In Progress', 'Waiting', 'Resolved', 'Closed')),
  created_at     timestamptz default now()
);
```

---

## 6. Exact RLS policies

Run this block after the schema block above:

```sql
-- Enable RLS
alter table public.profiles  enable row level security;
alter table public.workflows enable row level security;
alter table public.requests  enable row level security;

-- profiles
create policy "profiles: owner select"
  on public.profiles for select
  using (auth.uid() = id);

create policy "profiles: owner update"
  on public.profiles for update
  using (auth.uid() = id);

-- workflows: owners
create policy "workflows: owner select"
  on public.workflows for select
  using (auth.uid() = owner_id);

create policy "workflows: owner insert"
  on public.workflows for insert
  with check (auth.uid() = owner_id);

create policy "workflows: owner update"
  on public.workflows for update
  using (auth.uid() = owner_id);

create policy "workflows: owner delete"
  on public.workflows for delete
  using (auth.uid() = owner_id);

-- workflows: anonymous public read (needed for request.html to load the form)
create policy "workflows: public select"
  on public.workflows for select
  using (is_public = true);

-- requests: owner full access
create policy "requests: owner select"
  on public.requests for select
  using (
    exists (
      select 1 from public.workflows w
      where w.id = workflow_id
        and w.owner_id = auth.uid()
    )
  );

create policy "requests: owner update"
  on public.requests for update
  using (
    exists (
      select 1 from public.workflows w
      where w.id = workflow_id
        and w.owner_id = auth.uid()
    )
  );

create policy "requests: owner delete"
  on public.requests for delete
  using (
    exists (
      select 1 from public.workflows w
      where w.id = workflow_id
        and w.owner_id = auth.uid()
    )
  );

-- requests: anonymous customers can INSERT only — no SELECT policy exists.
-- IMPORTANT: do not add a public SELECT policy on requests.
-- The tracking page reads requests through the SECURITY DEFINER RPC function
-- defined in section 6b, which is the only read path available to anon users.
--
-- Also important: submitRequest() in db.js must NOT chain .select() after
-- .insert(). Supabase translates .insert().select() into an INSERT + SELECT;
-- the INSERT passes this policy but the SELECT fails (no public select policy),
-- surfacing as "new row violates row-level security policy". The token is
-- generated client-side before the insert, so the DB never needs to echo it back.
create policy "requests: public insert"
  on public.requests for insert
  with check (
    exists (
      select 1 from public.workflows w
      where w.id = workflow_id
        and w.is_public = true
    )
  );
```

### monthly_limit — planning reference, not enforced

The `monthly_limit` column is stored and displayed in the dashboard as a planning reference. The application does not check the current request count against this limit before accepting a new submission. If you need enforcement, add a Postgres trigger or a check in a SECURITY DEFINER function before production use.

---

## 6b. SQL migration — request progress tracking (v2)

Run this in Supabase SQL Editor **after** running the original schema from section 5.

### Why a direct public SELECT policy is unsafe

A RLS `using` clause is a row filter, not an access gate. If you create:

```sql
-- DO NOT USE — insecure
create policy "requests: public select by token"
  on public.requests for select
  to anon
  using (tracking_token is not null);
```

…an anonymous client can run `SELECT * FROM requests` and receive every row that has a non-null token. The policy does not enforce that the caller must supply the correct token — it only filters out rows where the token is null. Any anonymous user with the Supabase anon key could dump your entire requests table.

### The correct approach: SECURITY DEFINER RPC function

The fix is to leave **no public SELECT policy on `requests`** and instead expose a single server-side function that accepts a token, looks up the matching row using elevated privileges, and returns only that row. Anonymous users can call the function but have no direct table access.

```sql
-- Step 1: Add columns
alter table public.requests
  add column if not exists tracking_token text unique,
  add column if not exists owner_reply    text,
  add column if not exists updated_at     timestamptz default now();

-- Step 2: Backfill tokens for any existing requests
update public.requests
set tracking_token = encode(gen_random_bytes(24), 'hex')
where tracking_token is null;

-- Step 3: (Recommended once backfill is confirmed)
-- alter table public.requests alter column tracking_token set not null;

-- Step 4: SECURITY DEFINER function — runs as the function owner, bypassing RLS.
-- It returns only the one row whose token matches p_token.
-- Anonymous users cannot enumerate other rows because they have no direct SELECT
-- access to the table; this function is the only read path available to them.
create or replace function public.get_request_by_tracking_token(p_token text)
returns setof public.requests
language sql
security definer
stable
as $$
  select * from public.requests
  where tracking_token = p_token
  limit 1;
$$;

-- Step 5: Grant execute to anonymous and authenticated callers
grant execute on function public.get_request_by_tracking_token(text)
  to anon, authenticated;
```

**No public SELECT policy is added to `requests`.** The owner-only policies from section 6 remain unchanged and continue to work for the dashboard.

---

## 7. Add your Supabase credentials to db.js

Open `db.js` and replace the two placeholder values at the top:

```js
const SUPABASE_URL     = 'https://YOUR_PROJECT_ID.supabase.co';
const SUPABASE_ANON_KEY = 'YOUR_ANON_KEY_HERE';
```

Use the values from Supabase > Project Settings > API.

The anon key is safe to expose in frontend code. RLS prevents any unauthorised data access at the database level.

---

## 8. Run locally with Live Server

Option A — VS Code Live Server extension:
1. Install the Live Server extension by Ritwick Dey.
2. Right-click `index.html` and choose Open with Live Server.
3. The app opens at http://127.0.0.1:5500.

Option B — Node http-server:
```bash
npx http-server . -p 5500 -o
```

No build step is needed. All JavaScript loads directly from CDN and local files.

---

## 9. Test the full owner/customer flow

See the 12-step checklist below (section 12).

---

## 10. Deploy to Vercel

```bash
# Install Vercel CLI (one-time)
npm install -g vercel

# From inside /flowdesk
vercel
# Follow prompts: static site, root directory ./, no overrides needed.
# Vercel gives you: https://flowdesk-abc123.vercel.app
```

After deploying:
1. Supabase Dashboard > Authentication > URL Configuration.
2. Add your Vercel URL to Redirect URLs.
3. Set Site URL to your Vercel URL.

---

## 11. Future monetisation idea

FlowDesk Pro at $9/month per business:
- Unlimited workflows (free tier: 3)
- Unlimited monthly requests (free tier: 100 per workflow)
- Custom domain for the request page
- Email notifications on new requests
- CSV export of all requests
- Remove "Powered by FlowDesk" branding

This mirrors Typeform and Tally: a forever-free tier drives acquisition; a low-price pro tier monetises serious users with no sales process.

---

## 12. Future browser extension idea

FlowDesk Inbox (Chrome extension):
- Toolbar badge showing count of unread/New requests.
- Click popup to see the latest 5 requests without opening the dashboard.
- One-click status update from the popup.
- Connects to the owner's account via the existing Supabase session cookie.

---

## 13. CV bullet (copy-paste ready)

FlowDesk — Full-stack SaaS MVP (Vanilla JS, Supabase Auth, Supabase Postgres)
Built a multi-workflow customer request portal with public shareable links, anonymous form submission, token-based request tracking, row-level-secure data isolation, and real-time status management. Designed end-to-end from Postgres schema and RLS policies through to a responsive owner dashboard. Deployed on Vercel.

---

## Owner flow

1. Owner visits auth.html and creates an account (email + password or Google).
2. After login, owner is redirected to dashboard.html.
3. Owner clicks "+ New Workflow" and fills in name, description, categories, and monthly limit.
4. FlowDesk generates a unique slug and creates the workflow row with owner_id set to the authenticated user.
5. The workflow card appears with a request count badge and three buttons: Copy link, View requests, Delete.
6. Owner copies the public link (e.g. https://yoursite.com/request.html?workflow=design-requests-a8f3k) and shares it wherever customers can reach it.
7. When customers submit, requests appear under View requests with full details.
8. Owner opens the detail panel, reads each request, and changes the status dropdown (New → In Progress → Waiting → Resolved → Closed).
9. Owner deletes resolved or spam requests as needed.
10. Owner can create additional workflows for each service type.

---

## Customer flow

1. Customer receives or finds the public request link.
2. Customer opens request.html?workflow=SLUG in any browser — no account needed.
3. The page loads the workflow name, description, and category list from Supabase.
4. Customer fills in name, email, category (from the dropdown), urgency, and message.
5. Customer clicks Submit Request.
6. The request is inserted into the requests table. The customer sees a confirmation card.
7. The owner sees the new request in the dashboard detail panel on next visit.

---

## Why web app first, extension later

The web app proves the product concept before adding the complexity of a Chrome extension (Manifest V3, service workers, message passing, Chrome Web Store review process). Once the web app has real users and real workflows, the extension becomes a convenience layer on top of a working system — not a bet on an unproven idea. The extension also depends on an existing Supabase auth session, which the web app establishes.

---

## 12-step manual test checklist

| # | Step | Expected result |
|---|------|-----------------|
| 1 | Open auth.html | Auth card visible; no redirect |
| 2 | Create an account with email + password | Success message shown; confirmation email sent |
| 3 | Confirm email via the Supabase link | Account activated |
| 4 | Sign in with those credentials | Redirected to dashboard.html |
| 5 | Click + New Workflow; fill in all fields; submit | Workflow card appears in the list |
| 6 | Click Copy link on the workflow card | Browser clipboard updated; button reads "Copied!" for 2 seconds |
| 7 | Paste the link into a private/incognito window | request.html loads with the correct workflow name and category dropdown |
| 8 | Complete the request form and submit | Green confirmation card is shown |
| 9 | Return to dashboard.html in the original tab | Workflow card shows +1 request count |
| 10 | Click View requests on the workflow card | Detail panel slides open with the submitted request |
| 11 | Change the status dropdown on a request | Status saved immediately; no page reload required |
| 12 | Delete a request; then delete the workflow | Row removed; then the workflow card is removed |

---

## GitHub + Vercel deployment steps

```bash
# 1. Initialise git
git init
git add .
git commit -m "Initial FlowDesk MVP"

# 2. Create a new repo on github.com (no README, no .gitignore)
git remote add origin https://github.com/YOUR_USERNAME/flowdesk.git
git push -u origin main

# 3. In the Vercel dashboard:
#    New Project > Import Git Repository > select flowdesk
#    Framework Preset: Other
#    Root Directory: ./
#    Deploy

# 4. Every future push to main auto-deploys.
```
