import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ForecastPoint } from '../lib/types'
import { todayIso } from '../lib/dates'
import { useFormat } from '../lib/format'

interface Props {
  points: ForecastPoint[]
  buffer: number
  height?: number
}

const PAD = { top: 18, right: 16, bottom: 28 }
// Approximate width of an 11px tabular digit, to fit the y-axis labels of any currency format.
const TICK_CHAR = 6.4

export function BalanceChart({ points, buffer, height = 260 }: Props) {
  const { t } = useTranslation()
  const { money, date } = useFormat()
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(720)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const g = useMemo(() => {
    const values = points.map((p) => p.balance)
    const lo = Math.min(0, ...values)
    const hi = Math.max(...values, buffer)
    const span = hi - lo || 1
    const step = niceStep(span / 4)
    const y0 = Math.floor(lo / step) * step
    const y1 = Math.ceil(hi / step) * step
    const ticks: number[] = []
    for (let v = y0; v <= y1 + 1e-6; v += step) ticks.push(v)
    const labels = ticks.map((v) => money(v, { round: true }))
    const left = Math.max(56, Math.ceil(Math.max(...labels.map((l) => l.length)) * TICK_CHAR) + 14)
    const iw = width - left - PAD.right
    const ih = height - PAD.top - PAD.bottom
    const x = (i: number) => left + (i / (points.length - 1)) * iw
    const y = (v: number) => PAD.top + (1 - (v - y0) / (y1 - y0)) * ih
    const todayIdx = points.findIndex((p) => p.date === todayIso())
    const path = (from: number, to: number) =>
      points
        .slice(from, to + 1)
        .map((p, i) => `${i ? 'L' : 'M'}${x(from + i).toFixed(1)},${y(p.balance).toFixed(1)}`)
        .join('')
    const area = `${path(0, todayIdx)}L${x(todayIdx).toFixed(1)},${y(y0)}L${x(0)},${y(y0)}Z`
    // Label only the moves that shape the curve.
    const marks = points
      .map((p, i) => ({ p, i }))
      .filter(({ p, i }) => i > todayIdx && p.events.some((e) => Math.abs(e.amount) >= 500))
      .map(({ p, i }) => ({ i, e: [...p.events].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0] }))
    // Every 10 days, or 20 when that would crowd the labels (phone widths, longer month names).
    const every = (iw / (points.length - 1)) * 10 < 72 ? 20 : 10
    const xTicks = points.map((_, i) => i).filter((i) => (i - todayIdx) % every === 0)
    return { x, y, ticks, labels, left, todayIdx, path, area, marks, xTicks, y0, iw }
  }, [points, buffer, width, height, money])

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const rel = (e.clientX - rect.left - g.left) / g.iw
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1)))))
  }

  const hp = hover === null ? null : points[hover]
  const tipLeft = hover === null ? 0 : Math.min(Math.max(g.x(hover), 110), width - 110)

  return (
    <div className="chart" ref={wrap}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={t('chart.label')}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {g.ticks.map((v, i) => (
          <g key={v}>
            <line x1={g.left} x2={width - PAD.right} y1={g.y(v)} y2={g.y(v)} className={v === 0 ? 'axis' : 'grid'} />
            <text x={g.left - 10} y={g.y(v)} dy="0.32em" textAnchor="end" className="tick">
              {g.labels[i]}
            </text>
          </g>
        ))}
        {g.xTicks.map((i) => (
          <text key={i} x={g.x(i)} y={height - 8} textAnchor={i === points.length - 1 ? 'end' : 'middle'} className="tick">
            {i === g.todayIdx ? t('chart.today') : date(points[i].date)}
          </text>
        ))}

        <line x1={g.left} x2={width - PAD.right} y1={g.y(buffer)} y2={g.y(buffer)} className="buffer" />
        <text x={width - PAD.right} y={g.y(buffer) - 6} textAnchor="end" className="tick">
          {t('chart.buffer', { amount: money(buffer, { round: true }) })}
        </text>

        <line x1={g.x(g.todayIdx)} x2={g.x(g.todayIdx)} y1={PAD.top} y2={height - PAD.bottom} className="today" />

        <path d={g.area} className="area" />
        <path d={g.path(0, g.todayIdx)} className="line" />
        <path d={g.path(g.todayIdx, points.length - 1)} className="line projected" />

        {g.marks.map(({ i, e }) => {
          const up = e.amount > 0
          return (
            <g key={i}>
              <circle cx={g.x(i)} cy={g.y(points[i].balance)} r={4.5} className="dot" />
              <text
                x={g.x(i)}
                y={up ? Math.max(g.y(points[i].balance) - 12, 12) : Math.min(g.y(points[i].balance) + 4, height - PAD.bottom - 8)}
                textAnchor={g.x(i) > width - 120 ? 'end' : 'start'}
                dx={g.x(i) > width - 120 ? -10 : 10}
                className="mark"
              >
                {shortName(e.label)} {money(e.amount, { round: true, sign: true })}
              </text>
            </g>
          )
        })}

        {hover !== null && hp && (
          <g pointerEvents="none">
            <line x1={g.x(hover)} x2={g.x(hover)} y1={PAD.top} y2={height - PAD.bottom} className="cross" />
            <circle cx={g.x(hover)} cy={g.y(hp.balance)} r={5} className="dot" />
          </g>
        )}
      </svg>

      {hp && (
        <div className="tip" style={{ left: tipLeft }}>
          <div className="tip-date">
            {date(hp.date)}
            {hp.projected && <span className="tip-tag">{t('chart.projected')}</span>}
          </div>
          <div className="tip-value">{money(hp.balance)}</div>
          {hp.events.slice(0, 4).map((e, i) => (
            <div className="tip-row" key={i}>
              <span>{e.label}</span>
              <span>{money(e.amount, { sign: true })}</span>
            </div>
          ))}
          {hp.events.length > 4 && <div className="tip-row muted">{t('chart.more', { count: hp.events.length - 4 })}</div>}
        </div>
      )}

      <div className="chart-key">
        <span><i className="key-line" /> {t('chart.actual')}</span>
        <span><i className="key-line dashed" /> {t('chart.projectedKey')}</span>
      </div>
    </div>
  )
}

function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}

function shortName(s: string): string {
  return s.split(' ').slice(0, 2).join(' ')
}
