# Home Inventory / Meal Planner

A two-screen app — meal planning and pantry inventory — backed by Postgres
(Supabase) and a FastAPI backend, both served from one Vercel project
alongside the Vite/React frontend.

## Architecture

```
Browser ──▶ Vercel project (one deployment, two Services)
              ├─ frontend service  (Vite static build, "/")
              └─ api service       (FastAPI, "/api/*")
                     │
                     ▼
              Supabase Postgres 16 (Supavisor transaction pooler, :6543)
```

- **No auth.** The browser never talks to Supabase directly — only the
  `api` service holds the `DATABASE_URL` credential. Security rests
  entirely on that credential staying server-side and the deployment URL
  staying private. **Anyone who can reach `/api/*` has full read/write
  access to every table.** This was a conscious tradeoff for a two-person
  household app, not an oversight — if that ever stops being acceptable
  (e.g. the URL leaks, or more people get access), add auth before doing
  anything else.
- **Ledger-backed inventory.** `products.balance` is never written
  directly by the app — it's derived from an append-only
  `inventory_transactions` ledger via a DB trigger. Corrections go through
  `reconcile_product()`, which is atomic (row-locked) and always leaves an
  audit row. `UPDATE`/`DELETE` on the ledger table raise inside the DB
  itself, even against the backend's own privileged role.
- **Meal planning is independent of inventory** — no deduction, no linkage.
  This may change later; it's a deliberate scope cut for now, not a
  limitation to work around.

## 1. Set up Supabase

1. Create a project at [supabase.com](https://supabase.com) (pick a region
   close to where the app will actually be used).
2. Open the SQL Editor and run, **in order**:
   - `db/migrations/0001_init.sql`
   - `db/migrations/0002_seed.sql`
   (Or, if you have the Supabase CLI linked to the project:
   `supabase db push` after placing these under a `supabase/migrations/`
   naming convention it recognizes — the SQL Editor is the zero-setup path
   and is what these files were written and Docker-tested against.)
3. Sanity-check in the SQL Editor:
   ```sql
   select name, balance from products order by name;
   -- Basmati rice: 2.000, Milk: 2.000, Paneer: 200.000
   ```
4. Go to **Project Settings → Database → Connection string** and copy the
   **Transaction pooler** string (port **6543**, host
   `aws-0-<region>.pooler.supabase.com`) — **not** the direct/session
   connection on port 5432. The backend's connection pooling
   (`statement_cache_size=0`, `max_size=1`) is specifically tuned for the
   transaction pooler; the direct connection will work for a while and
   then intermittently fail once more than a handful of serverless
   instances are warm at once.
5. Fill in the password placeholder in that string — this becomes
   `DATABASE_URL`.

## 2. Deploy to Vercel

1. Push this repo to GitHub (or GitLab/Bitbucket) and
   [import it](https://vercel.com/new) into Vercel. Root Directory stays
   the repo root — `vercel.json` defines two Services (`frontend`, `api`)
   itself; don't split this into two separate Vercel projects.
2. Under **Settings → Environment Variables**, add:
   - `DATABASE_URL` — the pooler connection string from step 1. Mark it
     **Sensitive**.
   - `ALLOWED_ORIGINS` — your production URL once you know it (Vercel
     assigns it on first deploy), e.g. `https://home-inventory.vercel.app`.
     Comma-separate multiple origins if needed. You can leave this as the
     default (`http://localhost:5173`) for the very first deploy and
     tighten it after you see the real URL — CORS only affects browser
     enforcement, not an actual security boundary here, so this isn't
     urgent to get exactly right on day one.
3. Deploy. Vercel builds the `frontend` service (Vite) and the `api`
   service (FastAPI, Python 3.12 — pinned via `api/.python-version` to
   match the tested `requirements.txt` versions) as part of the same
   deployment.
4. Verify:
   - `GET https://<your-app>.vercel.app/api/health` → `{"status":"ok"}`
   - Load the root URL → the SPA loads and the Inventory tab shows the
     three seeded products with their seeded balances.

If `/api/health` 404s or 500s, check the Vercel deployment's function logs
for the `api` service first — the most likely causes are a wrong
`DATABASE_URL` (wrong port, or the password placeholder never got filled
in) or the pooler being unreachable from Vercel's network (rare; retry the
deploy if so).

## 3. Local development

**Backend:**
```bash
cd api
python3 -m venv .venv && source .venv/bin/activate   # first time only
pip install -r requirements.txt
cp .env.example .env   # then fill in DATABASE_URL (see note below)
uvicorn index:app --reload --port 8000
```
Note the invocation is `uvicorn index:app`, not `uvicorn api.index:app` —
`api/*.py` uses plain unqualified imports (`from settings import
settings`, etc.) because that's how Vercel actually executes this file in
production (as a standalone script with `api/` on `sys.path`, not as a
package member), and local dev intentionally mirrors that rather than
diverging from it.

For local development you can either point `DATABASE_URL` at the same
Supabase pooler connection string used in production, or run a disposable
local Postgres 16 in Docker and apply the two migration files to it
yourself — both work identically against this backend.

**Frontend:**
```bash
cd frontend
pnpm install
cp .env.local.example .env.local   # VITE_API_BASE=http://localhost:8000/api
pnpm dev
```

**Full routing smoke test** (optional, from the repo root, needs the
Vercel CLI): `vercel dev -L` runs both Services together locally exactly
as they'll run in production, including the `/api/*` → `api` service
rewrite — closer to prod than running the two dev servers separately, but
slower to start.

## 4. What to verify after your first real deploy

This was built and tested against a disposable local Postgres 16
container and FastAPI's `TestClient`, but **not against live Supabase or
Vercel infrastructure** — no real credentials existed while writing it.
After you deploy for real, check:

- [ ] `/api/health` responds `200`.
- [ ] Adding an inventory item (name + quantity + unit) persists across a
      page reload.
- [ ] "set count" on an item updates its balance and the change survives a
      reload.
- [ ] Toggling P/S on a meal-planner day and adding a dish both survive a
      reload.
- [ ] Scrolling the meal planner to load older/future days re-hydrates any
      previously-saved days correctly instead of showing blank defaults.
- [ ] Deleting a category that still has items, or a product that already
      has ledger history, is refused (409) rather than silently
      succeeding or crashing the page.
