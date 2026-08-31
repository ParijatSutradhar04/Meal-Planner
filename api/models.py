"""Pydantic DTOs for the API. Quantities use Decimal to match the
PostgreSQL `numeric(12,3)` columns exactly (float would introduce rounding
drift on repeated ledger inserts).
"""

from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, Field


# ── Categories ────────────────────────────────────────────────────────────


class CategoryIn(BaseModel):
    name: str
    sort_order: int = 0


class CategoryPatch(BaseModel):
    name: str | None = None
    sort_order: int | None = None


class CategoryOut(BaseModel):
    id: UUID
    name: str
    sort_order: int


# ── Products ──────────────────────────────────────────────────────────────


class ProductIn(BaseModel):
    category_id: UUID
    name: str
    unit: str


class ProductPatch(BaseModel):
    category_id: UUID | None = None
    name: str | None = None
    unit: str | None = None


class ProductOut(BaseModel):
    id: UUID
    category_id: UUID
    name: str
    unit: str
    balance: Decimal
    updated_at: datetime


# ── Transactions (append-only ledger) ────────────────────────────────────


class TxnKind(str, Enum):
    purchase = "purchase"
    consume = "consume"
    adjustment = "adjustment"
    # 'reconcile' is deliberately excluded here — it is only ever created
    # by the reconcile_product() DB function via the /reconcile endpoint,
    # never inserted directly by the client.


class TransactionIn(BaseModel):
    product_id: UUID
    kind: TxnKind
    quantity_delta: Decimal
    note: str | None = None


class TransactionOut(BaseModel):
    id: UUID
    product_id: UUID
    kind: str
    quantity_delta: Decimal
    counted_quantity: Decimal | None
    note: str | None
    created_at: datetime


class ReconcileIn(BaseModel):
    counted_quantity: Decimal
    note: str | None = None


class ReconcileOut(BaseModel):
    transaction: TransactionOut
    balance: Decimal


# ── Household members ─────────────────────────────────────────────────────


class MemberOut(BaseModel):
    id: UUID
    name: str
    sort_order: int


# ── Meal planner ──────────────────────────────────────────────────────────


class PresenceIn(BaseModel):
    member_id: UUID
    present: bool


class PresenceOut(BaseModel):
    member_id: UUID
    present: bool


class MealIn(BaseModel):
    value: str = ""
    position: int = 0


class MealPatch(BaseModel):
    value: str | None = None
    position: int | None = None


class MealOut(BaseModel):
    id: UUID
    value: str
    position: int


class MealDayOut(BaseModel):
    day_date: date
    presence: list[PresenceOut] = Field(default_factory=list)
    meals: list[MealOut] = Field(default_factory=list)


class MealDayUpsertIn(BaseModel):
    """Body for PUT /meal-days/{date} — lazily creates the day if absent."""

    presence: list[PresenceIn] = Field(default_factory=list)
