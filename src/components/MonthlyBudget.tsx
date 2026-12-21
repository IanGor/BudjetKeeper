import { Check, ChevronDown, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useOnline } from '../hooks/useOnline'
import { formatRub } from '../lib/money'
import {
  budgetEvent,
  multiDistributionSummary,
  parsePlanAmount,
  sortDistributionTargets,
  subscriptionMonthlyKopecks,
  subscriptionsTotals,
} from '../lib/monthlyBudget'
import { todayISO } from '../lib/totals'
import type { Subscription } from '../lib/types'
import { selectKind, useBudget } from '../store/budget'
import { Orb } from './Coin'
import { EntityEditor } from './EntitySheet'
import { Sheet } from './Sheet'

interface PendingDistribution {
  id: string
  sources: string[]
  allocations: Record<string, number>
  date: string
}

function readPending(key: string): PendingDistribution | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<PendingDistribution> | null
    if (!raw || typeof raw.id !== 'string' || !Array.isArray(raw.sources) || !raw.allocations || typeof raw.date !== 'string') {
      return null
    }
    return raw as PendingDistribution
  } catch {
    return null
  }
}

function toInput(kopecks: number): string {
  if (!kopecks || kopecks <= 0) return ''
  return String(Math.round(kopecks) / 100)
}

export function MonthlyBudget({ onClose }: { onClose(): void }) {
  const [tab, setTab] = useState<'distribute' | 'subs'>('distribute')
  const [busy, setBusy] = useState(false)

  return (
    <Sheet className="monthly-budget" title="План на месяц" dismissDisabled={busy} onClose={onClose}>
      <div className="segmented plan-tabs" role="tablist" aria-label="План на месяц">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'distribute'}
          className={tab === 'distribute' ? 'on' : ''}
          onClick={() => setTab('distribute')}
        >
          Распределение
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'subs'}
          className={tab === 'subs' ? 'on' : ''}
          onClick={() => setTab('subs')}
        >
          Подписки
        </button>
      </div>

      {tab === 'distribute'
        ? <DistributeTab onClose={onClose} busy={busy} setBusy={setBusy} />
        : <SubscriptionsTab busy={busy} />}
    </Sheet>
  )
}

