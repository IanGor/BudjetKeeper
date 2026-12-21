import { describe, expect, it } from 'vitest'
import {
  accountRoleForCategory,
  categorySixMonths,
  formatCompactRub,
  formatMonthParts,
  progressBarMarks,
  shiftMonth,
  summarizePulseMonth,
  totalSixMonths,
  type PulseReportData,
} from './pulse'
import type { Entity } from './types'

const mk = (id: string, kind: Entity['kind'], opts: Partial<Entity> = {}): Entity => ({
  id,
  household_id: 'h',
  kind,
  name: id,
  icon: 'wallet',
  color: '#3a86f0',
  plan_kopecks: null,
  in_balance: true,
  default_account_id: null,
  position: 0,
  archived: false,
  created_at: '2026-01-01',
  ...opts,
})

describe('pulse helpers', () => {
  it('shifts months across year boundaries', () => {
    expect(shiftMonth('2026-01-01', -1)).toBe('2025-12-01')
    expect(shiftMonth('2026-12-01', 1)).toBe('2027-01-01')
    expect(shiftMonth('2026-12-01', -5)).toBe('2026-07-01')
  })

  it('formats Russian month parts and compact chart numbers', () => {
    expect(formatMonthParts('2026-05-01')).toEqual({ name: 'Май', prep: 'мае', short: 'Май', year: 2026 })
    expect(formatMonthParts('2026-08-01')).toEqual({ name: 'Август', prep: 'августе', short: 'Авг', year: 2026 })
    expect(formatCompactRub(6150000)).toBe('61,5к')
    expect(formatCompactRub(8000000)).toBe('80к')
    expect(formatCompactRub(85000)).toBe('850')
  })

  it('classifies account roles per category', () => {
    const main = mk('main', 'account')
    const gifts = mk('gifts', 'account')
    const cushion = mk('cushion', 'account', { in_balance: false })
    const bound = mk('food', 'expense', { default_account_id: 'main' })
    const unbound = mk('misc', 'expense', { default_account_id: null })

    expect(accountRoleForCategory(main, bound)).toBe('primary')
    expect(accountRoleForCategory(gifts, bound)).toBe('other')
    expect(accountRoleForCategory(cushion, bound)).toBe('cushion')
    expect(accountRoleForCategory(gifts, unbound)).toBe('primary')
    expect(accountRoleForCategory(cushion, unbound)).toBe('cushion')
  })

  it('computes progress bar plan and today marks', () => {
    // Current month under plan
    expect(progressBarMarks(40, 100, 0.5, true)).toEqual({ max: 100, planPct: null, todayPct: 50 })
    // Current month over plan
    expect(progressBarMarks(200, 100, 0.5, true)).toEqual({ max: 200, planPct: 50, todayPct: 25 })
    // Current month on last day: today mark hidden, plan mark kept when over plan
    const lastDay = progressBarMarks(150, 100, 1, true)
    expect(lastDay.max).toBe(150)
    expect(lastDay.planPct).toBeCloseTo((100 / 150) * 100, 5)
    expect(lastDay.todayPct).toBeNull()
    // Closed past month: today hidden, plan mark kept only when over plan
    expect(progressBarMarks(80, 100, 1, false)).toEqual({ max: 100, planPct: null, todayPct: null })
    expect(progressBarMarks(125, 100, 1, false)).toEqual({ max: 125, planPct: 80, todayPct: null })
    // No plan
    expect(progressBarMarks(50, 0, 0.5, true)).toEqual({ max: 50, planPct: null, todayPct: null })
  })
})

describe('pulse aggregation', () => {
  const entities: Record<string, Entity> = {
    main: mk('main', 'account', { name: 'Этот месяц' }),
    gifts: mk('gifts', 'account', { name: 'Подарки' }),
    cushion: mk('cushion', 'account', { name: 'Подушка', in_balance: false }),
    food: mk('food', 'expense', { name: 'Продукты', plan_kopecks: 7000000, default_account_id: 'main' }),
    rent: mk('rent', 'expense', { name: 'Аренда', plan_kopecks: 8000000, default_account_id: 'main' }),
    oldCat: mk('oldCat', 'expense', { name: 'Старое', plan_kopecks: 9000000, archived: true }),
  }

  const data: PulseReportData = {
    months: ['2026-11-01', '2026-12-01'],
    earliest_month: '2026-11-01',
    spending: [
      { month: '2026-11-01', category_id: 'food', account_id: 'main', amount_kopecks: 5000000 },
      { month: '2026-12-01', category_id: 'food', account_id: 'main', amount_kopecks: 4000000 },
      { month: '2026-12-01', category_id: 'food', account_id: 'gifts', amount_kopecks: 1000000 },
      { month: '2026-12-01', category_id: 'food', account_id: 'cushion', amount_kopecks: 500000 },
      { month: '2026-12-01', category_id: 'rent', account_id: 'main', amount_kopecks: 8000000 },
      { month: '2026-12-01', category_id: 'oldCat', account_id: 'gifts', amount_kopecks: 200000 },
    ],
    plans: {
      '2026-11-01': { food: 6500000, rent: 8000000, oldCat: 9000000 },
      '2026-12-01': { food: 7000000, rent: 8000000, oldCat: 9000000 },
    },
  }

  it('splits month totals strictly into regular vs cushion while keeping category-level roles and archived spending', () => {
    const summary = summarizePulseMonth(data, '2026-12-01', entities, { main: 2000000, gifts: 500000, cushion: 10000000 }, new Date(2026, 11, 15))
    expect(summary.rows.map((r) => r.categoryId)).toEqual(['rent', 'food', 'oldCat'])
    expect(summary.spent).toBe(13700000)
    // regular includes main (120k) + gifts (12k) = 132k; cushion is 5k
    expect(summary.regularTotal).toBe(13200000)
    expect(summary.cushionTotal).toBe(500000)
    expect(summary.cushionAccounts.map((a) => a.accountId)).toEqual(['cushion'])
    expect(summary.accounts.map((a) => a.accountId)).toEqual(['main', 'gifts', 'cushion'])
    // archived plan does not inflate monthly plan
    expect(summary.planned).toBe(15000000)
    // off-balance account excluded from available
    expect(summary.available).toBe(2500000)

    const food = summary.rows.find((r) => r.categoryId === 'food')!
    expect(food.primary).toBe(4000000)
    expect(food.other).toBe(1000000)
    expect(food.cushion).toBe(500000)
  })

  it('builds 6-month series for a category and total spending', () => {
    const catSeries = categorySixMonths(data, 'food', entities)
    expect(catSeries).toHaveLength(2)
    expect(catSeries[0].total).toBe(5000000)
    expect(catSeries[1].other).toBe(1000000)
    expect(catSeries[1].cushion).toBe(500000)

    const totalSeries = totalSixMonths(data, entities)
    expect(totalSeries).toHaveLength(2)
    expect(totalSeries[1].regular).toBe(13200000)
    expect(totalSeries[1].cushion).toBe(500000)
    expect(totalSeries[1].accounts.map((a) => a.accountId)).toEqual(['main', 'gifts', 'cushion'])
  })
})
