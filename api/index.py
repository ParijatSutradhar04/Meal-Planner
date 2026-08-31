"""FastAPI ASGI app — the single entry point for all /api/* routes.

Deployment note: this app is one of two Vercel "services" defined in the
root vercel.json (services.api, entrypoint "index:app") alongside the
static frontend service. The top-level rewrite `/api/(.*) -> {service: api}`
sends the request here with its ORIGINAL path intact (Vercel's services
routing explicitly preserves the full path, e.g. a request to `/api/health`
is received here as `/api/health`, not `/health`) — which is why every
route below is declared with the `/api` prefix. Vercel's Python runtime
auto-detects the module-level `app` ASGI object and invokes it directly; no
Mangum needed for FastAPI.

Security posture: this backend holds the only credential that can reach
Postgres (DATABASE_URL, via the Supabase transaction pooler). The browser
never talks to Supabase directly and there is no per-user auth — the
deployment's security rests entirely on this credential staying
server-side and the URL being private. See db/migrations/0001_init.sql for
the RLS-as-defense-in-depth posture on the DB side.
"""

from datetime import date
from decimal import Decimal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from db import get_conn
from models import (
    CategoryIn,
    CategoryOut,
    CategoryPatch,
    MealDayOut,
    MealDayUpsertIn,
    MealIn,
    MealOut,
    MealPatch,
    MemberOut,
    PresenceIn,
    PresenceOut,
    ProductIn,
    ProductOut,
    ProductPatch,
    ReconcileIn,
    ReconcileOut,
    TransactionIn,
    TransactionOut,
)
from settings import settings

app = FastAPI(title="Home Inventory API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_methods=["*"],
    allow_headers=["*"],
)

router = APIRouter(prefix="/api")


@router.get("/health")
async def health():
    return {"status": "ok"}


# ── Categories ────────────────────────────────────────────────────────────


@router.get("/categories", response_model=list[CategoryOut])
async def list_categories(conn: asyncpg.Connection = Depends(get_conn)):
    rows = await conn.fetch(
        "select id, name, sort_order from categories order by sort_order, name"
    )
    return [dict(r) for r in rows]


@router.post("/categories", response_model=CategoryOut, status_code=201)
async def create_category(body: CategoryIn, conn: asyncpg.Connection = Depends(get_conn)):
    row = await conn.fetchrow(
        "insert into categories (name, sort_order) values ($1, $2) "
        "returning id, name, sort_order",
        body.name,
        body.sort_order,
    )
    return dict(row)


@router.patch("/categories/{category_id}", response_model=CategoryOut)
async def update_category(
    category_id: UUID, body: CategoryPatch, conn: asyncpg.Connection = Depends(get_conn)
):
    fields = body.model_dump(exclude_unset=True)
    if not fields:
        row = await conn.fetchrow(
            "select id, name, sort_order from categories where id = $1", category_id
        )
    else:
        sets = ", ".join(f"{k} = ${i + 2}" for i, k in enumerate(fields))
        row = await conn.fetchrow(
            f"update categories set {sets} where id = $1 "
            "returning id, name, sort_order",
            category_id,
            *fields.values(),
        )
    if row is None:
        raise HTTPException(404, "category not found")
    return dict(row)


@router.delete("/categories/{category_id}", status_code=204)
async def delete_category(category_id: UUID, conn: asyncpg.Connection = Depends(get_conn)):
    try:
        result = await conn.execute("delete from categories where id = $1", category_id)
    except asyncpg.ForeignKeyViolationError:
        raise HTTPException(409, "category still has products; delete or move them first")
    if result == "DELETE 0":
        raise HTTPException(404, "category not found")


# ── Products ──────────────────────────────────────────────────────────────


@router.get("/products", response_model=list[ProductOut])
async def list_products(
    category_id: UUID | None = None, conn: asyncpg.Connection = Depends(get_conn)
):
    if category_id is not None:
        rows = await conn.fetch(
            "select id, category_id, name, unit, balance, updated_at from products "
            "where category_id = $1 order by name",
            category_id,
        )
    else:
        rows = await conn.fetch(
            "select id, category_id, name, unit, balance, updated_at from products "
            "order by name"
        )
    return [dict(r) for r in rows]


