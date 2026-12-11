import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { currencyExponent, type ForecastEvent, type ForecastPoint } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { dayTicks, nearestIndex, placeLabels, textWidth, valueAxis, type LabelBox } from '../../lib/chartLayout'

interface Props {
  /** Today first, then the projected days. */
  points: ForecastPoint[]
  currency: string
  /** Drawn only for an account the buffer applies to (display currency). */
  bufferMinor: number | null
  accountName: string
  lowest: ForecastPoint | null
  /** Always the compact chart, whatever the width (Today's balance card). */
  compact?: boolean
}

/** Below this width the chart drops its axis labels and point labels (spec §19: they collided). */
const COMPACT = 480
const LABEL = 11.5

/** The few words of a payee a point label has room for. */
const shortLabel = (s: string) => s.split(/\s+/).slice(0, 2).join(' ')

/** The projected balance (design system: Charts): one axis, dashed projection, the buffer as a dotted warning line. */
export function ForecastChart({ points, currency, bufferMinor, accountName, lowest, compact: forceCompact = false }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [active, setActive] = useState<number | null>(null)
  const hintId = useId()

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.floor(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const compact = forceCompact || width < COMPACT
  const height = compact ? 140 : 230

  const g = useMemo(() => {
    const unit = 10 ** currencyExponent(currency)
    const axis = valueAxis([...points.map((p) => p.balanceMinor), ...(bufferMinor !== null ? [bufferMinor] : [])], compact ? 3 : 4, unit)
    const tickLabels = axis.ticks.map((v) => f.compact(v, currency))
    const left = compact ? 2 : Math.max(...tickLabels.map((l) => textWidth(l, 11))) + 12
    const right = width - 6
    const top = 14
    const bottom = height - (compact ? 6 : 26)
    const iw = right - left
    const x = (i: number) => left + (points.length < 2 ? 0 : (i / (points.length - 1)) * iw)
    const y = (v: number) => top + (1 - (v - axis.lo) / (axis.hi - axis.lo)) * (bottom - top)
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balanceMinor).toFixed(1)}`).join('')

    // Labels: the buffer first, then the largest recurring moves; whatever collides is dropped.
    const boxes: LabelBox[] = []
    const bufferText =
      bufferMinor !== null
        ? t(compact ? 'money.forecast.bufferShort' : 'money.forecast.buffer', { amount: f.minor(bufferMinor, currency, { round: true }) })
        : null
    if (bufferText !== null && bufferMinor !== null) {
      boxes.push({ id: 'buffer', x: right, y: y(bufferMinor) - 5, width: textWidth(bufferText), height: LABEL + 2, anchor: 'end', priority: 100 })
    }
    const span = axis.hi - axis.lo
    const moves = compact
      ? []
      : points
          .map((p, i) => ({ i, e: biggest(p.events) }))
          .filter((m): m is { i: number; e: ForecastEvent } => m.i > 0 && m.e !== undefined && m.e.recurringId !== undefined && Math.abs(m.e.amountMinor) >= span * 0.08)
          .sort((a, b) => Math.abs(b.e.amountMinor) - Math.abs(a.e.amountMinor))
          .slice(0, 4)
    const labels = new Map<string, { text: string; i: number }>()
    for (const { i, e } of moves) {
      const text = shortLabel(e.label)
      const out = e.amountMinor < 0
      const id = `move-${i}`
      labels.set(id, { text, i })
      boxes.push({
        id,
        x: out ? x(i) - 8 : x(i) + 8,
        y: out ? y(points[i].balanceMinor) + 16 : y(points[i].balanceMinor) - 8,
        width: textWidth(text),
        height: LABEL + 2,
        anchor: out ? 'end' : 'start',
        priority: 10 + Math.abs(e.amountMinor) / span,
      })
    }
    // Day labels sit under the plot, apart from the others.
    const dayLabel = (i: number) => f.date(points[i].date)
    const days = compact ? [] : dayTicks(points.length, iw, textWidth(dayLabel(0), 11), 7)
    const dayBoxes = placeLabels(
      days.map((i) => ({ id: `day-${i}`, x: x(i), y: height - 8, width: textWidth(dayLabel(i), 11), height: 12, anchor: 'middle' as const, priority: -i })),
      { left: 0, right: width, top: bottom, bottom: height },
      8,
    )
    const placed = placeLabels(boxes, { left, right, top: 0, bottom: height - (compact ? 0 : 20) })
    return { axis, tickLabels, left, right, top, bottom, x, y, path, placed, labels, bufferText, dayBoxes, dayLabel, iw }
  }, [points, currency, bufferMinor, compact, width, height, f, t])

  if (points.length === 0) return null

  const move = (i: number) => setActive(Math.max(0, Math.min(points.length - 1, i)))
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = active ?? 0
    const keys: Record<string, number> = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: points.length - 1 }
    if (e.key in keys) {
      e.preventDefault()
      move(keys[e.key])
    }
  }
  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    setActive(nearestIndex(e.clientX - rect.left, g.left, g.iw, points.length))
  }

  const hp = active === null ? null : points[active]
  const lowIndex = lowest ? points.findIndex((p) => p.date === lowest.date) : -1
  const readout = hp
    ? [
        `${f.date(hp.date)}${hp.projected ? ` · ${t('money.forecast.projected')}` : ''}`,
        f.minor(hp.balanceMinor, currency),
        ...hp.events.slice(0, 3).map((e) => `${e.label} ${f.minor(e.amountMinor, currency, { sign: true })}`),
      ].join(', ')
    : ''
  const label = t('money.forecast.chartLabel', {
    account: accountName,
    start: f.date(points[0].date),
    end: f.date(points[points.length - 1].date),
    low: lowest ? f.minor(lowest.balanceMinor, currency) : f.minor(points[0].balanceMinor, currency),
    date: f.date(lowest?.date ?? points[0].date),
  })

  return (
    <div className="forecast-chart">
      <div
        ref={wrap}
        className="chart"
        role="group"
        tabIndex={0}
        aria-label={label}
        aria-describedby={hintId}
        onKeyDown={onKey}
        onFocus={() => active === null && move(0)}
        onBlur={() => setActive(null)}
      >
        <svg width={width} height={height} aria-hidden onPointerMove={onPointer} onPointerLeave={() => setActive(null)}>
          {g.axis.ticks.map((v, i) => (
            <g key={v}>
              {(v === g.axis.lo || !compact) && (
                <line x1={g.left} x2={g.right} y1={g.y(v)} y2={g.y(v)} className={v === g.axis.lo ? 'axis' : 'grid'} />
              )}
              {!compact && (
                <text x={g.left - 8} y={g.y(v)} dy="0.32em" textAnchor="end" className="tick">
                  {g.tickLabels[i]}
                </text>
              )}
            </g>
          ))}
          {g.dayBoxes.map((b) => {
            const i = Number(b.id.slice(4))
            return (
              <text key={b.id} x={b.x} y={b.y} textAnchor={b.anchor} className="tick">
                {g.dayLabel(i)}
              </text>
            )
          })}
          {bufferMinor !== null && <line x1={g.left} x2={g.right} y1={g.y(bufferMinor)} y2={g.y(bufferMinor)} className="buffer" />}
          <line x1={g.x(0)} x2={g.x(0)} y1={g.top} y2={g.bottom} className="today" />
          <path d={g.path} className="line projected" />
          {lowIndex >= 0 && <circle cx={g.x(lowIndex)} cy={g.y(points[lowIndex].balanceMinor)} r={4} className="dot" />}
          {g.placed.map((b) =>
            b.id === 'buffer' ? (
              <text key={b.id} x={b.x} y={b.y} textAnchor={b.anchor} className="buffer-label">
                {g.bufferText}
              </text>
            ) : (
              <text key={b.id} x={b.x} y={b.y} textAnchor={b.anchor} className="mark">
                {g.labels.get(b.id)?.text}
              </text>
            ),
          )}
          {active !== null && hp && (
            <g pointerEvents="none">
              <line x1={g.x(active)} x2={g.x(active)} y1={g.top} y2={g.bottom} className="cross" />
              <circle cx={g.x(active)} cy={g.y(hp.balanceMinor)} r={5} className="dot" />
            </g>
          )}
        </svg>
        {hp && active !== null && (
          <div className="tip" style={{ left: Math.min(Math.max(g.x(active), 100), width - 100) }} aria-hidden>
            <div className="tip-date">
              {f.date(hp.date)}
              {hp.projected && <span className="tip-tag">{t('money.forecast.projected')}</span>}
            </div>
            <div className="tip-value">{f.minor(hp.balanceMinor, currency)}</div>
            {hp.events.slice(0, 3).map((e, i) => (
              <div className="tip-row" key={i}>
                <span>{e.label}</span>
                <span>{f.minor(e.amountMinor, currency, { sign: true })}</span>
              </div>
            ))}
            {hp.events.length > 3 && <div className="tip-row muted">{t('money.forecast.more', { count: hp.events.length - 3 })}</div>}
          </div>
        )}
      </div>
      <p id={hintId} className="visually-hidden">{t('money.forecast.chartHint')}</p>
      <p className="visually-hidden" aria-live="polite">{readout}</p>
      {compact && (
        <div className="chart-caption">
          <span>{f.date(points[0].date)}</span>
          {lowest && <span>{t('money.forecast.low', { amount: f.minor(lowest.balanceMinor, currency), date: f.date(lowest.date) })}</span>}
        </div>
      )}
    </div>
  )
}

function biggest(events: readonly ForecastEvent[]): ForecastEvent | undefined {
  return events.reduce<ForecastEvent | undefined>((m, e) => (!m || Math.abs(e.amountMinor) > Math.abs(m.amountMinor) ? e : m), undefined)
}
