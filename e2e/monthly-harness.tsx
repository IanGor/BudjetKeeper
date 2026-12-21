// Isolated UI fixture; never part of the production entry point.
import { createRoot } from 'react-dom/client'
import { Board } from '../src/components/Board'
import { emptyMonthlyBudget } from '../src/lib/monthlyBudget'
import { monthStart } from '../src/lib/totals'
import { useBudget } from '../src/store/budget'
import '../src/styles.css'

const entities = [
  ['source1', 'Зарплатный счёт', 'account', true, null],
  ['source2', 'Второй счёт', 'account', true, null],
  ['regularLow', 'Красота', 'account', true, null],
  ['regularHigh', 'Следующий месяц', 'account', true, null],
  ['cushionLow', 'Подушка', 'account', false, null],
  ['cushionHigh', 'Вклад', 'account', false, null],
  ['food', 'Продукты', 'expense', true, 20000],
  ['travel', 'Транспорт', 'expense', true, 10000],
].map(([id, name, kind, in_balance, plan_kopecks], position) => ({
  id: id as string,
  name: name as string,
  kind: kind as 'account' | 'expense',
  in_balance: in_balance as boolean,
  plan_kopecks: plan_kopecks as number | null,
  default_account_id: null,
  position,
  household_id: 'household',
  archived: false,
  icon: 'wallet',
  color: '#3a86f0',
  created_at: `2026-01-01T00:00:0${position}Z`,
}))

useBudget.setState({
  status: 'ready',
  userId: 'user',
  month: monthStart(),
  entities: Object.fromEntries(entities.map((e) => [e.id, e])),
  totals: {
    source1: 100000,
    source2: 50000,
    regularLow: 1000,
    regularHigh: 0,
    cushionLow: 20000,
    cushionHigh: 90000,
  },
  monthlyBudget: {
    ...emptyMonthlyBudget(),
    last_allocations: {
      regularHigh: 70000,
      regularLow: 10000,
      cushionLow: 99900,
    },
  },
  subscriptions: [
    {
      id: 'sub-1',
      household_id: 'household',
      name: 'VPS',
      amount_kopecks: 270000,
      period: 'month',
      active: true,
      position: 0,
      created_at: '2026-01-01T00:00:00Z',
    },
  ],
  household: {
    id: 'household',
    name: 'Семья',
    distribution_source_id: 'source1',
    distribution_source_ids: ['source1'],
    max_members: 2,
    invite_code: 'TEST',
  },
  members: [],
  loadAll: async () => {},
})

createRoot(document.getElementById('root')!).render(<Board />)
