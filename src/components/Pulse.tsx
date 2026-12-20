import { ChevronLeft, ChevronRight, Shield } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useOnline } from '../hooks/useOnline'
import { formatAmount, formatInt, formatRub, parseRub } from '../lib/money'
import { withMonthlyLimits } from '../lib/monthlyBudget'
import {
  categorySixMonths,
  formatCompactRub,
  formatMonthParts,
  shiftMonth,
  splitPercents,
  summarizePulseMonth,
  totalSixMonths,
  type PulseReportData,
} from '../lib/pulse'
import { useBudget } from '../store/budget'
import { Orb } from './Coin'
import { Sheet } from './Sheet'

const TAG_LIMIT = 3

function TwoColorLegend() {
  return (
    <div className="pulse-legend" aria-label="Обозначение цветов">
      <span className="pulse-legend-item">
        <span className="pulse-legend-dot regular" />
        Основные счета
      </span>
      <span className="pulse-legend-item">
        <span className="pulse-legend-shield">
          <Shield size={12} strokeWidth={2.2} />
        </span>
        Копилки
      </span>
    </div>
  )
}

function CategoryLegend({ primaryName }: { primaryName: string }) {
  return (
    <div className="pulse-legend" aria-label="Обозначение цветов">
      <span className="pulse-legend-item">
        <span className="pulse-legend-dot regular" />
        {primaryName}
      </span>
      <span className="pulse-legend-item">
        <span className="pulse-legend-dot other" />
        Другой счёт
      </span>
      <span className="pulse-legend-item">
        <span className="pulse-legend-shield">
          <Shield size={12} strokeWidth={2.2} />
        </span>
        Копилки
      </span>
    </div>
  )
}

