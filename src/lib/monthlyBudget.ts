import { MAX_KOPECKS } from './money'
import { monthStart } from './totals'
import type { Entity, Subscription } from './types'

export interface Distribution {
  id: string
  month: string
  source_id: string
  source_ids?: string[]
  available_kopecks: number
}
export interface MonthlyBudget {
  current_limits: Record<string, number | null>
  next_limits: Record<string, number | null>
  saved_at: string | null
  distribution: Distribution | null
  last_allocations: Record<string, number>
}
export const emptyMonthlyBudget = (): MonthlyBudget => ({
  current_limits: {},
  next_limits: {},
  saved_at: null,
  distribution: null,
  last_allocations: {},
})

export function nextMonth(month = monthStart()): string {
  return monthStart(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1))
}
export function monthLabel(month: string): string {
  return new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)
    .toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })
}
export function withMonthlyLimits(entities: Record<string, Entity>, limits: MonthlyBudget['current_limits']): Record<string, Entity> {
  return Object.fromEntries(Object.values(entities).map((e) => [e.id,
    e.kind === 'expense' && Object.hasOwn(limits, e.id) ? { ...e, plan_kopecks: limits[e.id] } : e,
  ]))
}
export function distributionSummary(source: Entity | undefined, balance: number, allocations: Record<string, number>, entities: Record<string, Entity>) {
  const allocated = Object.values(allocations).reduce((sum, value) => sum + value, 0)
  const remainder = balance - allocated
  const available = (source?.in_balance !== false ? remainder : 0) + Object.entries(allocations)
    .reduce((sum, [id, value]) => sum + (entities[id]?.in_balance !== false ? value : 0), 0)
  return { allocated, remainder, available }
}

/** Parses empty -> 0, plain decimals ("1234,56" / "1234.56"), and simple "+" sums ("4500+1600"). */
export function parsePlanAmount(raw: string): number | null {
  const s = raw.replace(/[\s\u00a0\u202f₽]/g, '').replace(/,/g, '.')
  if (!s) return 0
  if (!/^\d+(?:\.\d{0,2})?(?:\+\d+(?:\.\d{0,2})?)*$/.test(s)) return null
  const parts = s.split('+')
  let sum = 0
  for (const part of parts) {
    if (!part) return null
    const n = Number(part)
    if (!Number.isFinite(n)) return null
    sum += Math.round(n * 100)
  }
  return sum <= MAX_KOPECKS ? sum : null
}

/**
 * Target accounts for monthly distribution:
 * - Excludes accounts currently selected as sources.
 * - Regular accounts (in_balance !== false) first, sorted by last month's allocation DESC.
 * - Cushion accounts (in_balance === false) always last, sorted by current balance DESC.
 * Never depends on live typed input values, so rows stay stable while editing.
 */
export function sortDistributionTargets(
  accounts: readonly Entity[],
  sourceIds: readonly string[],
  lastAllocations: Record<string, number>,
  totals: Record<string, number>,
): Entity[] {
  const sources = new Set(sourceIds)
  return accounts
    .filter((a) => !sources.has(a.id))
    .sort((a, b) => {
      const aCushion = a.in_balance === false
      const bCushion = b.in_balance === false
      if (aCushion !== bCushion) return aCushion ? 1 : -1
      if (!aCushion) {
        const diff = (lastAllocations[b.id] ?? 0) - (lastAllocations[a.id] ?? 0)
        if (diff !== 0) return diff
      } else {
        const diff = (totals[b.id] ?? 0) - (totals[a.id] ?? 0)
        if (diff !== 0) return diff
      }
      return a.position - b.position || a.created_at.localeCompare(b.created_at)
    })
}

export function multiDistributionSummary(
  sourceIds: readonly string[],
  totals: Record<string, number>,
  allocations: Record<string, number>,
) {
  const available = sourceIds.reduce((sum, id) => sum + Math.max(0, totals[id] ?? 0), 0)
  const allocated = Object.values(allocations).reduce((sum, v) => sum + v, 0)
  return { available, allocated, remainder: available - allocated }
}

export function subscriptionMonthlyKopecks(sub: Pick<Subscription, 'amount_kopecks' | 'period'>): number {
  return sub.period === 'year' ? Math.round(sub.amount_kopecks / 12) : Math.round(sub.amount_kopecks)
}

export function subscriptionsTotals(subs: readonly Pick<Subscription, 'amount_kopecks' | 'period' | 'active'>[]) {
  let monthlyRaw = 0
  let yearlyKopecks = 0
  let activeCount = 0
  for (const sub of subs) {
    if (!sub.active) continue
    activeCount += 1
    monthlyRaw += sub.period === 'year' ? sub.amount_kopecks / 12 : sub.amount_kopecks
    yearlyKopecks += sub.period === 'year' ? sub.amount_kopecks : sub.amount_kopecks * 12
  }
  return { monthlyKopecks: Math.round(monthlyRaw), yearlyKopecks: Math.round(yearlyKopecks), activeCount }
}

/** Integration point for an analytics collector; no collector is configured in this app. */
export function budgetEvent(name: 'distribution_started' | 'distribution_confirmed' | 'monthly_plan_saved', detail: Record<string, string | number | boolean>) {
  window.dispatchEvent(new CustomEvent('budget:analytics', { detail: { name, ...detail } }))
}