function DistributeTab({
  onClose,
  busy,
  setBusy,
}: {
  onClose(): void
  busy: boolean
  setBusy(v: boolean): void
}) {
  const household = useBudget((s) => s.household)!
  const entities = useBudget((s) => s.entities)
  const totals = useBudget((s) => s.totals)
  const month = useBudget((s) => s.month)
  const lastAllocations = useBudget((s) => s.monthlyBudget.last_allocations)
  const setDistributionSources = useBudget((s) => s.setDistributionSources)
  const showToast = useBudget((s) => s.showToast)
  const online = useOnline()

  const accounts = useMemo(() => selectKind(entities, 'account'), [entities])
  const pendingKey = `bk.distribution.${household.id}`
  const [pending, setPending] = useState<PendingDistribution | null>(() => readPending(pendingKey))

  const savedSources = useMemo(() => {
    const raw = household.distribution_source_ids?.length
      ? household.distribution_source_ids
      : household.distribution_source_id ? [household.distribution_source_id] : []
    return raw.filter((id) => entities[id]?.kind === 'account' && !entities[id].archived)
  }, [household.distribution_source_ids, household.distribution_source_id, entities])

  const sourceIds = pending ? pending.sources : savedSources
  const sourceSet = useMemo(() => new Set(sourceIds), [sourceIds])

  const [overrides, setOverrides] = useState<Record<string, string>>(() =>
    pending ? Object.fromEntries(Object.entries(pending.allocations).map(([id, v]) => [id, toInput(v)])) : {},
  )
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [addingAccount, setAddingAccount] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!dropdownOpen) return
    const onDown = (e: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setDropdownOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setDropdownOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [dropdownOpen])

  const targets = useMemo(
    () => sortDistributionTargets(accounts, sourceIds, lastAllocations, totals),
    [accounts, sourceIds, lastAllocations, totals],
  )

  const selectedSources = useMemo(
    () => sourceIds.map((id) => entities[id]).filter((e): e is typeof accounts[number] => Boolean(e)),
    [sourceIds, entities],
  )

  const rowValues = useMemo(() => {
    const texts: Record<string, string> = {}
    const parsed: Record<string, number | null> = {}
    for (const acc of targets) {
      const def = lastAllocations[acc.id] ?? 0
      const text = Object.hasOwn(overrides, acc.id)
        ? overrides[acc.id]
        : pending ? '' : toInput(def)
      texts[acc.id] = text
      parsed[acc.id] = parsePlanAmount(text)
    }
    return { texts, parsed }
  }, [targets, lastAllocations, overrides, pending])

  const invalid = Object.values(rowValues.parsed).some((v) => v === null)
  const numericAllocations = useMemo(
    () => Object.fromEntries(Object.entries(rowValues.parsed).map(([id, v]) => [id, v ?? 0])),
    [rowValues.parsed],
  )
  const { available, allocated, remainder } = useMemo(
    () => multiDistributionSummary(sourceIds, totals, numericAllocations),
    [sourceIds, totals, numericAllocations],
  )

  const toggleSource = (id: string) => {
    if (pending || busy || !online) return
    const next = sourceSet.has(id) ? sourceIds.filter((x) => x !== id) : [...sourceIds, id]
    void setDistributionSources(next)
    setOverrides((prev) => {
      if (!Object.hasOwn(prev, id)) return prev
      const copy = { ...prev }
      delete copy[id]
      return copy
    })
  }

  const triggerText = selectedSources.length === 0
    ? 'Выбрать счета-источники'
    : selectedSources.map((a) => a.name).join(', ')

  const canConfirm = Boolean(online && !busy && (pending || (sourceIds.length > 0 && !invalid && allocated > 0 && remainder >= 0)))

  const confirm = async () => {
    if (saving.current || !canConfirm) return
    saving.current = true
    setBusy(true)
    setError('')
    const allocations = Object.fromEntries(
      Object.entries(numericAllocations).filter(([, amount]) => amount > 0),
    )
    const request: PendingDistribution = pending ?? {
      id: crypto.randomUUID(),
      sources: sourceIds,
      allocations,
      date: todayISO(),
    }
    try {
      if (!pending) budgetEvent('distribution_started', { month })
      localStorage.setItem(pendingKey, JSON.stringify(request))
      setPending(request)
      const result = await useBudget.getState().distributeMulti(request.id, request.sources, request.allocations, request.date)
      if (result && 'id' in result) {
        localStorage.removeItem(pendingKey)
        setPending(null)
        budgetEvent('distribution_confirmed', { month: result.month })
        showToast(`Распределено ${formatRub(Object.values(request.allocations).reduce((s, v) => s + v, 0))}`)
        onClose()
      } else if (result?.rejected) {
        localStorage.removeItem(pendingKey)
        setPending(null)
        setError('Распределение отклонено. Проверьте остатки и суммы.')
      } else {
        setError('Не удалось подтвердить результат. Повторите запрос: переводы не создадутся дважды.')
      }
    } catch {
      setError('Не удалось подтвердить запрос. Проверьте связь и повторите.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <div className="plan-dropdown" ref={dropdownRef}>
        <button
          type="button"
          className={`plan-dropdown-trigger${dropdownOpen ? ' open' : ''}`}
          aria-label="Счета-источники"
          aria-expanded={dropdownOpen}
          aria-haspopup="listbox"
          disabled={busy || Boolean(pending)}
          onClick={() => setDropdownOpen((v) => !v)}
        >
          <span className="plan-dropdown-text">{triggerText}</span>
          <span className="plan-dropdown-sum num">{formatRub(available)}</span>
          <ChevronDown size={16} className={`plan-dropdown-chev${dropdownOpen ? ' open' : ''}`} />
        </button>

        {dropdownOpen && (
          <div className="plan-dropdown-menu" role="listbox" aria-multiselectable="true">
            {accounts.map((acc) => {
              const on = sourceSet.has(acc.id)
              const bal = totals[acc.id] ?? 0
              return (
                <button
                  key={acc.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`plan-dropdown-item${on ? ' on' : ''}`}
                  onClick={() => toggleSource(acc.id)}
                >
                  <Orb entity={acc} />
                  <span className="plan-dropdown-item-name">{acc.name}</span>
                  <span className={`plan-dropdown-item-bal num${bal < 0 ? ' neg' : ''}`}>{formatRub(bal)}</span>
                  <span className={`plan-check${on ? ' on' : ''}`}>
                    {on && <Check size={13} strokeWidth={2.8} />}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="plan-summary" aria-live="polite">
        <span>Не распределено</span>
        <strong className={`num${remainder < 0 ? ' error' : remainder === 0 && available > 0 ? ' ok' : ''}`}>
          {formatRub(remainder)}
        </strong>
      </div>

      <fieldset disabled={busy || Boolean(pending)} className="budget-fields">
        <div className="plan-list">
          {targets.map((acc) => {
            const text = rowValues.texts[acc.id] ?? ''
            const parsed = rowValues.parsed[acc.id]
            const current = parsed ?? 0
            const prev = lastAllocations[acc.id] ?? 0
            const showPrev = prev > 0 && current !== prev
            const showRest = !invalid && remainder > 0

            return (
              <div className="plan-row" data-account-id={acc.id} key={acc.id}>
                <div className="plan-row-main">
                  <Orb entity={acc} />
                  <span className="plan-row-meta">
                    <span className="plan-row-name">{acc.name}</span>
                    <span className="plan-row-bal num">{formatRub(totals[acc.id] ?? 0)}</span>
                  </span>
                  <div className="plan-input-group">
                    <input
                      className={`input num${parsed === null ? ' invalid' : ''}`}
                      inputMode="decimal"
                      placeholder="0"
                      aria-label={`Перевод на ${acc.name}`}
                      value={text}
                      aria-invalid={parsed === null}
                      onChange={(e) => setOverrides((prevMap) => ({ ...prevMap, [acc.id]: e.target.value }))}
                      onBlur={() => {
                        if (parsed !== null && text.includes('+')) {
                          setOverrides((prevMap) => ({ ...prevMap, [acc.id]: toInput(parsed) }))
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="plan-clear-btn"
                      aria-label={`Сбросить ${acc.name}`}
                      disabled={!text}
                      onClick={() => setOverrides((prevMap) => ({ ...prevMap, [acc.id]: '' }))}
                    >
                      <X size={14} strokeWidth={2.4} />
                    </button>
                  </div>
                </div>
                {(showPrev || showRest) && (
                  <div className="plan-row-links">
                    {showPrev && (
                      <button
                        type="button"
                        className="plan-pill num"
                        aria-label={`Как в прошлом для ${acc.name}`}
                        onClick={() => setOverrides((prevMap) => ({ ...prevMap, [acc.id]: toInput(prev) }))}
                      >
                        {formatRub(prev)}
                      </button>
                    )}
                    {showRest && (
                      <button
                        type="button"
                        className="plan-pill"
                        aria-label={`Добавить остаток на ${acc.name}`}
                        onClick={() => setOverrides((prevMap) => ({ ...prevMap, [acc.id]: toInput(current + remainder) }))}
                      >
                        + остаток
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </fieldset>

      <button
        type="button"
        className="plan-add-btn"
        disabled={busy || Boolean(pending)}
        onClick={() => setAddingAccount(true)}
      >
        <Plus size={16} strokeWidth={2.2} />
        Новый счёт
      </button>

      {invalid && <p className="error">Проверьте суммы</p>}
      {!invalid && !pending && remainder < 0 && <p className="error">Сумма больше доступной</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="btn-row">
        <button type="button" className="btn" disabled={!canConfirm} onClick={() => void confirm()}>
          {busy ? 'Подтверждение...' : pending ? 'Повторить подтверждение' : 'Распределить'}
        </button>
      </div>

      {addingAccount && <EntityEditor kind="account" onClose={() => setAddingAccount(false)} />}
    </>
  )
}

function SubscriptionsTab({ busy }: { busy: boolean }) {
  const subscriptions = useBudget((s) => s.subscriptions)
  const updateSubscription = useBudget((s) => s.updateSubscription)
  const online = useOnline()
  const [editing, setEditing] = useState<Subscription | 'new' | null>(null)

  const { monthlyKopecks, yearlyKopecks } = useMemo(() => subscriptionsTotals(subscriptions), [subscriptions])

  return (
    <>
      <div className="sub-summary">
        <div>
          <div className="sub-summary-label">Итого в месяц</div>
          <div className="sub-summary-total num">{formatRub(monthlyKopecks)}</div>
        </div>
        <div className="sub-summary-year num">{formatRub(yearlyKopecks)} / год</div>
      </div>

      <div className="plan-list">
        {subscriptions.map((sub) => {
          const isYear = sub.period === 'year'
          const monthly = subscriptionMonthlyKopecks(sub)
          return (
            <div className={`sub-row${sub.active ? '' : ' paused'}`} key={sub.id}>
              <button type="button" className="sub-row-main" onClick={() => setEditing(sub)} disabled={busy}>
                <span className="sub-row-name">{sub.name}</span>
                {isYear && <span className="sub-row-sub num">{formatRub(sub.amount_kopecks)} / год</span>}
              </button>
              <button type="button" className="sub-row-amt num" onClick={() => setEditing(sub)} disabled={busy}>
                {formatRub(monthly)}
              </button>
              <input
                type="checkbox"
                role="switch"
                className="switch"
                checked={sub.active}
                disabled={!online || busy}
                aria-label={sub.name}
                onChange={(e) => void updateSubscription(sub.id, { active: e.target.checked })}
              />
            </div>
          )
        })}
      </div>

      <button type="button" className="plan-add-btn" disabled={!online || busy} onClick={() => setEditing('new')}>
        <Plus size={16} strokeWidth={2.2} />
        Добавить подписку
      </button>

      {editing && (
        <SubscriptionSheet item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

function SubscriptionSheet({ item, onClose }: { item?: Subscription; onClose(): void }) {
  const createSubscription = useBudget((s) => s.createSubscription)
  const updateSubscription = useBudget((s) => s.updateSubscription)
  const deleteSubscription = useBudget((s) => s.deleteSubscription)
  const online = useOnline()

  const [name, setName] = useState(item?.name ?? '')
  const [amount, setAmount] = useState(item ? toInput(item.amount_kopecks) : '')
  const [period, setPeriod] = useState<'month' | 'year'>(item?.period ?? 'month')
  const [active, setActive] = useState(item?.active ?? true)
  const [saving, setSaving] = useState(false)

  const parsed = parsePlanAmount(amount)
  const valid = name.trim().length > 0 && parsed !== null && parsed > 0

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!valid || saving || !online || parsed === null) return
    setSaving(true)
    const ok = item
      ? await updateSubscription(item.id, { name: name.trim(), amount_kopecks: parsed, period, active })
      : Boolean(await createSubscription({ name: name.trim(), amount_kopecks: parsed, period, active }))
    setSaving(false)
    if (ok) onClose()
  }

  const remove = async () => {
    if (!item || saving || !online) return
    setSaving(true)
    const ok = await deleteSubscription(item.id)
    setSaving(false)
    if (ok) onClose()
  }

  return (
    <Sheet title={item ? 'Подписка' : 'Новая подписка'} dismissDisabled={saving} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Название</span>
          <input className="input" maxLength={60} value={name} autoFocus={!item} onChange={(e) => setName(e.target.value)} />
        </label>

        <label className="field">
          <span>Сумма, ₽</span>
          <input className="input num" inputMode="decimal" value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} />
          {parsed === null && <span className="error">Проверьте сумму</span>}
        </label>

        <div className="field">
          <span>Период</span>
          <div className="segmented" role="radiogroup" aria-label="Период">
            <button type="button" role="radio" aria-checked={period === 'month'} className={period === 'month' ? 'on' : ''} onClick={() => setPeriod('month')}>
              Раз в месяц
            </button>
            <button type="button" role="radio" aria-checked={period === 'year'} className={period === 'year' ? 'on' : ''} onClick={() => setPeriod('year')}>
              Раз в год
            </button>
          </div>
          {period === 'year' && parsed !== null && parsed > 0 && (
            <div className="sub-preview num">{formatRub(Math.round(parsed / 12))} / мес</div>
          )}
        </div>

        <label className="switch-row">
          <span className="main">
            <span>Активна</span>
          </span>
          <input type="checkbox" role="switch" className="switch" checked={active} onChange={(e) => setActive(e.target.checked)} />
        </label>

        <div className="btn-row">
          <button type="submit" className="btn" disabled={!valid || saving || !online}>
            {item ? 'Сохранить' : 'Добавить'}
          </button>
        </div>

        {item && (
          <div className="btn-row">
            <button type="button" className="btn danger" disabled={saving || !online} onClick={() => void remove()}>
              <Trash2 size={16} /> Удалить
            </button>
          </div>
        )}
      </form>
    </Sheet>
  )
}
