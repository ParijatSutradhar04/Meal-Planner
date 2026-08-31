import { useEffect, useRef, useState } from "react"
import { useInventory } from "./hooks/useInventory"
import { useMealDays, toISODate } from "./hooks/useMealDays"
import type { MealDay } from "./lib/types"

// ─── Types ───────────────────────────────────────────────────────────────────

interface MealItem {
  id: string
  value: string
  // Set once this meal has been persisted (via useMealDays().addMeal). Draft
  // rows created by "+ Add Item" start without one and stay client-only
  // until the user types something — see syncMealText in MealPlanner.
  serverId?: string
}

interface DayData {
  date: Date
  parijatOn: boolean
  shalinOn: boolean
  meals: MealItem[]
  expanded: boolean
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const uid = () => Math.random().toString(36).slice(2)

function isSunday(d: Date) {
  return d.getDay() === 0
}

function isToday(d: Date) {
  const t = new Date()
  return (
    d.getFullYear() === t.getFullYear() &&
    d.getMonth() === t.getMonth() &&
    d.getDate() === t.getDate()
  )
}

function formatDate(d: Date) {
  return d.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

function formatShortDate(d: Date) {
  return d.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  })
}

function makeDay(date: Date): DayData {
  const sun = isSunday(date)
  return {
    date,
    parijatOn: sun,
    shalinOn: sun,
    meals: [{ id: uid(), value: "" }],
    expanded: isToday(date),
  }
}

function buildRange(center: Date, before: number, after: number): DayData[] {
  const days: DayData[] = []
  for (let i = -before; i <= after; i++) {
    const d = new Date(center)
    d.setDate(center.getDate() + i)
    days.push(makeDay(d))
  }
  return days
}

/** Merges a persisted MealDay (if one exists for this date) onto a
 * client-generated default day. Presence falls back to the default
 * (Sunday auto-on) when a member has no persisted entry yet; meals are
 * replaced wholesale when the persisted day has any, since a persisted
 * empty list still means "no meals planned", not "still loading". */
function applyOverlay(
  day: DayData,
  overlay: MealDay | undefined,
  parijatId: string | undefined,
  shalinId: string | undefined,
): DayData {
  if (!overlay) return day
  const parijatOn = parijatId
    ? (overlay.presence.find((p) => p.member_id === parijatId)?.present ??
      day.parijatOn)
    : day.parijatOn
  const shalinOn = shalinId
    ? (overlay.presence.find((p) => p.member_id === shalinId)?.present ??
      day.shalinOn)
    : day.shalinOn
  const meals: MealItem[] = overlay.meals.length
    ? overlay.meals
        .slice()
        .sort((a, b) => a.position - b.position)
        .map((m) => ({ id: m.id, value: m.value, serverId: m.id }))
    : day.meals
  return { ...day, parijatOn, shalinOn, meals }
}

// ─── Day Card ─────────────────────────────────────────────────────────────────

