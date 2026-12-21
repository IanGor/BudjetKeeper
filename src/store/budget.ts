import { create } from 'zustand'
import type { Session } from '@supabase/supabase-js'
import { errorText, supabase } from '../lib/supabase'
import { emptyMonthlyBudget, nextMonth, type MonthlyBudget, type Distribution } from '../lib/monthlyBudget'
import type { PulseReportData } from '../lib/pulse'
import { applyTransaction, monthStart, type Totals } from '../lib/totals'
import { readThroughDay } from '../lib/transactionDays'
import type { Entity, EntityKind, Household, Member, Subscription, Transaction } from '../lib/types'

type Status = 'loading' | 'failed' | 'signedOut' | 'onboarding' | 'ready'

export interface EntityInput {
  kind: EntityKind
  name: string
  icon: string
  color: string
  plan_kopecks: number | null
  in_balance?: boolean
  default_account_id?: string | null
}

export interface TransactionInput {
  from_id: string | null
  to_id: string | null
  amount_kopecks: number
  comment: string | null
  occurred_at: string
}

interface BudgetState {
  status: Status
  userId: string | null
  household: Household | null
  members: Member[]
  entities: Record<string, Entity>
  totals: Totals
  month: string
  monthlyBudget: MonthlyBudget
  subscriptions: Subscription[]
  /** bumped on every transaction change so open lists can reload */
  txVersion: number
  toast: string | null

  setSession(session: Session | null): Promise<void>
  /** shows the retry screen instead of an endless splash; no-op once something else is on screen */
  markFailed(): void
  /** starts over from the stored session (the «Повторить» button) */
  retry(): Promise<void>
  loadAll(): Promise<void>
  refreshTotals(): Promise<void>
  loadMonthlyBudget(): Promise<void>
  loadSubscriptions(): Promise<void>
  setDistributionSource(id: string | null): Promise<boolean>
  setDistributionSources(ids: string[]): Promise<boolean>
  distribute(id: string, source: string, allocations: Record<string, number>, date: string): Promise<Distribution | { rejected: true } | null>
  distributeMulti(id: string, sources: string[], allocations: Record<string, number>, date: string): Promise<Distribution | { rejected: true } | null>
  saveMonthlyPlan(month: string, limits: Record<string, number>): Promise<boolean>
  saveCategoryPlan(id: string, amountKopecks: number | null): Promise<boolean>
  createSubscription(input: { name: string; amount_kopecks: number; period: 'month' | 'year'; active?: boolean }): Promise<Subscription | null>
  updateSubscription(id: string, patch: Partial<Pick<Subscription, 'name' | 'amount_kopecks' | 'period' | 'active'>>): Promise<boolean>
  deleteSubscription(id: string): Promise<boolean>
  loadMembers(): Promise<void>
  showToast(message: string): void
  clearToast(): void

  createEntity(input: EntityInput): Promise<Entity | null>
  updateEntity(id: string, patch: Partial<EntityInput & { archived: boolean }>): Promise<boolean>
  /** saves a new display order: position = index in `ids` */
  reorder(ids: string[]): Promise<boolean>

  addTransaction(input: TransactionInput): Promise<boolean>
  updateTransaction(old: Transaction, patch: Partial<TransactionInput>): Promise<boolean>
  deleteTransaction(tx: Transaction): Promise<boolean>
  fetchTransactions(entityId: string): Promise<Transaction[]>
  /** A page of the feed of all operations, newest first. */
  fetchFeed(offset: number, limit: number): Promise<{ rows: Transaction[]; hasMore: boolean } | null>
  /** Aggregated account→expense report for `months` ending at `month`. */
  fetchPulseReport(month: string, months?: number): Promise<PulseReportData | null>

  upsertEntityLocal(entity: Entity): void
  removeEntityLocal(id: string): void
  bumpTx(): void
}

const TX_COLUMNS = 'id, household_id, from_id, to_id, amount_kopecks, comment, occurred_at, created_by, created_at'

let refreshing: Promise<void> | null = null
let refreshAgain = false

