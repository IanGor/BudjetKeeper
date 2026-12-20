import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatDateRu } from '../lib/calendar'
import { formatRub } from '../lib/money'
import { todayISO } from '../lib/totals'
import { groupTransactionDays } from '../lib/transactionDays'
import type { Entity, Transaction } from '../lib/types'

export function TransactionDays({ rows, entities, renderRow, onAddDay }: {
  rows: readonly Transaction[]
  entities: Record<string, Entity>
  renderRow(tx: Transaction): ReactNode
  onAddDay?(day: string): void
}) {
  const year = todayISO().slice(0, 4)
  return groupTransactionDays(rows, entities).map(({ day, items, total }) => {
    const label = formatDateRu(day)
    return (
      <section key={day} className="transaction-day">
        <div className="transaction-day-head">
          <div className="transaction-day-left">
            <h3><time dateTime={day}>{day.startsWith(year) ? label.slice(0, -5) : label}</time></h3>
            {onAddDay && (
              <button
                type="button"
                className="day-add-btn"
                aria-label={`Добавить операцию за ${label}`}
                onClick={() => onAddDay(day)}
              >
                <Plus size={15} strokeWidth={2.5} />
              </button>
            )}
          </div>
          <span className="transaction-day-total">{formatRub(total, true)}</span>
        </div>
        {items.map(renderRow)}
      </section>
    )
  })
}
