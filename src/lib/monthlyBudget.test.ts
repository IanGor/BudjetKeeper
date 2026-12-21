import { describe, expect, it } from 'vitest'
import {
  distributionSummary,
  multiDistributionSummary,
  nextMonth,
  parsePlanAmount,
  sortDistributionTargets,
  subscriptionMonthlyKopecks,
  subscriptionsTotals,
  withMonthlyLimits,
} from './monthlyBudget'
import type { Entity } from './types'

const entity = (id: string, in_balance = true, position = 0): Entity => ({
  id,
  in_balance,
  default_account_id: null,
  kind: 'account',
  household_id: 'h',
  name: id,
  icon: 'wallet',
  color: '#fff',
  plan_kopecks: null,
  archived: false,
  position,
  created_at: '2026-01-01',
})

const entities = { source: entity('source'), regular: entity('regular'), savings: entity('savings', false) }

describe('monthly planning', () => {
  it('handles the calendar year boundary', () => expect(nextMonth('2026-12-01')).toBe('2027-01-01'))
  it('includes the remainder of an included source but excludes transfers to savings', () => {
    expect(distributionSummary(entities.source, 10000, { regular: 3000, savings: 2000 }, entities))
      .toEqual({ allocated: 5000, remainder: 5000, available: 8000 })
  })
  it('includes only new money transferred to included recipients from an excluded source', () => {
    expect(distributionSummary(entity('source', false), 10000, { regular: 3000, savings: 2000 }, entities).available).toBe(3000)
  })
  it('detects over-allocation and supports keeping all money on the source', () => {
    expect(distributionSummary(entities.source, 100, { regular: 101 }, entities).remainder).toBe(-1)
    expect(distributionSummary(entities.source, 100, {}, entities).available).toBe(100)
  })
  it('applies explicit zero and null limits without changing the fallback or account plans', () => {
    const expense = { ...entity('expense'), kind: 'expense' as const, plan_kopecks: 10000 }
    const input = { expense, source: entities.source }
    expect(withMonthlyLimits(input, { expense: 0 }).expense.plan_kopecks).toBe(0)
    expect(withMonthlyLimits(input, { expense: null }).expense.plan_kopecks).toBeNull()
    expect(withMonthlyLimits(input, {}).expense.plan_kopecks).toBe(10000)
    expect(withMonthlyLimits(input, { source: 500 }).source.plan_kopecks).toBeNull()
    expect(input.expense.plan_kopecks).toBe(10000)
  })

  it('parses empty, decimal comma/dot, and simple sum expressions', () => {
    expect(parsePlanAmount('')).toBe(0)
    expect(parsePlanAmount('  ')).toBe(0)
    expect(parsePlanAmount('12,5')).toBe(1250)
    expect(parsePlanAmount('4500+1600')).toBe(610000)
    expect(parsePlanAmount('1 000.25 + 99,75')).toBe(110000)
    expect(parsePlanAmount('-10')).toBeNull()
    expect(parsePlanAmount('abc')).toBeNull()
    expect(parsePlanAmount('10+')).toBeNull()
    expect(parsePlanAmount('10.123')).toBeNull()
  })

  it('sorts regular accounts by last month desc and cushions always last by balance desc', () => {
    const accounts = [
      entity('src', true, 0),
      entity('c-low', false, 1),
      entity('r-zero', true, 2),
      entity('r-mid', true, 3),
      entity('c-high', false, 4),
      entity('r-high', true, 5),
    ]
    const lastAlloc = { 'r-mid': 30000, 'r-high': 140000, 'c-low': 999999 }
    const totals = { src: 500000, 'c-low': 10000, 'c-high': 90000, 'r-high': 0, 'r-mid': 500000 }
    const sorted = sortDistributionTargets(accounts, ['src'], lastAlloc, totals)
    expect(sorted.map((a) => a.id)).toEqual(['r-high', 'r-mid', 'r-zero', 'c-high', 'c-low'])
  })

  it('sums multiple source balances clamping negative sources to zero', () => {
    expect(multiDistributionSummary(['s1', 's2', 's3'], { s1: 100000, s2: -5000, s3: 25000 }, { a: 80000 }))
      .toEqual({ available: 125000, allocated: 80000, remainder: 45000 })
    expect(multiDistributionSummary(['s1'], { s1: 1000 }, { a: 1500 }).remainder).toBe(-500)
  })

  it('computes exact monthly/yearly totals for subscriptions rounding once at the end', () => {
    expect(subscriptionMonthlyKopecks({ amount_kopecks: 199000, period: 'year' })).toBe(16583)
    expect(subscriptionMonthlyKopecks({ amount_kopecks: 550000, period: 'month' })).toBe(550000)
    // (1990 + 1990 + 2990 + 14500) / 12 = 1789.1666... -> 1789.17
    const res = subscriptionsTotals([
      { amount_kopecks: 199000, period: 'year', active: true },
      { amount_kopecks: 199000, period: 'year', active: true },
      { amount_kopecks: 299000, period: 'year', active: true },
      { amount_kopecks: 1450000, period: 'year', active: true },
      { amount_kopecks: 999900, period: 'month', active: false },
    ])
    expect(res).toEqual({ monthlyKopecks: 178917, yearlyKopecks: 2147000, activeCount: 4 })
  })
})