export const useBudget = create<BudgetState>((set, get) => {
  const fail = (err: unknown) => {
    get().showToast(errorText(err))
    return false
  }

  return {
    status: 'loading',
    userId: null,
    household: null,
    members: [],
    entities: {},
    totals: {},
    month: monthStart(),
    monthlyBudget: emptyMonthlyBudget(),
    subscriptions: [],
    txVersion: 0,
    toast: null,

    markFailed() {
      if (get().status === 'loading') set({ status: 'failed' })
    },

    async retry() {
      set({ status: 'loading' })
      try {
        const { data, error } = await supabase.auth.getSession()
        if (error) throw error
        await get().setSession(data.session)
      } catch {
        get().markFailed()
      }
    },

    async setSession(session) {
      if (!session) {
        set({ status: 'signedOut', userId: null, household: null, members: [], entities: {}, totals: {}, monthlyBudget: emptyMonthlyBudget(), subscriptions: [] })
        return
      }
      if (session.user.id === get().userId && get().status === 'ready') return
      set({ userId: session.user.id })
      await get().loadAll()
    },

    async loadAll() {
      const userId = get().userId
      if (!userId) return
      const month = monthStart()
      // while the first load has not finished, a failure must leave the splash, not hang on it
      const giveUp = (err: unknown) => {
        fail(err)
        get().markFailed()
      }

      try {
        const { data: me, error } = await supabase
          .from('household_members')
          .select('household_id')
          .eq('user_id', userId)
          .maybeSingle()
        if (error) return giveUp(error)
        if (!me) {
          set({ status: 'onboarding', household: null })
          return
        }

        const hid = me.household_id as string
        const [h, members, entities, totals, monthly, subs] = await Promise.all([
          supabase.from('households').select('id, name, invite_code, max_members, distribution_source_id, distribution_source_ids').eq('id', hid).single(),
          supabase.from('household_members').select('household_id, user_id, display_name').eq('household_id', hid),
          supabase.from('entities').select('*').eq('household_id', hid).order('position'),
          supabase.rpc('entity_totals', { p_month: month }),
          supabase.rpc('monthly_budget_state', { p_month: month }),
          supabase.from('subscriptions').select('*').eq('household_id', hid).order('position').order('created_at'),
        ])
        const err = h.error ?? members.error ?? entities.error ?? totals.error ?? monthly.error ?? subs.error
        if (err) return giveUp(err)

        const rawMonthly = (monthly.data ?? {}) as Partial<MonthlyBudget>
        const rawHousehold = h.data as Partial<Household>
        set({
          status: 'ready',
          month,
          household: {
            ...(rawHousehold as Household),
            distribution_source_ids: Array.isArray(rawHousehold.distribution_source_ids)
              ? rawHousehold.distribution_source_ids
              : rawHousehold.distribution_source_id ? [rawHousehold.distribution_source_id] : [],
          },
          members: members.data as Member[],
          entities: Object.fromEntries((entities.data as Entity[]).map((e) => [e.id, e])),
          totals: toTotals(totals.data),
          monthlyBudget: { ...emptyMonthlyBudget(), ...rawMonthly, last_allocations: rawMonthly.last_allocations ?? {} },
          subscriptions: (subs.data ?? []) as Subscription[],
          txVersion: get().txVersion + 1,
        })
      } catch (err) {
        giveUp(err)
      }
    },

    async refreshTotals() {
      if (refreshing) {
        refreshAgain = true
        return refreshing
      }
      refreshing = (async () => {
        do {
          refreshAgain = false
          // always the current month: past midnight on the 1st the sums start over
          const month = monthStart()
          const { data, error } = await supabase.rpc('entity_totals', { p_month: month })
          if (!error) {
            const monthly = await supabase.rpc('monthly_budget_state', { p_month: month })
            if (!monthly.error) {
              const rawMonthly = (monthly.data ?? {}) as Partial<MonthlyBudget>
              set({ month, totals: toTotals(data), monthlyBudget: { ...emptyMonthlyBudget(), ...rawMonthly, last_allocations: rawMonthly.last_allocations ?? {} } })
            } else fail(monthly.error)
          } else fail(error)
        } while (refreshAgain)
      })()
      try {
        await refreshing
      } finally {
        refreshing = null
      }
    },

    async loadMonthlyBudget() {
      const { data, error } = await supabase.rpc('monthly_budget_state', { p_month: get().month })
      if (error) { fail(error); return }
      const rawMonthly = (data ?? {}) as Partial<MonthlyBudget>
      set({ monthlyBudget: { ...emptyMonthlyBudget(), ...rawMonthly, last_allocations: rawMonthly.last_allocations ?? {} } })
    },

    async loadSubscriptions() {
      const hid = get().household?.id
      if (!hid) return
      const { data, error } = await supabase
        .from('subscriptions')
        .select('*')
        .eq('household_id', hid)
        .order('position')
        .order('created_at')
      if (error) { fail(error); return }
      set({ subscriptions: (data ?? []) as Subscription[] })
    },

    async setDistributionSource(id) {
      const household = get().household
      if (!household) return false
      const ids = id ? [id] : []
      const { error } = await supabase.from('households').update({ distribution_source_id: id, distribution_source_ids: ids }).eq('id', household.id)
      if (error) return fail(error)
      set({ household: { ...get().household!, distribution_source_id: id, distribution_source_ids: ids } })
      return true
    },

    async setDistributionSources(ids) {
      const household = get().household
      if (!household) return false
      const prev = household.distribution_source_ids
      set({ household: { ...household, distribution_source_ids: ids } })
      const { error } = await supabase.from('households').update({ distribution_source_ids: ids }).eq('id', household.id)
      if (error) {
        set({ household: { ...get().household!, distribution_source_ids: prev } })
        return fail(error)
      }
      return true
    },

    async distribute(id, source, allocations, date) {
      const { data, error } = await supabase.rpc('distribute_budget', { p_id: id, p_source: source, p_allocations: allocations, p_date: date })
      if (error) {
        fail(error)
        // These database errors roll back the whole RPC; amounts can safely be edited.
        if (['22023', '22P02', '42501', '23514'].includes(error.code)) {
          await get().refreshTotals()
          return { rejected: true }
        }
        return null
      }
      set({ monthlyBudget: { ...get().monthlyBudget, distribution: data as Distribution } })
      get().bumpTx()
      await get().refreshTotals()
      return data as Distribution
    },

    async distributeMulti(id, sources, allocations, date) {
      const { data, error } = await supabase.rpc('distribute_multi_budget', { p_id: id, p_sources: sources, p_allocations: allocations, p_date: date })
      if (error) {
        fail(error)
        if (['22023', '22P02', '42501', '23514'].includes(error.code)) {
          await get().refreshTotals()
          return { rejected: true }
        }
        return null
      }
      set({ monthlyBudget: { ...get().monthlyBudget, distribution: data as Distribution } })
      get().bumpTx()
      await get().refreshTotals()
      return data as Distribution
    },

    async createSubscription(input) {
      const hid = get().household?.id
      if (!hid) return null
      const position = Math.max(-1, ...get().subscriptions.map((s) => s.position)) + 1
      const { data, error } = await supabase
        .from('subscriptions')
        .insert({ ...input, active: input.active ?? true, household_id: hid, position })
        .select('*')
        .single()
      if (error) { fail(error); return null }
      const row = data as Subscription
      set({ subscriptions: [...get().subscriptions, row] })
      return row
    },

    async updateSubscription(id, patch) {
      const prev = get().subscriptions
      set({ subscriptions: prev.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
      const { error } = await supabase.from('subscriptions').update(patch).eq('id', id)
      if (error) {
        set({ subscriptions: prev })
        return fail(error)
      }
      return true
    },

    async deleteSubscription(id) {
      const prev = get().subscriptions
      set({ subscriptions: prev.filter((s) => s.id !== id) })
      const { error } = await supabase.from('subscriptions').delete().eq('id', id)
      if (error) {
        set({ subscriptions: prev })
        return fail(error)
      }
      return true
    },

    async saveMonthlyPlan(month, limits) {
      const hid = get().household?.id
      if (!hid) return false
      const { error } = await supabase.rpc('save_monthly_plan', { p_household: hid, p_month: month, p_limits: limits })
      if (error) return fail(error)
      set({ monthlyBudget: { ...get().monthlyBudget, next_limits: limits, saved_at: new Date().toISOString() } })
      await get().loadMonthlyBudget()
      return true
    },

    async saveCategoryPlan(id, amountKopecks) {
      const month = get().month
      const { error } = await supabase.rpc('save_category_limit', { p_entity: id, p_month: month, p_amount: amountKopecks })
      if (error) return fail(error)
      if (Object.hasOwn(get().monthlyBudget.next_limits, id)) {
        const next = await supabase.rpc('save_category_limit', { p_entity: id, p_month: nextMonth(month), p_amount: amountKopecks })
        if (next.error) return fail(next.error)
      }
      await get().loadMonthlyBudget()
      get().bumpTx()
      return true
    },

    async loadMembers() {
      const hid = get().household?.id
      if (!hid) return
      const { data, error } = await supabase
        .from('household_members')
        .select('household_id, user_id, display_name')
        .eq('household_id', hid)
      if (!error) set({ members: data as Member[] })
    },

    showToast(message) {
      set({ toast: message })
    },
    clearToast() {
      set({ toast: null })
    },

    async createEntity(input) {
      const { household, entities } = get()
      if (!household) return null
      const position =
        Math.max(-1, ...Object.values(entities).filter((e) => e.kind === input.kind).map((e) => e.position)) + 1
      const { data, error } = await supabase
        .from('entities')
        .insert({ ...input, household_id: household.id, position })
        .select('*')
        .single()
      if (error) {
        fail(error)
        return null
      }
      get().upsertEntityLocal(data as Entity)
      return data as Entity
    },

    async updateEntity(id, patch) {
      const prev = get().entities[id]
      if (!prev) return false
      get().upsertEntityLocal({ ...prev, ...patch })
      const fields = { ...patch }
      if (prev.kind === 'expense') delete fields.plan_kopecks
      const { error } = await supabase.from('entities').update(fields).eq('id', id)
      if (error) {
        get().upsertEntityLocal(prev)
        return fail(error)
      }
      if (prev.kind === 'expense' && Object.hasOwn(patch, 'plan_kopecks')) {
        const saved = await supabase.rpc('save_category_limit', { p_entity: id, p_month: monthStart(), p_amount: patch.plan_kopecks })
        if (saved.error) { await get().loadAll(); return fail(saved.error) }
        await get().loadMonthlyBudget()
      }
      get().upsertEntityLocal({ ...prev, ...fields })
      return true
    },

    async reorder(ids) {
      const before = ids.map((id) => get().entities[id]).filter((e): e is Entity => Boolean(e))
      if (before.every((e, i) => e.position === i)) return true
      const withPositions = (list: Entity[], pos: (e: Entity, i: number) => number) =>
        set({ entities: { ...get().entities, ...Object.fromEntries(list.map((e, i) => [e.id, { ...get().entities[e.id], position: pos(e, i) }])) } })
      withPositions(before, (_, i) => i)
      const { error } = await supabase.rpc('reorder_entities', { p_ids: ids })
      if (error) {
        withPositions(before, (e) => e.position)
        return fail(error)
      }
      return true
    },

    async addTransaction(input) {
      const { household, month } = get()
      if (!household) return false
      const apply = (sign: 1 | -1) =>
        set({ totals: applyTransaction(get().totals, get().entities, input, month, sign) })
      apply(1)
      const { error } = await supabase.from('transactions').insert({ ...input, id: crypto.randomUUID(), household_id: household.id })
      if (error) {
        apply(-1)
        return fail(error)
      }
      get().bumpTx()
      void get().refreshTotals()
      return true
    },

    async updateTransaction(old, patch) {
      const { entities, month } = get()
      const next = { ...old, ...patch }
      const swap = (a: Transaction, b: Transaction) =>
        set({ totals: applyTransaction(applyTransaction(get().totals, entities, a, month, -1), entities, b, month) })
      swap(old, next)
      const { error } = await supabase.from('transactions').update(patch).eq('id', old.id)
      if (error) {
        swap(next, old)
        return fail(error)
      }
      get().bumpTx()
      void get().refreshTotals()
      return true
    },

    async deleteTransaction(tx) {
      const { month } = get()
      const apply = (sign: 1 | -1) =>
        set({ totals: applyTransaction(get().totals, get().entities, tx, month, sign) })
      apply(-1)
      const { error } = await supabase.from('transactions').delete().eq('id', tx.id)
      if (error) {
        apply(1)
        return fail(error)
      }
      get().bumpTx()
      void get().refreshTotals()
      return true
    },

    async fetchTransactions(entityId) {
      const page = await readThroughDay(0, 50, async (offset, size) => {
        const { data, error } = await supabase
          .from('transactions')
          .select(TX_COLUMNS)
          .or(`from_id.eq.${entityId},to_id.eq.${entityId}`)
          .order('occurred_at', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset + size - 1)
        if (error) {
          fail(error)
          return null
        }
        return data as Transaction[]
      })
      return page?.rows ?? []
    },

    async fetchFeed(offset, limit) {
      return readThroughDay(offset, limit, async (start, size) => {
        const { data, error } = await supabase
          .from('transactions')
          .select(TX_COLUMNS)
          .order('occurred_at', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(start, start + size - 1)
        if (error) {
          fail(error)
          return null
        }
        return data as Transaction[]
      })
    },

    async fetchPulseReport(month, months = 6) {
      const { data, error } = await supabase.rpc('pulse_report', { p_month: month, p_months: months })
      if (error) {
        fail(error)
        return null
      }
      const raw = (data ?? {}) as Partial<PulseReportData>
      return {
        months: Array.isArray(raw.months) ? raw.months : [],
        earliest_month: raw.earliest_month ?? null,
        spending: Array.isArray(raw.spending)
          ? raw.spending.map((r) => ({ ...r, amount_kopecks: Number(r.amount_kopecks) }))
          : [],
        plans: raw.plans ?? {},
      }
    },

    upsertEntityLocal(entity) {
      set({ entities: { ...get().entities, [entity.id]: entity } })
    },
    removeEntityLocal(id) {
      const { [id]: _removed, ...rest } = get().entities
      set({ entities: rest })
    },
    bumpTx() {
      set({ txVersion: get().txVersion + 1 })
    },
  }
})

function toTotals(rows: unknown): Totals {
  return Object.fromEntries(
    ((rows ?? []) as { entity_id: string; total_kopecks: number }[]).map((r) => [r.entity_id, Number(r.total_kopecks)]),
  )
}

/** Entities of one kind, visible on the board, in display order. */
export function selectKind(entities: Record<string, Entity>, kind: EntityKind): Entity[] {
  return Object.values(entities)
    .filter((e) => e.kind === kind && !e.archived)
    .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at))
}
