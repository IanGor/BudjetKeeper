import { boardTotals, type Totals } from './totals'
import type { Entity } from './types'

export interface PulseSpendingRow {
  month: string // YYYY-MM-01
  category_id: string
  account_id: string
  amount_kopecks: number
}

export interface PulseReportData {
  months: string[]
  earliest_month: string | null
  spending: PulseSpendingRow[]
  plans: Record<string, Record<string, number | null>>
}

/** Role of a source account inside a specific category (category rows & category sheet). */
export type AccountRole = 'primary' | 'other' | 'cushion'

export interface CategoryAccountSplit {
  accountId: string
  account: Entity | undefined
  amount: number
  role: AccountRole
}

export interface PulseCategoryRow {
  categoryId: string
  category: Entity | undefined
  total: number
  plan: number
  primary: number
  other: number
  cushion: number
  over: boolean
  entries: CategoryAccountSplit[]
}

export interface PulseAccountTotal {
  accountId: string
  account: Entity | undefined
  total: number
  isCushion: boolean
}

export interface PulseMonthSummary {
  month: string
  rows: PulseCategoryRow[]
  spent: number
  /** Month-level split is strictly 2 buckets: in-balance accounts vs off-balance cushions. */
  regularTotal: number
  cushionTotal: number
  cushionAccounts: PulseAccountTotal[]
  accounts: PulseAccountTotal[]
  planned: number
  available: number
  elapsed: number
  day: number
  daysInMonth: number
  isCurrent: boolean
}

export interface SixMonthCategoryPoint {
  month: string
  total: number
  primary: number
  other: number
  cushion: number
  entries: CategoryAccountSplit[]
}

export interface SixMonthTotalPoint {
  month: string
  total: number
  regular: number
  cushion: number
  planned: number
  accounts: PulseAccountTotal[]
}

const MONTH_NAMES = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
] as const

const MONTH_PREP = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре',
] as const

const MONTH_SHORT = [
  'Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
  'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек',
] as const

export function shiftMonth(month: string, delta: number): string {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7)) - 1
  const d = new Date(y, m + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

export function formatMonthParts(month: string) {
  const y = Number(month.slice(0, 4))
  const idx = Math.max(0, Math.min(11, Number(month.slice(5, 7)) - 1))
  return {
    name: MONTH_NAMES[idx],
    prep: MONTH_PREP[idx],
    short: MONTH_SHORT[idx],
    year: y,
  }
}

/** Compact label above 6-month chart bars: 61 500 ₽ -> "61,5к", 850 ₽ -> "850". */
export function formatCompactRub(kopecks: number): string {
  const rub = Math.round(kopecks / 100)
  if (Math.abs(rub) >= 1000) {
    const k = rub / 1000
    const str = Number.isInteger(k) ? String(k) : k.toFixed(1).replace(/\.0$/, '').replace('.', ',')
    return `${str}к`
  }
  return String(rub)
}

/** Integer share of regular vs cushion spending that always sums to 100 when total > 0. */
export function splitPercents(regular: number, cushion: number): { regularPct: number; cushionPct: number } {
  const total = regular + cushion
  if (total <= 0) return { regularPct: 0, cushionPct: 0 }
  if (cushion <= 0) return { regularPct: 100, cushionPct: 0 }
  if (regular <= 0) return { regularPct: 0, cushionPct: 100 }
  const cushionPct = Math.min(99, Math.max(1, Math.round((cushion / total) * 100)))
  return { regularPct: 100 - cushionPct, cushionPct }
}

export function monthElapsedInfo(month: string, now = new Date()) {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7)) - 1
  const daysInMonth = new Date(y, m + 1, 0).getDate()
  const isCurrent = now.getFullYear() === y && now.getMonth() === m
  if (!isCurrent) {
    const isPast = new Date(y, m + 1, 1).getTime() <= now.getTime()
    return { elapsed: isPast ? 1 : 0, day: isPast ? daysInMonth : 0, daysInMonth, isCurrent: false }
  }
  const day = Math.min(now.getDate(), daysInMonth)
  return { elapsed: Math.min(Math.max(day / daysInMonth, 0), 1), day, daysInMonth, isCurrent: true }
}

export function accountRoleForCategory(
  account: Pick<Entity, 'id' | 'in_balance'> | undefined,
  category: Pick<Entity, 'default_account_id'> | undefined,
): AccountRole {
  if (account?.in_balance === false) return 'cushion'
  if (category?.default_account_id && account && account.id !== category.default_account_id) return 'other'
  return 'primary'
}

function plannedForMonth(data: PulseReportData, month: string, entities: Record<string, Entity>): number {
  const map = data.plans[month] ?? {}
  let sum = 0
  for (const e of Object.values(entities)) {
    if (e.kind !== 'expense' || e.archived) continue
    const val = Object.hasOwn(map, e.id) ? map[e.id] : e.plan_kopecks
    sum += val ?? 0
  }
  return sum
}

