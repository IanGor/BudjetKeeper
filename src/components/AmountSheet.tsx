import { ArrowLeftRight, Delete } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useOnline } from '../hooks/useOnline'
import { hasOperator, kopecksToInput, pressKey, type Key } from '../lib/keypad'
import { evalExpression, formatRub, MAX_KOPECKS } from '../lib/money'
import { celebrateDrop } from '../lib/celebrate'
import { canFlow, flowLabel } from '../lib/rules'
import { adjustmentFor, todayISO } from '../lib/totals'
import type { Entity, EntityKind, Transaction } from '../lib/types'
import { selectKind, useBudget } from '../store/budget'
import { Orb } from './Coin'
import { DateField } from './DateField'
import { Sheet } from './Sheet'

type FlowKind = 'expense' | 'transfer' | 'income'

function flowKinds(kind: FlowKind): [EntityKind, EntityKind] {
  if (kind === 'income') return ['income', 'account']
  if (kind === 'transfer') return ['account', 'account']
  return ['account', 'expense']
}

interface Props {
  /** null on one side = balance adjustment; optional when freeFlow is true */
  from?: Entity | null
  to?: Entity | null
  /** existing transaction when editing */
  tx?: Transaction
  /** "set balance" mode: the entered value is the account's new balance */
  balance?: { account: Entity; current: number }
  /** initial occurred_at date (YYYY-MM-DD) when creating a new operation */
  initialDate?: string
  /** allows picking Расход / Перевод / Доход directly inside the sheet */
  freeFlow?: boolean
  onClose(): void
}

const KEYS: Key[] = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '.', '0', 'back', '+']
const KEYBOARD: Record<string, Key> = { '.': '.', ',': '.', '+': '+', '-': '−', '*': '×', '/': '÷', Backspace: 'back' }
const ADJUSTMENT = 'Корректировка'

function SidePicker({
  label,
  value,
  options,
  amount,
  onChange,
}: {
  label: string
  value: string
  options: Entity[]
  amount?: number
  onChange(id: string): void
}) {
  const id = useId()
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {amount !== undefined && (
          <span className={`field-amt num${amount < 0 ? ' neg' : ''}`}>{formatRub(amount)}</span>
        )}
      </div>
      <select id={id} className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </select>
    </div>
  )
}