function DayCard({
  day,
  onChange,
  onAddMeal,
  onMealChange,
  onDeleteMeal,
}: {
  day: DayData
  onChange: (d: DayData) => void
  onAddMeal: () => void
  onMealChange: (mealId: string, value: string) => void
  onDeleteMeal: (mealId: string) => void
}) {
  const today = isToday(day.date)

  function headerBg() {
    const both = day.parijatOn && day.shalinOn
    const left = day.parijatOn && !day.shalinOn
    const right = !day.parijatOn && day.shalinOn
    if (both) return "bg-orange-200/60"
    if (left)
      return "bg-gradient-to-r from-orange-200/70 via-orange-200/70 to-transparent"
    if (right) return "bg-gradient-to-r from-transparent to-orange-200/70"
    return "bg-[var(--secondary)]"
  }

  function cardBorder() {
    if (today) return "ring-2 ring-[var(--primary)]"
    return "border border-[var(--border)]"
  }

  const filledMeals = day.meals.filter((m) => m.value.trim())

  return (
    <div
      className={`rounded-lg overflow-hidden shadow-sm ${cardBorder()} bg-[var(--card)] transition-all`}
    >
      {/* Header */}
      <div
        className={`${headerBg()} px-4 py-3 flex items-center justify-between cursor-pointer select-none transition-all duration-300`}
        onClick={() => onChange({ ...day, expanded: !day.expanded })}
      >
        <div className="flex items-center gap-3">
          {today && (
            <span className="text-[10px] font-semibold uppercase tracking-widest text-[var(--primary)] bg-orange-100 px-2 py-0.5 rounded-full">
              Today
            </span>
          )}
          <span className="font-['Lora'] font-medium text-[var(--card-foreground)] text-sm">
            {formatDate(day.date)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {/* Toggle pills */}
          <button
            onClick={(e) => {
              e.stopPropagation()
              onChange({ ...day, parijatOn: !day.parijatOn })
            }}
            className={`text-[10px] px-2.5 py-1 rounded-full font-medium transition-all border ${
              day.parijatOn
                ? "bg-orange-400 text-white border-orange-400"
                : "bg-transparent text-[var(--muted-foreground)] border-[var(--border)]"
            }`}
          >
            P
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              onChange({ ...day, shalinOn: !day.shalinOn })
            }}
            className={`text-[10px] px-2.5 py-1 rounded-full font-medium transition-all border ${
              day.shalinOn
                ? "bg-orange-400 text-white border-orange-400"
                : "bg-transparent text-[var(--muted-foreground)] border-[var(--border)]"
            }`}
          >
            S
          </button>
          <span
            className={`text-[var(--muted-foreground)] text-xs transition-transform duration-200 ${
              day.expanded ? "rotate-180" : ""
            }`}
          >
            ▾
          </span>
        </div>
      </div>

      {/* Toggle labels row (visible always) */}
      {(day.parijatOn || day.shalinOn) && (
        <div className="px-4 py-1.5 flex gap-3 border-b border-[var(--border)] bg-orange-50/50">
          {day.parijatOn && (
            <span className="text-[11px] text-orange-700 font-medium">
              🏡 Parijat's WFH/Holiday
            </span>
          )}
          {day.shalinOn && (
            <span className="text-[11px] text-orange-700 font-medium">
              🏖️ Shalin's Holiday
            </span>
          )}
        </div>
      )}

      {/* Expanded: meal inputs */}
      {day.expanded ? (
        <div className="px-4 py-3 space-y-2">
          {day.meals.map((meal) => (
            <div key={meal.id} className="flex items-center gap-2 group">
              <span className="text-[var(--muted-foreground)] text-sm">·</span>
              <input
                type="text"
                value={meal.value}
                onChange={(e) => onMealChange(meal.id, e.target.value)}
                placeholder="Add a dish…"
                className="flex-1 bg-transparent text-sm text-[var(--card-foreground)] placeholder-[var(--muted-foreground)] outline-none border-b border-transparent focus:border-[var(--border)] transition-colors py-0.5"
              />
              <button
                onClick={() => onDeleteMeal(meal.id)}
                className="opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-red-500 transition-all text-xs w-5 h-5 flex items-center justify-center rounded"
              >
                ✕
              </button>
            </div>
          ))}

          {/* Add row */}
          <button
            onClick={onAddMeal}
            className="mt-1 w-full border border-dashed border-[var(--border)] rounded-md py-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:border-[var(--primary)] transition-colors flex items-center justify-center gap-1"
          >
            <span>+</span> Add Item
          </button>
        </div>
      ) : (
        /* Collapsed: chips */
        <div className="px-4 py-2.5 flex flex-wrap gap-1.5 min-h-[36px]">
          {filledMeals.length > 0 ? (
            filledMeals.map((m) => (
              <span
                key={m.id}
                className="text-xs bg-[var(--muted)] text-[var(--secondary-foreground)] px-2.5 py-0.5 rounded-full"
              >
                {m.value}
              </span>
            ))
          ) : (
            <span className="text-xs text-[var(--muted-foreground)] italic">
              No meals planned
            </span>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Screen 1: Meal Planner ───────────────────────────────────────────────────

function MealPlanner() {
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const {
    members,
    loadRange,
    getDay,
    setPresence,
    addMeal,
    updateMealText,
    deleteMeal,
  } = useMealDays()
  const parijatId = members.find((m) => m.name === "Parijat")?.id
  const shalinId = members.find((m) => m.name === "Shalin")?.id

  const [days, setDays] = useState<DayData[]>(() => buildRange(today, 14, 30))
  const [hydrated, setHydrated] = useState(false)
  const todayRef = useRef<HTMLDivElement>(null)
  const daysRef = useRef<DayData[]>(days)
  daysRef.current = days
  const debounceTimers = useRef<Map<string, number>>(new Map())
  const scrollLoadingRef = useRef(false)

  useEffect(() => {
    todayRef.current?.scrollIntoView({ block: "start", behavior: "instant" })
  }, [])

  // Initial hydration: fetch persisted rows for the initial visible range,
  // then overlay them onto the client-generated defaults.
  useEffect(() => {
    const first = daysRef.current[0].date
    const last = daysRef.current[daysRef.current.length - 1].date
    loadRange(first, last).then(() => setHydrated(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!hydrated) return
    setDays((prev) =>
      prev.map((d) => applyOverlay(d, getDay(d.date), parijatId, shalinId)),
    )
    // Re-applies whenever hydration completes or member ids resolve.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, parijatId, shalinId])

  function updateDay(index: number, updated: DayData) {
    const prev = daysRef.current[index]
    setDays((cur) => cur.map((d, i) => (i === index ? updated : d)))
    if (prev.parijatOn !== updated.parijatOn && parijatId) {
      setPresence(updated.date, parijatId, updated.parijatOn).catch(() => {})
    }
    if (prev.shalinOn !== updated.shalinOn && shalinId) {
      setPresence(updated.date, shalinId, updated.shalinOn).catch(() => {})
    }
  }

  function mutateMeals(
    index: number,
    mutate: (meals: MealItem[]) => MealItem[],
  ) {
    setDays((cur) =>
      cur.map((d, i) => (i === index ? { ...d, meals: mutate(d.meals) } : d)),
    )
  }

  function handleAddMeal(index: number) {
    // Client-only draft row; nothing is persisted until the user types
    // something (see syncMealText), so idle "+ Add Item" clicks don't
    // litter the ledger^Wmeals table with blank rows.
    mutateMeals(index, (meals) => [...meals, { id: uid(), value: "" }])
  }

  function handleMealChange(index: number, mealId: string, value: string) {
    mutateMeals(index, (meals) =>
      meals.map((m) => (m.id === mealId ? { ...m, value } : m)),
    )

    const key = `${index}:${mealId}`
    const timers = debounceTimers.current
    const existing = timers.get(key)
    if (existing) window.clearTimeout(existing)
    const handle = window.setTimeout(() => {
      timers.delete(key)
      syncMealText(index, mealId, value)
    }, 500)
    timers.set(key, handle)
  }

  async function syncMealText(index: number, mealId: string, value: string) {
    const day = daysRef.current[index]
    if (!day) return
    const meal = day.meals.find((m) => m.id === mealId)
    if (!meal) return
    if (meal.serverId) {
      await updateMealText(meal.serverId, value).catch(() => {})
      return
    }
    if (value.trim() === "") return // still just a blank draft
    const position = day.meals.findIndex((m) => m.id === mealId)
    const created = await addMeal(day.date, value, position).catch(() => null)
    if (created) {
      mutateMeals(index, (meals) =>
        meals.map((m) =>
          m.id === mealId ? { ...m, serverId: created.id } : m,
        ),
      )
    }
  }

  function handleDeleteMeal(index: number, mealId: string) {
    const day = daysRef.current[index]
    const meal = day?.meals.find((m) => m.id === mealId)
    mutateMeals(index, (meals) => {
      const rest = meals.filter((m) => m.id !== mealId)
      return rest.length ? rest : [{ id: uid(), value: "" }]
    })
    if (meal?.serverId) {
      deleteMeal(day.date, meal.serverId).catch(() => {})
    }
  }

  // Load more past/future days on scroll, hydrating each new chunk from
  // persisted data before it's spliced into view.
  async function handleScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget
    if (scrollLoadingRef.current) return

    if (el.scrollTop < 100) {
      scrollLoadingRef.current = true
      const earliest = daysRef.current[0].date
      const rangeStart = new Date(earliest)
      rangeStart.setDate(earliest.getDate() - 14)
      const rangeEnd = new Date(earliest)
      rangeEnd.setDate(earliest.getDate() - 1)
      await loadRange(rangeStart, rangeEnd)
      const newDays: DayData[] = []
      for (let i = 14; i >= 1; i--) {
        const d = new Date(earliest)
        d.setDate(earliest.getDate() - i)
        newDays.push(applyOverlay(makeDay(d), getDay(d), parijatId, shalinId))
      }
      setDays((prev) => [...newDays, ...prev])
      setTimeout(() => {
        el.scrollTop = el.scrollTop + 14 * 72
        scrollLoadingRef.current = false
      }, 0)
    } else if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) {
      scrollLoadingRef.current = true
      const latest = daysRef.current[daysRef.current.length - 1].date
      const rangeStart = new Date(latest)
      rangeStart.setDate(latest.getDate() + 1)
      const rangeEnd = new Date(latest)
      rangeEnd.setDate(latest.getDate() + 14)
      await loadRange(rangeStart, rangeEnd)
      const newDays: DayData[] = []
      for (let i = 1; i <= 14; i++) {
        const d = new Date(latest)
        d.setDate(latest.getDate() + i)
        newDays.push(applyOverlay(makeDay(d), getDay(d), parijatId, shalinId))
      }
      setDays((prev) => [...prev, ...newDays])
      scrollLoadingRef.current = false
    }
  }

  const todayIndex = days.findIndex((d) => isToday(d.date))

  return (
    <div className="flex flex-col h-full">
      <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between shrink-0">
        <h1 className="font-['Lora'] text-xl font-semibold text-[var(--foreground)]">
          Meal Planner
        </h1>
        <span className="text-xs text-[var(--muted-foreground)]">
          {formatShortDate(today)}
        </span>
      </div>

      <div
        className="flex-1 overflow-y-auto px-4 py-4 space-y-3"
        onScroll={handleScroll}
      >
        {days.map((day, i) => (
          <div
            key={toISODate(day.date)}
            ref={i === todayIndex ? todayRef : undefined}
          >
            <DayCard
              day={day}
              onChange={(updated) => updateDay(i, updated)}
              onAddMeal={() => handleAddMeal(i)}
              onMealChange={(mealId, value) =>
                handleMealChange(i, mealId, value)
              }
              onDeleteMeal={(mealId) => handleDeleteMeal(i, mealId)}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Screen 2: Inventory ──────────────────────────────────────────────────────

interface DraftItem {
  id: string
  name: string
  quantity: string
  unit: string
}

function Inventory() {
  const {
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
  } = useInventory()

  // Unpersisted sub-item rows, keyed by category id — created by "+" and
  // promoted into real products (via addProduct) once a name is entered
  // and the row is blurred.
  const [drafts, setDrafts] = useState<Record<string, DraftItem[]>>({})
  const [toast, setToast] = useState<string | null>(null)
  const [reconcilingId, setReconcilingId] = useState<string | null>(null)
  const [reconcileValue, setReconcileValue] = useState("")
  const renameTimers = useRef<Map<string, number>>(new Map())

  function flashToast(message: string) {
    setToast(message)
    window.setTimeout(
      () => setToast((cur) => (cur === message ? null : cur)),
      3000,
    )
  }

  function debouncedRename(key: string, run: () => void) {
    const timers = renameTimers.current
    const existing = timers.get(key)
    if (existing) window.clearTimeout(existing)
    timers.set(
      key,
      window.setTimeout(() => {
        timers.delete(key)
        run()
      }, 500),
    )
  }

  function addDraft(categoryId: string) {
    setDrafts((prev) => ({
      ...prev,
      [categoryId]: [
        ...(prev[categoryId] ?? []),
        { id: uid(), name: "", quantity: "", unit: "" },
      ],
    }))
  }

  function updateDraft(
    categoryId: string,
    draftId: string,
    patch: Partial<DraftItem>,
  ) {
    setDrafts((prev) => ({
      ...prev,
      [categoryId]: (prev[categoryId] ?? []).map((d) =>
        d.id === draftId ? { ...d, ...patch } : d,
      ),
    }))
  }

  function removeDraft(categoryId: string, draftId: string) {
    setDrafts((prev) => ({
      ...prev,
      [categoryId]: (prev[categoryId] ?? []).filter((d) => d.id !== draftId),
    }))
  }

  async function commitDraft(categoryId: string, draft: DraftItem) {
    if (!draft.name.trim()) return // nothing to save yet
    removeDraft(categoryId, draft.id)
    try {
      await addProduct(
        categoryId,
        draft.name.trim(),
        draft.unit.trim(),
        Number(draft.quantity) || 0,
      )
    } catch {
      flashToast("Couldn't save that item — please try again.")
    }
  }

  async function handleDeleteCategory(categoryId: string) {
    const result = await deleteCategory(categoryId)
    if (!result.ok) flashToast(result.message)
  }

  async function handleDeleteProduct(productId: string) {
    const result = await deleteProduct(productId)
    if (!result.ok) flashToast(result.message)
  }

  function startReconcile(productId: string, currentBalance: string) {
    setReconcilingId(productId)
    setReconcileValue(currentBalance)
  }

  async function confirmReconcile(productId: string) {
    const counted = Number(reconcileValue)
    setReconcilingId(null)
    if (Number.isNaN(counted)) return
    try {
      await reconcileProduct(productId, counted)
    } catch {
      flashToast("Couldn't update the count — please try again.")
    }
  }

  return (
    <div className="flex flex-col h-full">
      <div className="px-5 py-4 border-b border-[var(--border)] shrink-0">
        <h1 className="font-['Lora'] text-xl font-semibold text-[var(--foreground)]">
          Inventory
        </h1>
        <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
          Track pantry items & quantities
        </p>
      </div>

      {toast && (
        <div className="px-4 py-1.5 text-xs text-red-600 bg-red-50 border-b border-red-100 shrink-0">
          {toast}
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
        {loading && items.length === 0 ? (
          <p className="text-xs text-[var(--muted-foreground)] text-center py-4">
            Loading inventory…
          </p>
        ) : error ? (
          <p className="text-xs text-red-600 text-center py-4">{error}</p>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className="bg-[var(--card)] rounded-lg border border-[var(--border)] overflow-hidden"
            >
              {/* Parent row */}
              <div className="flex items-center gap-2 px-3 py-2.5 group">
                <span className="text-[var(--primary)] text-sm font-medium">
                  ▸
                </span>
                <input
                  type="text"
                  defaultValue={item.value}
                  onChange={(e) => {
                    const name = e.target.value
                    debouncedRename(item.id, () =>
                      renameCategory(item.id, name).catch(() => {}),
                    )
                  }}
                  placeholder="Item category…"
                  className="flex-1 bg-transparent text-sm font-medium text-[var(--card-foreground)] placeholder-[var(--muted-foreground)] outline-none"
                />
                <button
                  onClick={() => addDraft(item.id)}
                  title="Add sub-item"
                  className="opacity-0 group-hover:opacity-100 text-xs text-[var(--primary)] hover:bg-orange-50 w-6 h-6 rounded flex items-center justify-center transition-all border border-[var(--primary)] font-bold"
                >
                  +
                </button>
                <button
                  onClick={() => handleDeleteCategory(item.id)}
                  className="opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-red-500 text-xs w-5 h-5 flex items-center justify-center rounded transition-all"
                >
                  ✕
                </button>
              </div>

              {/* Persisted sub-items */}
              {item.subItems.map((product) => (
                <div
                  key={product.id}
                  className="flex items-center gap-2 px-3 py-1.5 border-t border-[var(--border)] bg-[var(--muted)]/30 group"
                >
                  <span className="w-4" />
                  <span className="text-[var(--muted-foreground)] text-xs">
                    —
                  </span>
                  {reconcilingId === product.id ? (
                    <>
                      <span className="flex-1 text-xs text-[var(--card-foreground)]">
                        {product.name}
                      </span>
                      <input
                        type="number"
                        autoFocus
                        value={reconcileValue}
                        onChange={(e) => setReconcileValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") confirmReconcile(product.id)
                          if (e.key === "Escape") setReconcilingId(null)
                        }}
                        onBlur={() => confirmReconcile(product.id)}
                        className="w-16 bg-transparent text-xs text-right border-b border-[var(--primary)] outline-none"
                      />
                      <span className="text-[var(--muted-foreground)] text-xs">
                        {product.unit}
                      </span>
                    </>
                  ) : (
                    <>
                      <input
                        type="text"
                        defaultValue={product.name}
                        onChange={(e) => {
                          const name = e.target.value
                          debouncedRename(product.id, () =>
                            renameProduct(product.id, name).catch(() => {}),
                          )
                        }}
                        className="flex-1 bg-transparent text-xs text-[var(--card-foreground)] outline-none"
                      />
                      <span className="text-xs text-[var(--card-foreground)] tabular-nums">
                        {product.balance}
                      </span>
                      <input
                        type="text"
                        defaultValue={product.unit}
                        onChange={(e) => {
                          const unit = e.target.value
                          debouncedRename(`${product.id}:unit`, () =>
                            setProductUnit(product.id, unit).catch(() => {}),
                          )
                        }}
                        className="w-10 bg-transparent text-xs text-[var(--muted-foreground)] outline-none"
                      />
                      <button
                        onClick={() =>
                          startReconcile(product.id, product.balance)
                        }
                        title="Set count"
                        className="opacity-0 group-hover:opacity-100 text-[10px] text-[var(--primary)] hover:bg-orange-50 px-1.5 h-5 rounded border border-[var(--primary)] transition-all"
                      >
                        set count
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => handleDeleteProduct(product.id)}
                    className="opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-red-500 text-xs w-5 h-5 flex items-center justify-center rounded transition-all"
                  >
                    ✕
                  </button>
                </div>
              ))}

              {/* Draft (unsaved) sub-items */}
              {(drafts[item.id] ?? []).map((draft) => (
                <div
                  key={draft.id}
                  className="flex items-center gap-2 px-3 py-1.5 border-t border-[var(--border)] bg-[var(--muted)]/30 group"
                >
                  <span className="w-4" />
                  <span className="text-[var(--muted-foreground)] text-xs">
                    —
                  </span>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) =>
                      updateDraft(item.id, draft.id, { name: e.target.value })
                    }
                    onBlur={() => commitDraft(item.id, draft)}
                    placeholder="Item name…"
                    autoFocus
                    className="flex-1 bg-transparent text-xs text-[var(--card-foreground)] placeholder-[var(--muted-foreground)] outline-none"
                  />
                  <input
                    type="number"
                    value={draft.quantity}
                    onChange={(e) =>
                      updateDraft(item.id, draft.id, {
                        quantity: e.target.value,
                      })
                    }
                    onBlur={() => commitDraft(item.id, draft)}
                    placeholder="0"
                    className="w-14 bg-transparent text-xs text-right text-[var(--card-foreground)] placeholder-[var(--muted-foreground)] outline-none"
                  />
                  <input
                    type="text"
                    value={draft.unit}
                    onChange={(e) =>
                      updateDraft(item.id, draft.id, { unit: e.target.value })
                    }
                    onBlur={() => commitDraft(item.id, draft)}
                    placeholder="unit"
                    className="w-10 bg-transparent text-xs text-[var(--muted-foreground)] placeholder-[var(--muted-foreground)] outline-none"
                  />
                  <button
                    onClick={() => removeDraft(item.id, draft.id)}
                    className="opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-red-500 text-xs w-5 h-5 flex items-center justify-center rounded transition-all"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          ))
        )}

        {/* Add parent */}
        <button
          onClick={() =>
            addCategory().catch(() =>
              flashToast("Couldn't add category — please try again."),
            )
          }
          className="w-full border border-dashed border-[var(--border)] rounded-lg py-2.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:border-[var(--primary)] transition-colors flex items-center justify-center gap-1"
        >
          <span>+</span> Add Item
        </button>
      </div>
    </div>
  )
}

// ─── App Shell ────────────────────────────────────────────────────────────────

export default function App() {
  const [screen, setScreen] = useState<"planner" | "inventory">("planner")

  return (
    <div className="h-full flex flex-col bg-[var(--background)] max-w-lg mx-auto">
      {/* Main content */}
      <div className="flex-1 overflow-hidden">
        {screen === "planner" ? <MealPlanner /> : <Inventory />}
      </div>

      {/* Bottom nav */}
      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--card)] flex">
        <button
          onClick={() => setScreen("planner")}
          className={`flex-1 py-3 text-xs font-medium transition-colors flex flex-col items-center gap-0.5 ${
            screen === "planner"
              ? "text-[var(--primary)]"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          }`}
        >
          <span className="text-base">🥘</span>
          Meal Planner
        </button>
        <button
          onClick={() => setScreen("inventory")}
          className={`flex-1 py-3 text-xs font-medium transition-colors flex flex-col items-center gap-0.5 ${
            screen === "inventory"
              ? "text-[var(--primary)]"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          }`}
        >
          <span className="text-base">🧺</span>
          Inventory
        </button>
      </div>
    </div>
  )
}
