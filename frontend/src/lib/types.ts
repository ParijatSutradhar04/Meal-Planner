// DTOs mirroring api/models.py. Decimal fields (balance, quantity_delta,
// counted_quantity) are serialized by FastAPI/pydantic as JSON *strings*
// (e.g. "2.000"), never numbers — verified against the running backend.
// Parse with Number(...) at the point of use; never assume they're numeric
// on the wire.

export interface Category {
  id: string
  name: string
  sort_order: number
}

export interface Product {
  id: string
  category_id: string
  name: string
  unit: string
  balance: string
  updated_at: string
}

export type TxnKind = "purchase" | "consume" | "adjustment"

export interface Transaction {
  id: string
  product_id: string
  kind: TxnKind | "reconcile"
  quantity_delta: string
  counted_quantity: string | null
  note: string | null
  created_at: string
}

export interface ReconcileResult {
  transaction: Transaction
  balance: string
}

export interface Member {
  id: string
  name: string
  sort_order: number
}

export interface Presence {
  member_id: string
  present: boolean
}

export interface Meal {
  id: string
  value: string
  position: number
}

export interface MealDay {
  day_date: string // "YYYY-MM-DD"
  presence: Presence[]
  meals: Meal[]
}