export function Pulse({ currentMonth }: { currentMonth: string }) {
  const rawEntities = useBudget((s) => s.entities)
  const currentLimits = useBudget((s) => s.monthlyBudget.current_limits)
  const entities = useMemo(() => withMonthlyLimits(rawEntities, currentLimits), [rawEntities, currentLimits])
  const totals = useBudget((s) => s.totals)
  const txVersion = useBudget((s) => s.txVersion)
  const fetchPulseReport = useBudget((s) => s.fetchPulseReport)
  const saveCategoryPlan = useBudget((s) => s.saveCategoryPlan)
  const online = useOnline()

  const [selectedMonth, setSelectedMonth] = useState(currentMonth)
  const [recentData, setRecentData] = useState<PulseReportData | null>(null)
  const [olderData, setOlderData] = useState<PulseReportData | null>(null)
  const [recentLoading, setRecentLoading] = useState(true)
  const [recentFailed, setRecentFailed] = useState(false)
  const [olderFailed, setOlderFailed] = useState(false)
  const [expandedCats, setExpandedCats] = useState<Set<string>>(() => new Set())
  const [chartCatId, setChartCatId] = useState<string | null>(null)
  const [chartMonth, setChartMonth] = useState(currentMonth)
  const [totalSheetOpen, setTotalSheetOpen] = useState(false)
  const [totalSheetMonth, setTotalSheetMonth] = useState(currentMonth)
  const [planText, setPlanText] = useState('')
  const [planBusy, setPlanBusy] = useState(false)
  const [planSaved, setPlanSaved] = useState(false)

  const chartCatEntity = chartCatId ? entities[chartCatId] : undefined
  const chartCatLivePlan = chartCatEntity?.plan_kopecks ?? null

  useEffect(() => {
    setPlanText(chartCatLivePlan != null ? String(chartCatLivePlan / 100) : '')
    setPlanSaved(false)
  }, [chartCatId, chartCatLivePlan])

  useEffect(() => {
    if (!planSaved) return
    const t = window.setTimeout(() => setPlanSaved(false), 2000)
    return () => window.clearTimeout(t)
  }, [planSaved])

  // Follow rollover when the user was viewing a future month or right across midnight.
  useEffect(() => {
    setSelectedMonth((prev) => (prev > currentMonth ? currentMonth : prev))
  }, [currentMonth])

  // Always keep the unified 6-month window anchored at currentMonth.
  useEffect(() => {
    let alive = true
    setRecentFailed(false)
    void fetchPulseReport(currentMonth, 6).then((res) => {
      if (!alive) return
      if (res) setRecentData(res)
      else setRecentFailed(true)
      setRecentLoading(false)
    })
    return () => {
      alive = false
    }
  }, [currentMonth, txVersion, fetchPulseReport])

  const inRecent = Boolean(recentData?.months.includes(selectedMonth))

  // Fetch an older single month only when browsing beyond the 6-month recent window.
  useEffect(() => {
    if (!recentData || inRecent) {
      setOlderData(null)
      setOlderFailed(false)
      return
    }
    let alive = true
    setOlderFailed(false)
    void fetchPulseReport(selectedMonth, 1).then((res) => {
      if (!alive) return
      if (res) setOlderData(res)
      else setOlderFailed(true)
    })
    return () => {
      alive = false
    }
  }, [recentData, inRecent, selectedMonth, txVersion, fetchPulseReport])

  const monthData = inRecent ? recentData : olderData?.months.includes(selectedMonth) ? olderData : null

  const summary = useMemo(
    () => (monthData ? summarizePulseMonth(monthData, selectedMonth, entities, totals) : null),
    [monthData, selectedMonth, entities, totals],
  )

  const monthParts = formatMonthParts(selectedMonth)
  const prevMonth = shiftMonth(selectedMonth, -1)
  const nextMonth = shiftMonth(selectedMonth, 1)
  const canPrev = Boolean(recentData?.earliest_month && recentData.earliest_month < selectedMonth)
  const canNext = selectedMonth < currentMonth

  const toggleExpand = (id: string) => {
    setExpandedCats((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (recentLoading && !recentData) {
    return (
      <div className="pulse-scroll">
        <div className="empty">Загрузка…</div>
      </div>
    )
  }

  if (!recentData && recentFailed) {
    return (
      <div className="pulse-scroll">
        <div className="empty">Не удалось загрузить отчёт</div>
      </div>
    )
  }

  const initialChartMonth = recentData?.months.includes(selectedMonth) ? selectedMonth : currentMonth
  const pctPlan = summary && summary.planned > 0 ? Math.round((summary.spent / summary.planned) * 100) : 0
  const isOverPlan = Boolean(summary && summary.planned > 0 && summary.spent > summary.planned)
  const maxSum = summary ? Math.max(summary.planned, summary.spent, 1) : 1
  const pctElapsed = summary ? Math.round(summary.elapsed * 100) : 0
  const { regularPct, cushionPct } = summary
    ? splitPercents(summary.regularTotal, summary.cushionTotal)
    : { regularPct: 0, cushionPct: 0 }

  const catSeries = chartCatId && recentData ? categorySixMonths(recentData, chartCatId, entities) : []
  const chartCat = chartCatId ? entities[chartCatId] : undefined
  const chartCatPlan = (() => {
    if (!chartCatId || !recentData) return 0
    const limits = recentData.plans[chartMonth] ?? {}
    const raw = Object.hasOwn(limits, chartCatId) ? limits[chartCatId] : chartCat?.plan_kopecks
    return raw ?? 0
  })()
  const totalSeries = totalSheetOpen && recentData ? totalSixMonths(recentData, entities) : []

  return (
    <div className="pulse-scroll">
      <div className="pulse-month-nav">
        <button
          type="button"
          className="pulse-nav-btn"
          aria-label="Предыдущий месяц"
          disabled={!canPrev}
          onClick={() => setSelectedMonth(prevMonth)}
        >
          <ChevronLeft size={18} />
        </button>
        <div className="pulse-month-center">
          <div className="pulse-month-title">
            {monthParts.name} {monthParts.year}
          </div>
          <div className="pulse-month-sub num">
            {summary?.isCurrent
              ? `день ${summary.day} из ${summary.daysInMonth} · ${pctElapsed}% месяца`
              : 'закрытый месяц'}
          </div>
        </div>
        <button
          type="button"
          className="pulse-nav-btn"
          aria-label="Следующий месяц"
          disabled={!canNext}
          onClick={() => setSelectedMonth(nextMonth)}
        >
          <ChevronRight size={18} />
        </button>
      </div>

      {!summary ? (
        <div className="empty">{olderFailed ? 'Не удалось загрузить отчёт' : 'Загрузка…'}</div>
      ) : (
        <>
          <button
            type="button"
            className="pulse-summary"
            onClick={() => {
              setTotalSheetMonth(initialChartMonth)
              setTotalSheetOpen(true)
            }}
            aria-label="Все траты за 6 месяцев"
          >
            <div className="pulse-summary-top">
              <div className="pulse-summary-left">
                <div className="pulse-summary-label">Потрачено в {monthParts.prep}</div>
                <div className={`pulse-summary-total num${isOverPlan ? ' over' : ''}`}>
                  {formatRub(summary.spent)}
                </div>
              </div>
              <div className="pulse-summary-right">
                <span className="pulse-summary-cue">6 мес ›</span>
                {summary.planned > 0 ? (
                  <>
                    <span className={`pulse-summary-pct num${isOverPlan ? ' over' : ''}`}>
                      {pctPlan}% от плана
                    </span>
                    <span className="pulse-summary-plan num">план {formatRub(summary.planned)}</span>
                  </>
                ) : (
                  <span className="pulse-summary-plan">без плана</span>
                )}
              </div>
            </div>

            <div className="pulse-split-row num">
              <span className="pulse-split-item">
                <span className="pulse-split-label">
                  <span className="pulse-legend-dot regular" />
                  Основные счета
                </span>
                <strong>{formatRub(summary.regularTotal)}</strong>
              </span>
              <span className={`pulse-split-item${summary.cushionTotal > 0 ? ' cushion' : ''}`}>
                <span className="pulse-split-label">
                  <Shield size={12} strokeWidth={2.2} className="pulse-split-shield" />
                  Копилки
                </span>
                <strong>{formatRub(summary.cushionTotal)}</strong>
              </span>
            </div>

            <div className="pulse-summary-bar">
              <div className="pulse-bar-inner">
                <span
                  className="pulse-seg regular"
                  style={{ width: `${(summary.regularTotal / maxSum) * 100}%` }}
                />
                <span
                  className="pulse-seg cushion"
                  style={{ width: `${(summary.cushionTotal / maxSum) * 100}%` }}
                />
              </div>
              {isOverPlan && (
                <span
                  className="pulse-bar-plan-mark"
                  style={{ left: `${(summary.planned / maxSum) * 100}%` }}
                  aria-label="План 100%"
                />
              )}
              {summary.isCurrent && summary.planned > 0 && (
                <span
                  className="pulse-bar-today"
                  style={{ left: `${(Math.min(summary.planned * summary.elapsed, maxSum) / maxSum) * 100}%` }}
                />
              )}
            </div>

            <div className="pulse-bar-scale num">
              <span>
                {summary.spent > 0 ? `Основные ${regularPct}% · Копилки ${cushionPct}%` : 'Трат пока нет'}
              </span>
              {summary.planned > 0 && (
                <span>
                  {isOverPlan ? (
                    <>
                      План 100% · <strong className="over">Факт {pctPlan}%</strong>
                    </>
                  ) : (
                    <>
                      Факт {pctPlan}% · План 100%
                    </>
                  )}
                </span>
              )}
            </div>

            <div className="pulse-summary-subrow num">
              {summary.isCurrent ? (
                <>
                  <span>Доступно на счетах сейчас</span>
                  <strong className={summary.available < 0 ? 'over' : undefined}>
                    {formatRub(summary.available)}
                  </strong>
                </>
              ) : summary.planned > 0 ? (
                isOverPlan ? (
                  <>
                    <span>Сверх плана</span>
                    <strong className="over">+{formatRub(summary.spent - summary.planned)}</strong>
                  </>
                ) : (
                  <>
                    <span>Осталось от плана</span>
                    <strong className="ok">{formatRub(summary.planned - summary.spent)}</strong>
                  </>
                )
              ) : (
                <span>Закрытый месяц</span>
              )}
            </div>
          </button>

          {summary.rows.length === 0 ? (
            <div className="empty">В этом месяце трат пока нет</div>
          ) : (
            <div className="pulse-list">
              {summary.rows.map((r) => {
                const share = summary.spent > 0 ? Math.round((r.total / summary.spent) * 100) : 0
                const maxRef = Math.max(r.plan, r.total, 1)
                const showTick = summary.isCurrent && r.plan > 0
                const tickPos = showTick ? Math.min(((r.plan * summary.elapsed) / maxRef) * 100, 100) : 0
                const isExpanded = expandedCats.has(r.categoryId)
                const visibleEntries = isExpanded || r.entries.length <= TAG_LIMIT ? r.entries : r.entries.slice(0, TAG_LIMIT)
                const hiddenCount = r.entries.length - visibleEntries.length

                return (
                  <div key={r.categoryId} className="pulse-cat">
                    <button
                      type="button"
                      className="pulse-cat-btn"
                      onClick={() => {
                        setChartCatId(r.categoryId)
                        setChartMonth(initialChartMonth)
                      }}
                    >
                      <div className="pulse-cat-top">
                        {r.category && <Orb entity={r.category} />}
                        <div className="pulse-cat-info">
                          <div className="pulse-cat-name">{r.category?.name ?? 'Категория'}</div>
                          <div className="pulse-cat-share num">{share}% трат месяца</div>
                        </div>
                        <div className="pulse-cat-nums num">
                          <div className={`pulse-cat-spent${r.over ? ' over' : ''}`}>{formatRub(r.total)}</div>
                          {r.plan > 0 && <div className="pulse-cat-plan">из {formatAmount(r.plan)}</div>}
                        </div>
                      </div>
                      <div className="pulse-cat-bar">
                        <div className="pulse-bar-inner">
                          <span
                            className={`pulse-seg regular${r.over && r.other === 0 && r.cushion === 0 ? ' over' : ''}`}
                            style={{ width: `${(r.primary / maxRef) * 100}%` }}
                          />
                          {r.other > 0 && (
                            <span className="pulse-seg other" style={{ width: `${(r.other / maxRef) * 100}%` }} />
                          )}
                          {r.cushion > 0 && (
                            <span className="pulse-seg cushion" style={{ width: `${(r.cushion / maxRef) * 100}%` }} />
                          )}
                        </div>
                        {showTick && <span className="pulse-bar-today" style={{ left: `${tickPos}%` }} />}
                      </div>
                    </button>

                    <div className="pulse-tags">
                      {visibleEntries.map((e) => (
                        <span key={e.accountId} className={`pulse-tag ${e.role}`}>
                          {e.role === 'cushion' ? (
                            <Shield size={11} strokeWidth={2.2} className="pulse-tag-shield" aria-label="Финподушка" />
                          ) : (
                            <span className="pulse-tag-dot" />
                          )}
                          <span className="pulse-tag-name">{e.account?.name ?? 'Счёт'}</span>
                          <span className="num">{formatInt(e.amount / 100)}</span>
                        </span>
                      ))}
                      {hiddenCount > 0 && (
                        <button type="button" className="pulse-tag-more" onClick={() => toggleExpand(r.categoryId)}>
                          + ещё {hiddenCount}
                        </button>
                      )}
                      {isExpanded && r.entries.length > TAG_LIMIT && (
                        <button type="button" className="pulse-tag-more" onClick={() => toggleExpand(r.categoryId)}>
                          Свернуть
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {chartCatId && chartCat && (() => {
        const maxVal = Math.max(...catSeries.map((p) => p.total), 1)
        const sel = catSeries.find((p) => p.month === chartMonth) ?? catSeries[catSeries.length - 1]
        const primaryAccount = chartCat.default_account_id ? entities[chartCat.default_account_id] : undefined
        const showThreeLegend = Boolean(primaryAccount || catSeries.some((p) => p.other > 0))
        const selParts = formatMonthParts(sel.month)
        return (
          <Sheet
            title={chartCat.name}
            subtitle={
              [
                chartCatPlan > 0 ? `План ${formatRub(chartCatPlan)}` : null,
                primaryAccount ? `Основной: ${primaryAccount.name}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Последние 6 месяцев'
            }
            leading={<Orb entity={chartCat} />}
            onClose={() => setChartCatId(null)}
          >
            <div className="pulse-chart-card">
              <div className="pulse-chart-plot">
                {catSeries.map((p) => {
                  const mp = formatMonthParts(p.month)
                  const hPct = p.total > 0 ? Math.max((p.total / maxVal) * 100, 4) : 2
                  const primaryPct = p.total > 0 ? (p.primary / p.total) * 100 : 100
                  const otherPct = p.total > 0 ? (p.other / p.total) * 100 : 0
                  const cushionPct = p.total > 0 ? (p.cushion / p.total) * 100 : 0
                  const isSel = p.month === sel.month
                  return (
                    <button
                      key={p.month}
                      type="button"
                      className={`pulse-bar-col${isSel ? ' sel' : ''}`}
                      onClick={() => setChartMonth(p.month)}
                      aria-label={`${mp.name}: ${formatRub(p.total)}`}
                    >
                      <span className="pulse-bar-val num">{p.total > 0 ? formatCompactRub(p.total) : '0'}</span>
                      <span className="pulse-bar-stack" style={{ height: `${hPct}%` }}>
                        <span className="pulse-bar-seg regular" style={{ height: `${primaryPct}%` }} />
                        {otherPct > 0 && <span className="pulse-bar-seg other" style={{ height: `${otherPct}%` }} />}
                        {cushionPct > 0 && <span className="pulse-bar-seg cushion" style={{ height: `${cushionPct}%` }} />}
                      </span>
                      <span className="pulse-bar-month">{mp.short}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {showThreeLegend ? (
              <CategoryLegend primaryName={primaryAccount?.name ?? 'Основной счёт'} />
            ) : (
              <TwoColorLegend />
            )}

            {!chartCat.archived && (() => {
              const parsedPlan = planText.trim() === '' ? null : parseRub(planText)
              const planInvalid = planText.trim() !== '' && parsedPlan === null
              const planUnchanged = !planInvalid && parsedPlan === chartCatLivePlan
              const submitPlan = async () => {
                if (!online || planBusy || planInvalid || planUnchanged) return
                setPlanBusy(true)
                const ok = await saveCategoryPlan(chartCat.id, parsedPlan)
                setPlanBusy(false)
                if (ok) setPlanSaved(true)
              }
              return (
                <form
                  className="pulse-plan-form"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void submitPlan()
                  }}
                >
                  <div className="pulse-plan-head">
                    <label htmlFor={`pulse-plan-${chartCat.id}`}>План на месяц, ₽</label>
                    {planSaved && <span className="pulse-plan-saved">Сохранено</span>}
                  </div>
                  <div className="inline">
                    <input
                      id={`pulse-plan-${chartCat.id}`}
                      className="input num"
                      inputMode="decimal"
                      aria-label="План на месяц, ₽"
                      placeholder="без плана"
                      value={planText}
                      onChange={(e) => {
                        setPlanText(e.target.value)
                        if (planSaved) setPlanSaved(false)
                      }}
                    />
                    <button
                      type="submit"
                      className="btn secondary small"
                      disabled={!online || planBusy || planInvalid || planUnchanged}
                    >
                      {planBusy ? '…' : 'Сохранить'}
                    </button>
                  </div>
                  {planInvalid && <span className="error">Введите сумму, например 25000</span>}
                </form>
              )
            })()}

            <div className="pulse-sheet-label num">
              {selParts.name} · {formatRub(sel.total)}
            </div>
            {sel.entries.length === 0 ? (
              <div className="empty">В этом месяце трат не было</div>
            ) : (
              <div className="list">
                {sel.entries.map((e) => {
                  const roleLabel =
                    e.role === 'cushion'
                      ? 'Копилка · вне баланса'
                      : e.role === 'other'
                        ? 'Другой счёт'
                        : primaryAccount
                          ? 'Основной счёт'
                          : 'Счёт'
                  return (
                    <div key={e.accountId} className="list-row">
                      {e.account && <Orb entity={e.account} />}
                      <span className="main">
                        <div>{e.account?.name ?? 'Счёт'}</div>
                        <div className={`sub${e.role === 'cushion' ? ' pulse-sub-cushion' : e.role === 'other' ? ' pulse-sub-other' : ''}`}>
                          {roleLabel}
                        </div>
                      </span>
                      <span className="amt">{formatRub(e.amount)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </Sheet>
        )
      })()}

      {totalSheetOpen && (() => {
        const maxVal = Math.max(...totalSeries.map((p) => p.total), 1)
        const sel = totalSeries.find((p) => p.month === totalSheetMonth) ?? totalSeries[totalSeries.length - 1]
        const selParts = formatMonthParts(sel.month)
        return (
          <Sheet
            title="Все траты · 6 месяцев"
            subtitle={sel.planned > 0 ? `План ${formatRub(sel.planned)}` : undefined}
            onClose={() => setTotalSheetOpen(false)}
          >
            <div className="pulse-chart-card">
              <div className="pulse-chart-plot">
                {totalSeries.map((p) => {
                  const mp = formatMonthParts(p.month)
                  const hPct = p.total > 0 ? Math.max((p.total / maxVal) * 100, 4) : 2
                  const regPct = p.total > 0 ? (p.regular / p.total) * 100 : 100
                  const cushPct = p.total > 0 ? (p.cushion / p.total) * 100 : 0
                  const isSel = p.month === sel.month
                  return (
                    <button
                      key={p.month}
                      type="button"
                      className={`pulse-bar-col${isSel ? ' sel' : ''}`}
                      onClick={() => setTotalSheetMonth(p.month)}
                      aria-label={`${mp.name}: ${formatRub(p.total)}`}
                    >
                      <span className="pulse-bar-val num">{p.total > 0 ? formatCompactRub(p.total) : '0'}</span>
                      <span className="pulse-bar-stack" style={{ height: `${hPct}%` }}>
                        <span className="pulse-bar-seg regular" style={{ height: `${regPct}%` }} />
                        {cushPct > 0 && <span className="pulse-bar-seg cushion" style={{ height: `${cushPct}%` }} />}
                      </span>
                      <span className="pulse-bar-month">{mp.short}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <TwoColorLegend />

            <div className="pulse-sheet-label num">
              {selParts.name} · {formatRub(sel.total)}
            </div>
            {sel.accounts.length === 0 ? (
              <div className="empty">В этом месяце трат не было</div>
            ) : (
              <div className="list">
                {sel.accounts.map((row) => (
                  <div key={row.accountId} className="list-row">
                    {row.account && <Orb entity={row.account} />}
                    <span className="main">
                      <div>{row.account?.name ?? 'Счёт'}</div>
                      <div className={`sub${row.isCushion ? ' pulse-sub-cushion' : ''}`}>
                        {row.isCushion ? 'Копилка · вне баланса' : 'Основной счёт'}
                      </div>
                    </span>
                    <span className="amt">{formatRub(row.total)}</span>
                  </div>
                ))}
              </div>
            )}

            {sel.month !== selectedMonth && (
              <div className="btn-row">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setSelectedMonth(sel.month)
                    setTotalSheetOpen(false)
                  }}
                >
                  Открыть категории этого месяца
                </button>
              </div>
            )}
          </Sheet>
        )
      })()}
    </div>
  )
}