@router.post("/products", response_model=ProductOut, status_code=201)
async def create_product(body: ProductIn, conn: asyncpg.Connection = Depends(get_conn)):
    row = await conn.fetchrow(
        "insert into products (category_id, name, unit) values ($1, $2, $3) "
        "returning id, category_id, name, unit, balance, updated_at",
        body.category_id,
        body.name,
        body.unit,
    )
    return dict(row)


@router.patch("/products/{product_id}", response_model=ProductOut)
async def update_product(
    product_id: UUID, body: ProductPatch, conn: asyncpg.Connection = Depends(get_conn)
):
    fields = body.model_dump(exclude_unset=True)
    if fields:
        sets = ", ".join(f"{k} = ${i + 2}" for i, k in enumerate(fields))
        row = await conn.fetchrow(
            f"update products set {sets}, updated_at = now() where id = $1 "
            "returning id, category_id, name, unit, balance, updated_at",
            product_id,
            *fields.values(),
        )
    else:
        row = await conn.fetchrow(
            "select id, category_id, name, unit, balance, updated_at from products "
            "where id = $1",
            product_id,
        )
    if row is None:
        raise HTTPException(404, "product not found")
    return dict(row)


@router.delete("/products/{product_id}", status_code=204)
async def delete_product(product_id: UUID, conn: asyncpg.Connection = Depends(get_conn)):
    try:
        result = await conn.execute("delete from products where id = $1", product_id)
    except asyncpg.ForeignKeyViolationError:
        raise HTTPException(
            409, "product has ledger history; it cannot be deleted (append-only design)"
        )
    if result == "DELETE 0":
        raise HTTPException(404, "product not found")


# ── Transactions (append-only ledger: create + list only) ───────────────


@router.get("/products/{product_id}/transactions", response_model=list[TransactionOut])
async def list_transactions(product_id: UUID, conn: asyncpg.Connection = Depends(get_conn)):
    rows = await conn.fetch(
        "select id, product_id, kind, quantity_delta, counted_quantity, note, created_at "
        "from inventory_transactions where product_id = $1 order by created_at desc",
        product_id,
    )
    return [dict(r) for r in rows]


@router.post("/transactions", response_model=TransactionOut, status_code=201)
async def create_transaction(body: TransactionIn, conn: asyncpg.Connection = Depends(get_conn)):
    row = await conn.fetchrow(
        "insert into inventory_transactions (product_id, kind, quantity_delta, note) "
        "values ($1, $2, $3, $4) "
        "returning id, product_id, kind, quantity_delta, counted_quantity, note, created_at",
        body.product_id,
        body.kind.value,
        body.quantity_delta,
        body.note,
    )
    return dict(row)


# ── Reconciliation ────────────────────────────────────────────────────────


@router.post("/products/{product_id}/reconcile", response_model=ReconcileOut)
async def reconcile(
    product_id: UUID, body: ReconcileIn, conn: asyncpg.Connection = Depends(get_conn)
):
    txn_row = await conn.fetchrow(
        "select * from reconcile_product($1, $2, $3)",
        product_id,
        body.counted_quantity,
        body.note,
    )
    if txn_row is None:
        raise HTTPException(404, "product not found")
    balance = await conn.fetchval("select balance from products where id = $1", product_id)
    return {
        "transaction": dict(txn_row),
        "balance": balance,
    }


# ── Household members ─────────────────────────────────────────────────────


@router.get("/members", response_model=list[MemberOut])
async def list_members(conn: asyncpg.Connection = Depends(get_conn)):
    rows = await conn.fetch(
        "select id, name, sort_order from household_members where active order by sort_order"
    )
    return [dict(r) for r in rows]


# ── Meal planner ──────────────────────────────────────────────────────────


async def _load_meal_day(conn: asyncpg.Connection, day_date: date) -> MealDayOut | None:
    day = await conn.fetchrow("select id, day_date from meal_days where day_date = $1", day_date)
    if day is None:
        return None
    presence_rows = await conn.fetch(
        "select member_id, present from meal_day_presence where day_id = $1", day["id"]
    )
    meal_rows = await conn.fetch(
        "select id, value, position from meals where day_id = $1 order by position", day["id"]
    )
    return MealDayOut(
        day_date=day["day_date"],
        presence=[PresenceOut(**dict(r)) for r in presence_rows],
        meals=[MealOut(**dict(r)) for r in meal_rows],
    )