export function AmountSheet({ from: fromProp = null, to: toProp = null, tx, balance, initialDate, freeFlow = false, onClose }: Props) {
  const entities = useBudget((s) => s.entities)
  const totals = useBudget((s) => s.totals)
  const incomes = selectKind(entities, 'income')
  const accounts = selectKind(entities, 'account')
  const expenses = selectKind(entities, 'expense')
  const canExpense = accounts.length > 0 && expenses.length > 0
  const canTransfer = accounts.length >= 2
  const canIncome = incomes.length > 0 && accounts.length > 0

  const defaultFlow = (): FlowKind => (canExpense ? 'expense' : canTransfer ? 'transfer' : 'income')
  const initialFlow = defaultFlow()

  const pickPair = (kind: FlowKind, prevFrom?: string | null, prevTo?: string | null): [string | null, string | null] => {
    if (kind === 'expense') {
      const f = accounts.some((a) => a.id === prevFrom) ? prevFrom! : (accounts[0]?.id ?? null)
      const t = expenses.some((e) => e.id === prevTo) ? prevTo! : (expenses[0]?.id ?? null)
      return [f, t]
    }
    if (kind === 'transfer') {
      const f = accounts.some((a) => a.id === prevFrom) ? prevFrom! : (accounts[0]?.id ?? null)
      const t =
        accounts.some((a) => a.id === prevTo && a.id !== f)
          ? prevTo!
          : (accounts.find((a) => a.id !== f)?.id ?? null)
      return [f, t]
    }
    const f = incomes[0]?.id ?? null
    const t = accounts.some((a) => a.id === prevFrom) ? prevFrom! : accounts.some((a) => a.id === prevTo) ? prevTo! : (accounts[0]?.id ?? null)
    return [f, t]
  }

  const [flowKind, setFlowKind] = useState<FlowKind>(initialFlow)
  const [expr, setExpr] = useState(tx ? kopecksToInput(tx.amount_kopecks) : '')
  const [date, setDate] = useState(tx?.occurred_at ?? initialDate ?? todayISO())
  const [comment, setComment] = useState(tx?.comment ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Keep the selected endpoints in the draft, alongside the amount, date and comment.
  const [initFrom, initTo] = freeFlow && !tx && !balance ? pickPair(initialFlow) : [fromProp?.id ?? null, toProp?.id ?? null]
  const [fromId, setFromId] = useState<string | null>(initFrom)
  const [toId, setToId] = useState<string | null>(initTo)
  const from = (fromId && entities[fromId]) || null
  const to = (toId && entities[toId]) || null
  const [expectedFrom, expectedTo] = freeFlow && !tx && !balance ? flowKinds(flowKind) : [fromProp?.kind ?? 'account', toProp?.kind ?? 'account']
  const sourceBalance = !tx && !balance && from?.kind === 'account' ? (totals[from.id] ?? 0) : 0
  const canTakeAll = sourceBalance > 0 && sourceBalance <= MAX_KOPECKS
  const online = useOnline()
  const addTransaction = useBudget((s) => s.addTransaction)
  const updateTransaction = useBudget((s) => s.updateTransaction)
  const deleteTransaction = useBudget((s) => s.deleteTransaction)

  const switchFlow = (next: FlowKind) => {
    setFlowKind(next)
    const [nf, nt] = pickPair(next, fromId, toId)
    setFromId(nf)
    setToId(nt)
  }

  const amount = evalExpression(expr)
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(date)
  const delta = balance && amount !== null ? amount - balance.current : 0
  const moved = fromId !== (fromProp?.id ?? null) || toId !== (toProp?.id ?? null)
  const isTransfer = from?.kind === 'account' && to?.kind === 'account'
  const validSides = from && to
    ? from.id !== to.id && from.kind === expectedFrom && to.kind === expectedTo && canFlow(from.kind, to.kind)
    : Boolean(tx && (from ?? to)?.kind === 'account' && (!fromId || !toId))
  const valid =
    dateOk && amount !== null && amount <= MAX_KOPECKS && (balance ? delta !== 0 : amount > 0 && validSides)

  const isAdjustment = !freeFlow && !balance && (from === null || to === null)
  const account = balance?.account ?? (isAdjustment ? (from ?? to) : null)
  const title = balance
    ? 'Баланс счёта'
    : isAdjustment
      ? ADJUSTMENT
      : freeFlow
        ? flowLabel(expectedFrom, expectedTo)
        : flowLabel(from!.kind, to!.kind)

  // Keep each picker in its original section, even when editing a saved operation.
  const pick = (side: 'from' | 'to') => {
    const current = side === 'from' ? fromId : toId
    const opposite = side === 'from' ? toId : fromId
    const kind = side === 'from' ? expectedFrom : expectedTo
    return Object.values(entities).filter(
      (e) => e.id === current || (!e.archived && e.id !== opposite && e.kind === kind),
    )
  }

  // Totals are updated optimistically by the store, so the sheet closes at once;
  // a failed write is rolled back there and reported with a toast.
  const submit = () => {
    if (!valid || !online || amount === null) return
    const note = comment.trim() || null
    if (balance) {
      const adj = adjustmentFor(balance.account.id, balance.current, amount)
      if (adj) void addTransaction({ ...adj, occurred_at: date, comment: note ?? ADJUSTMENT })
    } else if (tx) {
      void updateTransaction(tx, { amount_kopecks: amount, occurred_at: date, comment: note, ...(moved && { from_id: fromId, to_id: toId }) })
    } else {
      if (to!.kind === 'expense') celebrateDrop(to!.id)
      void addTransaction({ from_id: from!.id, to_id: to!.id, amount_kopecks: amount, occurred_at: date, comment: note })
    }
    onClose()
  }

  const remove = () => {
    if (!tx) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    void deleteTransaction(tx)
    onClose()
  }

  // physical keyboard (iPad keyboard, desktop)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.closest('.date-block, .flow-swap, .all-amount-btn'))) return
      if (e.key === 'Enter') {
        e.preventDefault()
        submit()
        return
      }
      const key = /^\d$/.test(e.key) ? (e.key as Key) : KEYBOARD[e.key]
      if (key) {
        e.preventDefault()
        setExpr((x) => pressKey(x, key))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <Sheet title={title} subtitle={tx ? 'Изменение операции' : undefined} onClose={onClose}>
      {freeFlow && !tx && !balance && (
        <div className="segmented" role="tablist" aria-label="Тип операции">
          <button type="button" role="tab" aria-selected={flowKind === 'expense'} className={flowKind === 'expense' ? 'on' : ''} disabled={!canExpense} onClick={() => switchFlow('expense')}>
            Расход
          </button>
          <button type="button" role="tab" aria-selected={flowKind === 'transfer'} className={flowKind === 'transfer' ? 'on' : ''} disabled={!canTransfer} onClick={() => switchFlow('transfer')}>
            Перевод
          </button>
          <button type="button" role="tab" aria-selected={flowKind === 'income'} className={flowKind === 'income' ? 'on' : ''} disabled={!canIncome} onClick={() => switchFlow('income')}>
            Доход
          </button>
        </div>
      )}
      {tx && isAdjustment ? (
        <SidePicker
          label="Счёт"
          value={(fromId ?? toId)!}
          options={pick(fromId ? 'from' : 'to')}
          amount={totals[(fromId ?? toId)!] ?? 0}
          onChange={fromId ? setFromId : setToId}
        />
      ) : !balance && from && to ? (
        <div className="inline">
          <SidePicker label="Откуда" value={from.id} options={pick('from')} amount={totals[from.id] ?? 0} onChange={setFromId} />
          {isTransfer && !from.archived && !to.archived && (
            <button
              type="button"
              className="input flow-swap"
              aria-label="Поменять местами"
              onClick={() => { setFromId(to.id); setToId(from.id) }}
            >
              <ArrowLeftRight size={18} aria-hidden="true" />
            </button>
          )}
          <SidePicker label="Куда" value={to.id} options={pick('to')} amount={totals[to.id] ?? 0} onChange={setToId} />
        </div>
      ) : account ? (
        <div className="flow">
          <div className="side">
            <Orb entity={account} />
            <span>{account.name}</span>
          </div>
          <div className="flow-note">
            {balance ? (
              <>
                <span>Сейчас</span>
                <strong className="num">{formatRub(balance.current)}</strong>
              </>
            ) : (
              <>
                <span>Корректировка</span>
                <strong>{to ? 'увеличение' : 'уменьшение'}</strong>
              </>
            )}
          </div>
        </div>
      ) : null}

      <div className="display num" aria-live="polite">
        <div className="display-top">
          {canTakeAll ? (
            <button
              type="button"
              className={`all-amount-btn${amount === sourceBalance ? ' on' : ''}`}
              onClick={() => setExpr(kopecksToInput(sourceBalance))}
            >
              Всё · {formatRub(sourceBalance)}
            </button>
          ) : (
            <span />
          )}
          <span className="expr">{hasOperator(expr) ? expr : balance ? 'Новый баланс' : ''}</span>
        </div>
        {amount !== null ? (
          <span className="value">{formatRub(amount)}</span>
        ) : (
          <span className="placeholder">{formatRub(balance ? balance.current : 0)}</span>
        )}
        {balance && amount !== null && (
          <span className={`delta${delta < 0 ? ' neg' : ''}`}>
            {delta === 0 ? 'Без изменений' : `${formatRub(delta, true)} будет записано как корректировка`}
          </span>
        )}
      </div>

      <DateField value={date} max={todayISO()} onChange={setDate}>
        <label className="field">
          <span>Комментарий</span>
          <input
            className="input"
            value={comment}
            maxLength={200}
            placeholder={balance || isAdjustment ? ADJUSTMENT : 'необязательно'}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </label>
      </DateField>

      <div className="keypad">
        {KEYS.map((k) => (
          <button
            key={k}
            type="button"
            className={`key${'+−×÷'.includes(k) ? ' op' : ''}`}
            onClick={() => setExpr((x) => pressKey(x, k))}
            aria-label={k === 'back' ? 'Стереть' : k}
          >
            {k === 'back' ? <Delete size={22} /> : k}
          </button>
        ))}
        <button type="button" className="key done" disabled={!valid || !online} onClick={submit}>
          {online ? 'Готово' : 'Нет связи'}
        </button>
      </div>

      {tx && (
        <div className="btn-row">
          <button type="button" className="btn danger" onClick={remove} disabled={!online}>
            {confirmDelete ? 'Точно удалить?' : 'Удалить операцию'}
          </button>
        </div>
      )}
    </Sheet>
  )
}
