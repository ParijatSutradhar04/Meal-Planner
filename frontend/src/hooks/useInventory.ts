import { useCallback, useEffect, useState } from "react"
import { api, ApiError } from "../lib/api"
import type { Category, Product } from "../lib/types"

export interface InventoryItemVM {
  id: string // category id
  value: string // category name
  subItems: Product[] // persisted products in this category
}

export type MutationResult = { ok: true } | { ok: false; message: string }

/** Loads categories + products and exposes CRUD wired to the ledger-backed
 * API. `products.balance` is never written directly here — it only ever
 * changes via `addProduct`'s initial purchase or `reconcileProduct`, both of
 * which go through the backend's ledger endpoints. */
export function useInventory() {
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const [cats, prods] = await Promise.all([
        api.get<Category[]>("/categories"),
        api.get<Product[]>("/products"),
      ])
      setCategories(cats)
      setProducts(prods)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load inventory")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  const items: InventoryItemVM[] = categories.map((c) => ({
    id: c.id,
    value: c.name,
    subItems: products.filter((p) => p.category_id === c.id),
  }))

  async function addCategory() {
    const cat = await api.post<Category>("/categories", {
      name: "",
      sort_order: categories.length,
    })
    setCategories((prev) => [...prev, cat])
    return cat
  }

  async function renameCategory(categoryId: string, name: string) {
    setCategories((prev) =>
      prev.map((c) => (c.id === categoryId ? { ...c, name } : c)),
    )
    await api.patch(`/categories/${categoryId}`, { name })
  }

  async function deleteCategory(categoryId: string): Promise<MutationResult> {
    try {
      await api.del(`/categories/${categoryId}`)
      setCategories((prev) => prev.filter((c) => c.id !== categoryId))
      return { ok: true }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        return {
          ok: false,
          message: "Category still has items — remove them first.",
        }
      }
      throw e
    }
  }

  /** Creates a product and, if initialQuantity is nonzero, seeds it through
   * the ledger with a 'purchase' transaction. The balance shown afterward
   * (initialQuantity) is safe to predict client-side without a refetch: the
   * product was just created with balance 0, so a purchase of
   * initialQuantity against it deterministically lands on initialQuantity. */
  async function addProduct(
    categoryId: string,
    name: string,
    unit: string,
    initialQuantity: number,
  ) {
    const product = await api.post<Product>("/products", {
      category_id: categoryId,
      name,
      unit,
    })
    let balance = product.balance
    if (initialQuantity) {
      await api.post("/transactions", {
        product_id: product.id,
        kind: "purchase",
        quantity_delta: initialQuantity,
        note: "initial stock",
      })
      balance = String(initialQuantity)
    }
    const withBalance: Product = { ...product, balance }
    setProducts((prev) => [...prev, withBalance])
    return withBalance
  }

  async function renameProduct(productId: string, name: string) {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, name } : p)),
    )
    await api.patch(`/products/${productId}`, { name })
  }

  async function setProductUnit(productId: string, unit: string) {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, unit } : p)),
    )
    await api.patch(`/products/${productId}`, { unit })
  }

  /** The only sanctioned way to change a persisted product's balance:
   * records a 'reconcile' ledger row for the counted quantity and applies
   * the server-computed resulting balance. */
  async function reconcileProduct(productId: string, counted: number) {
    const result = await api.post<{ balance: string }>(
      `/products/${productId}/reconcile`,
      {
        counted_quantity: counted,
      },
    )
    setProducts((prev) =>
      prev.map((p) =>
        p.id === productId ? { ...p, balance: result.balance } : p,
      ),
    )
    return result.balance
  }

  async function deleteProduct(productId: string): Promise<MutationResult> {
    try {
      await api.del(`/products/${productId}`)
      setProducts((prev) => prev.filter((p) => p.id !== productId))
      return { ok: true }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        return {
          ok: false,
          message: "This item has stock history and can't be deleted.",
        }
      }
      throw e
    }
  }

  return {
    items,
    loading,
    error,
    addCategory,
    renameCategory,
    deleteCategory,
    addProduct,
    renameProduct,
    setProductUnit,
    reconcileProduct,
    deleteProduct,
  }
}