export function summarizePulseMonth(
  data: PulseReportData,
  month: string,
  entities: Record<string, Entity>,
  totals: Totals,
  now = new Date(),
): PulseMonthSummary {
  const { elapsed, day, daysInMonth, isCurrent } = monthElapsedInfo(month, now)
  const monthLimits = data.plans[month] ?? {}
  const catMap = new Map<string, CategoryAccountSplit[]>()
  const accTotals = new Map<string, PulseAccountTotal>()

  for (const row of data.spending) {
    if (row.month !== month || row.amount_kopecks <= 0) continue
    const category = entities[row.category_id]
    const account = entities[row.account_id]
    const role = accountRoleForCategory(account, category)
    const list = catMap.get(row.category_id) ?? []
    list.push({ accountId: row.account_id, account, amount: row.amount_kopecks, role })
    catMap.set(row.category_id, list)

    const prevAcc = accTotals.get(row.account_id) ?? {
      accountId: row.account_id,
      account,
      total: 0,
      isCushion: account?.in_balance === false,
    }
    prevAcc.total += row.amount_kopecks
    accTotals.set(row.account_id, prevAcc)
  }

  const rows: PulseCategoryRow[] = []
  let spent = 0
  let regularTotal = 0
  let cushionTotal = 0

  for (const [categoryId, entries] of catMap.entries()) {
    entries.sort((a, b) => b.amount - a.amount)
    const category = entities[categoryId]
    const total = entries.reduce((s, e) => s + e.amount, 0)
    const primary = entries.filter((e) => e.role === 'primary').reduce((s, e) => s + e.amount, 0)
    const other = entries.filter((e) => e.role === 'other').reduce((s, e) => s + e.amount, 0)
    const cushion = entries.filter((e) => e.role === 'cushion').reduce((s, e) => s + e.amount, 0)
    const rawPlan = Object.hasOwn(monthLimits, categoryId) ? monthLimits[categoryId] : category?.plan_kopecks
    const plan = rawPlan ?? 0
    rows.push({
      categoryId,
      category,
      total,
      plan,
      primary,
      other,
      cushion,
      over: plan > 0 && total > plan,
      entries,
    })
    spent += total
    cushionTotal += cushion
    regularTotal += total - cushion
  }
  rows.sort((a, b) => b.total - a.total)

  const accounts = [...accTotals.values()].sort((a, b) => b.total - a.total)
  const cushionAccounts = accounts.filter((a) => a.isCushion)
  const planned = plannedForMonth(data, month, entities)
  const available = boardTotals(entities, totals).balance

  return {
    month,
    rows,
    spent,
    regularTotal,
    cushionTotal,
    cushionAccounts,
    accounts,
    planned,
    available,
    elapsed,
    day,
    daysInMonth,
    isCurrent,
  }
}

export function categorySixMonths(
  data: PulseReportData,
  categoryId: string,
  entities: Record<string, Entity>,
): SixMonthCategoryPoint[] {
  const category = entities[categoryId]
  return data.months.map((month) => {
    const entries: CategoryAccountSplit[] = []
    for (const row of data.spending) {
      if (row.month !== month || row.category_id !== categoryId || row.amount_kopecks <= 0) continue
      const account = entities[row.account_id]
      const role = accountRoleForCategory(account, category)
      entries.push({ accountId: row.account_id, account, amount: row.amount_kopecks, role })
    }
    entries.sort((a, b) => b.amount - a.amount)
    const total = entries.reduce((s, e) => s + e.amount, 0)
    const primary = entries.filter((e) => e.role === 'primary').reduce((s, e) => s + e.amount, 0)
    const other = entries.filter((e) => e.role === 'other').reduce((s, e) => s + e.amount, 0)
    const cushion = entries.filter((e) => e.role === 'cushion').reduce((s, e) => s + e.amount, 0)
    return { month, total, primary, other, cushion, entries }
  })
}

export function totalSixMonths(
  data: PulseReportData,
  entities: Record<string, Entity>,
): SixMonthTotalPoint[] {
  return data.months.map((month) => {
    const accMap = new Map<string, PulseAccountTotal>()
    let total = 0
    let regular = 0
    let cushion = 0
    for (const row of data.spending) {
      if (row.month !== month || row.amount_kopecks <= 0) continue
      const account = entities[row.account_id]
      const isCushion = account?.in_balance === false
      total += row.amount_kopecks
      if (isCushion) cushion += row.amount_kopecks
      else regular += row.amount_kopecks
      const prev = accMap.get(row.account_id) ?? { accountId: row.account_id, account, total: 0, isCushion }
      prev.total += row.amount_kopecks
      accMap.set(row.account_id, prev)
    }
    const accounts = [...accMap.values()].sort((a, b) => b.total - a.total)
    const planned = plannedForMonth(data, month, entities)
    return { month, total, regular, cushion, planned, accounts }
  })
}
