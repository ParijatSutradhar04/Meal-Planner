-- 0001_init.sql
-- Home Inventory / Meal Planner — core schema, ledger triggers, and
-- reconciliation function.
--
-- Design invariant: products.balance is NEVER written directly by the
-- application. It is derived exclusively from the sum of
-- inventory_transactions.quantity_delta via the trigger below. The ledger
-- itself is append-only (immutable) once written.

create extension if not exists pgcrypto; -- gen_random_uuid()

-- ── Household members ────────────────────────────────────────────────────
-- Generalizes the two hardcoded people ("Parijat", "Shalin") in the UI into
-- a small table so the app isn't hardcoded to exactly two names.

create table household_members (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  sort_order int  not null default 0,
  active     boolean not null default true
);

-- ── Inventory: categories & products ─────────────────────────────────────

create table categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  sort_order int  not null default 0,
  created_at timestamptz not null default now()
);

create table products (
  id          uuid primary key default gen_random_uuid(),
  category_id uuid not null references categories(id) on delete restrict,
  name        text not null,
  unit        text not null,                       -- 'kg', 'g', 'L', 'ml', 'pcs', ...
  balance     numeric(12, 3) not null default 0,    -- maintained ONLY by trg_apply_txn
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (category_id, name)
);

-- ── Inventory: append-only transaction ledger ────────────────────────────

create type txn_type as enum ('purchase', 'consume', 'adjustment', 'reconcile');

create table inventory_transactions (
  id               uuid primary key default gen_random_uuid(),
  product_id       uuid not null references products(id) on delete restrict,
  kind             txn_type not null,
  quantity_delta   numeric(12, 3) not null,         -- signed: +purchase, -consume, ±adjustment/reconcile
  counted_quantity numeric(12, 3),                  -- only set for 'reconcile' rows
  note             text,
  created_at       timestamptz not null default now()
  -- Deliberately no updated_at: rows are immutable, see triggers below.
);

create index idx_inventory_transactions_product_created
  on inventory_transactions (product_id, created_at desc);

-- ── Trigger: auto-adjust balance from the ledger ─────────────────────────
-- After any transaction row is inserted, roll its delta into the product's
-- running balance. This keeps products.balance == sum(quantity_delta) for
-- that product at all times.

create or replace function apply_txn_to_balance() returns trigger
language plpgsql as $$
begin
  update products
     set balance    = balance + new.quantity_delta,
         updated_at = now()
   where id = new.product_id;
  return new;
end;
$$;

create trigger trg_apply_txn
  after insert on inventory_transactions
  for each row execute function apply_txn_to_balance();

-- ── Function: reconcile a product against a physical count ──────────────
-- The caller supplies the counted quantity; this function (not the caller)
-- computes the delta under a row lock, so a concurrent purchase/consume
-- can't race the reconciliation. It always records a reconcile row, even
-- when delta = 0, so physical counts leave an audit trail.

create or replace function reconcile_product(
  p_product_id uuid,
  p_counted    numeric,
  p_note       text default null
) returns inventory_transactions
language plpgsql as $$
declare
  cur   numeric;
  delta numeric;
  row   inventory_transactions;
begin
  select balance into cur from products where id = p_product_id for update;
  if not found then
    raise exception 'product % not found', p_product_id;
  end if;

  delta := p_counted - cur;

  insert into inventory_transactions (product_id, kind, quantity_delta, counted_quantity, note)
  values (p_product_id, 'reconcile', delta, p_counted, p_note)
  returning * into row;

  return row; -- trg_apply_txn has now driven products.balance to p_counted
end;
$$;

-- ── Immutability: inventory_transactions is append-only ──────────────────
-- These BEFORE triggers protect the ledger even against the backend's own
-- privileged DB role (unlike RLS, triggers aren't bypassed by role
-- privilege). A genuine correction should be a new compensating
-- 'adjustment' row, never an edit to history.

create or replace function prevent_txn_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'inventory_transactions is append-only; % is not permitted', tg_op;
end;
$$;

create trigger trg_no_update_txn
  before update on inventory_transactions
  for each row execute function prevent_txn_mutation();

create trigger trg_no_delete_txn
  before delete on inventory_transactions
  for each row execute function prevent_txn_mutation();

-- Defense-in-depth: even if a future policy grants anon/authenticated
-- roles direct table access, they still can't mutate history. Guarded
-- because anon/authenticated only exist on Supabase (created by its auth
-- extension) — a plain Postgres instance (e.g. local testing) won't have
-- them, and REVOKE on a nonexistent role errors.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke update, delete on inventory_transactions from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke update, delete on inventory_transactions from authenticated';
  end if;
end;
$$;

-- ── Meal planner ──────────────────────────────────────────────────────────
-- Only persisted (non-default) days get a row here. The frontend keeps
-- generating the visible date range client-side and overlays these rows on
-- top; "today"/Sunday/timezone logic stays in the browser.

create table meal_days (
  id         uuid primary key default gen_random_uuid(),
  day_date   date not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table meal_day_presence (
  day_id    uuid not null references meal_days(id) on delete cascade,
  member_id uuid not null references household_members(id) on delete cascade,
  present   boolean not null default false,
  primary key (day_id, member_id)
);

create table meals (
  id         uuid primary key default gen_random_uuid(),
  day_id     uuid not null references meal_days(id) on delete cascade,
  value      text not null default '',
  position   int  not null default 0,
  created_at timestamptz not null default now()
);

create index idx_meals_day_position on meals (day_id, position);

-- ── RLS ────────────────────────────────────────────────────────────────────
-- No auth in this app (private-link deployment): the browser never talks to
-- Supabase directly, only the FastAPI backend does, using the privileged
-- postgres role (which bypasses RLS). We still enable RLS with NO
-- anon/authenticated policies as defense-in-depth — a leaked anon key
-- grants nothing.

alter table household_members     enable row level security;
alter table categories            enable row level security;
alter table products              enable row level security;
alter table inventory_transactions enable row level security;
alter table meal_days             enable row level security;
alter table meal_day_presence     enable row level security;
alter table meals                 enable row level security;
