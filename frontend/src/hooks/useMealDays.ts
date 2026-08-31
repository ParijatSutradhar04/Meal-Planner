import { useCallback, useEffect, useState } from "react"
import { api } from "../lib/api"
import type { Meal, MealDay, Member } from "../lib/types"

/** Local calendar date (not UTC) matching the DB's plain `date` column —
 * day_date has no timezone, so this must use local getters, not
 * toISOString(), or dates would shift near midnight in non-UTC zones. */
export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

/** Loads persisted meal-day overlays (presence + meals) on demand for
 * arbitrary date ranges, and exposes mutators. The frontend still generates
 * the full visible day range client-side (today/Sunday/timezone logic
 * stays there); this hook only tracks which of those days have persisted
 * rows and what's in them. */
export function useMealDays() {
  const [members, setMembers] = useState<Member[]>([])
  const [days, setDays] = useState<Map<string, MealDay>>(new Map())

  useEffect(() => {
    api
      .get<Member[]>("/members")
      .then(setMembers)
      .catch(() => {
        /* non-fatal: P/S toggles just won't sync until members load */
      })
  }, [])

  const loadRange = useCallback(async (from: Date, to: Date) => {
    const params = new URLSearchParams({
      from: toISODate(from),
      to: toISODate(to),
    })
    const rows = await api.get<MealDay[]>(`/meal-days?${params}`)
    setDays((prev) => {
      const next = new Map(prev)
      for (const row of rows) next.set(row.day_date, row)
      return next
    })
  }, [])

  const getDay = useCallback((date: Date) => days.get(toISODate(date)), [days])

  async function setPresence(date: Date, memberId: string, present: boolean) {
    const key = toISODate(date)
    const updated = await api.patch<MealDay>(`/meal-days/${key}/presence`, {
      member_id: memberId,
      present,
    })
    setDays((prev) => new Map(prev).set(key, updated))
  }

  async function addMeal(
    date: Date,
    value: string,
    position: number,
  ): Promise<Meal> {
    const key = toISODate(date)
    const meal = await api.post<Meal>(`/meal-days/${key}/meals`, {
      value,
      position,
    })
    setDays((prev) => {
      const next = new Map(prev)
      const existing = next.get(key) ?? {
        day_date: key,
        presence: [],
        meals: [],
      }
      next.set(key, { ...existing, meals: [...existing.meals, meal] })
      return next
    })
    return meal
  }

  async function updateMealText(mealId: string, value: string) {
    await api.patch<Meal>(`/meals/${mealId}`, { value })
  }

  async function deleteMeal(date: Date, mealId: string) {
    const key = toISODate(date)
    await api.del(`/meals/${mealId}`)
    setDays((prev) => {
      const existing = prev.get(key)
      if (!existing) return prev
      const next = new Map(prev)
      next.set(key, {
        ...existing,
        meals: existing.meals.filter((m) => m.id !== mealId),
      })
      return next
    })
  }

  return {
    members,
    loadRange,
    getDay,
    setPresence,
    addMeal,
    updateMealText,
    deleteMeal,
  }
}