async def _get_or_create_day(conn: asyncpg.Connection, day_date: date) -> UUID:
    row = await conn.fetchrow(
        "insert into meal_days (day_date) values ($1) "
        "on conflict (day_date) do update set updated_at = now() "
        "returning id",
        day_date,
    )
    return row["id"]


@router.get("/meal-days", response_model=list[MealDayOut])
async def list_meal_days(
    date_from: date = Query(..., alias="from"),
    date_to: date = Query(..., alias="to"),
    conn: asyncpg.Connection = Depends(get_conn),
):
    """Returns only persisted (non-default) days in [date_from, date_to].
    The frontend generates the full visible range client-side and overlays
    these onto it."""
    days = await conn.fetch(
        "select id, day_date from meal_days where day_date between $1 and $2 order by day_date",
        date_from,
        date_to,
    )
    out = []
    for day in days:
        presence_rows = await conn.fetch(
            "select member_id, present from meal_day_presence where day_id = $1", day["id"]
        )
        meal_rows = await conn.fetch(
            "select id, value, position from meals where day_id = $1 order by position",
            day["id"],
        )
        out.append(
            MealDayOut(
                day_date=day["day_date"],
                presence=[PresenceOut(**dict(r)) for r in presence_rows],
                meals=[MealOut(**dict(r)) for r in meal_rows],
            )
        )
    return out


@router.put("/meal-days/{day_date}", response_model=MealDayOut)
async def upsert_meal_day(
    day_date: date, body: MealDayUpsertIn, conn: asyncpg.Connection = Depends(get_conn)
):
    day_id = await _get_or_create_day(conn, day_date)
    for p in body.presence:
        await conn.execute(
            "insert into meal_day_presence (day_id, member_id, present) values ($1, $2, $3) "
            "on conflict (day_id, member_id) do update set present = excluded.present",
            day_id,
            p.member_id,
            p.present,
        )
    return await _load_meal_day(conn, day_date)


@router.patch("/meal-days/{day_date}/presence", response_model=MealDayOut)
async def set_presence(
    day_date: date, body: PresenceIn, conn: asyncpg.Connection = Depends(get_conn)
):
    day_id = await _get_or_create_day(conn, day_date)
    await conn.execute(
        "insert into meal_day_presence (day_id, member_id, present) values ($1, $2, $3) "
        "on conflict (day_id, member_id) do update set present = excluded.present",
        day_id,
        body.member_id,
        body.present,
    )
    return await _load_meal_day(conn, day_date)


@router.post("/meal-days/{day_date}/meals", response_model=MealOut, status_code=201)
async def add_meal(day_date: date, body: MealIn, conn: asyncpg.Connection = Depends(get_conn)):
    day_id = await _get_or_create_day(conn, day_date)
    row = await conn.fetchrow(
        "insert into meals (day_id, value, position) values ($1, $2, $3) "
        "returning id, value, position",
        day_id,
        body.value,
        body.position,
    )
    return dict(row)


@router.patch("/meals/{meal_id}", response_model=MealOut)
async def update_meal(meal_id: UUID, body: MealPatch, conn: asyncpg.Connection = Depends(get_conn)):
    fields = body.model_dump(exclude_unset=True)
    if fields:
        sets = ", ".join(f"{k} = ${i + 2}" for i, k in enumerate(fields))
        row = await conn.fetchrow(
            f"update meals set {sets} where id = $1 returning id, value, position",
            meal_id,
            *fields.values(),
        )
    else:
        row = await conn.fetchrow(
            "select id, value, position from meals where id = $1", meal_id
        )
    if row is None:
        raise HTTPException(404, "meal not found")
    return dict(row)


@router.delete("/meals/{meal_id}", status_code=204)
async def delete_meal(meal_id: UUID, conn: asyncpg.Connection = Depends(get_conn)):
    result = await conn.execute("delete from meals where id = $1", meal_id)
    if result == "DELETE 0":
        raise HTTPException(404, "meal not found")


app.include_router(router)
