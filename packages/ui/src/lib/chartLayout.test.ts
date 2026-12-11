import { describe, expect, it } from 'vitest'
import { dayTicks, nearestIndex, placeLabels, textWidth, valueAxis, type LabelBox } from './chartLayout'

const overlap = (a: LabelBox, b: LabelBox) => {
  const l = (x: LabelBox) => (x.anchor === 'start' ? x.x : x.anchor === 'end' ? x.x - x.width : x.x - x.width / 2)
  return l(a) < l(b) + b.width && l(b) < l(a) + a.width && a.y - a.height < b.y && b.y - b.height < a.y
}

describe('chart layout', () => {
  it('keeps the axis round, with zero and the extremes inside', () => {
    const a = valueAxis([26_795, 318_000, 81_658, 40_000])
    expect(a.lo).toBe(0)
    expect(a.hi).toBeGreaterThanOrEqual(318_000)
    expect(a.ticks[0]).toBe(0)
    const steps = a.ticks.slice(1).map((v, i) => v - a.ticks[i])
    expect(new Set(steps).size).toBe(1)
    expect(valueAxis([-5_000, 2_000]).lo).toBeLessThanOrEqual(-5_000)
  })

  it('drops day labels that would touch at phone width', () => {
    const w = textWidth('28 déc.', 11)
    const narrow = dayTicks(31, 330, w)
    const wide = dayTicks(31, 900, w)
    expect(wide).toEqual([0, 7, 14, 21, 28])
    const gap = (narrow[1] - narrow[0]) * (330 / 30)
    expect(gap).toBeGreaterThanOrEqual(w + 16)
  })

  it('never leaves two labels overlapping, and keeps the one that matters most', () => {
    const boxes: LabelBox[] = [
      { id: 'buffer', x: 340, y: 90, width: textWidth('Marge de sécurité 400 €'), height: 13, anchor: 'end', priority: 100 },
      { id: 'rent', x: 300, y: 95, width: textWidth('Loyer SCI'), height: 13, anchor: 'end', priority: 20 },
      { id: 'salary', x: 330, y: 20, width: textWidth('Société Fictive'), height: 13, anchor: 'start', priority: 15 },
    ]
    const placed = placeLabels(boxes, { left: 0, right: 340, top: 0, bottom: 140 })
    expect(placed[0].id).toBe('buffer')
    expect(placed.some((b) => b.id === 'rent')).toBe(false)
    // The salary label ran off the right edge: it is flipped to end there, not dropped.
    const salary = placed.find((b) => b.id === 'salary')
    expect(salary?.anchor).toBe('end')
    for (const a of placed) for (const b of placed) if (a !== b) expect(overlap(a, b)).toBe(false)
  })

  it('finds the day under the pointer', () => {
    expect(nearestIndex(10, 50, 300, 31)).toBe(0)
    expect(nearestIndex(200, 50, 300, 31)).toBe(15)
    expect(nearestIndex(999, 50, 300, 31)).toBe(30)
  })
})
