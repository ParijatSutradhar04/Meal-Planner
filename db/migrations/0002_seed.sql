-- 0002_seed.sql
-- Seed household members, categories, and a few sample products — matching
-- the mock data that used to live in the frontend (design/src/App.tsx).
--
-- Sample products are seeded THROUGH the ledger (insert product, then a
-- 'purchase' transaction) rather than by writing products.balance directly,
-- so the seed itself demonstrates and preserves the balance invariant.

insert into household_members (name, sort_order) values
  ('Parijat', 0),
  ('Shalin', 1);

insert into categories (name, sort_order) values
  ('Rice & Grains', 0),
  ('Vegetables', 1),
  ('Dairy', 2);

-- Basmati rice — 2 kg
with p as (
  insert into products (category_id, name, unit)
  select id, 'Basmati rice', 'kg' from categories where name = 'Rice & Grains'
  returning id
)
insert into inventory_transactions (product_id, kind, quantity_delta, note)
select id, 'purchase', 2, 'seed' from p;

-- Milk — 2 L
with p as (
  insert into products (category_id, name, unit)
  select id, 'Milk', 'L' from categories where name = 'Dairy'
  returning id
)
insert into inventory_transactions (product_id, kind, quantity_delta, note)
select id, 'purchase', 2, 'seed' from p;

-- Paneer — 200 g
with p as (
  insert into products (category_id, name, unit)
  select id, 'Paneer', 'g' from categories where name = 'Dairy'
  returning id
)
insert into inventory_transactions (product_id, kind, quantity_delta, note)
select id, 'purchase', 200, 'seed' from p;
