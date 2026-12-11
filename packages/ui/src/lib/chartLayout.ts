// Geometry for the forecast chart, apart from React so it can be tested: the value axis, which
// day labels fit, and which point labels can be drawn without colliding (spec §19: chart labels
// collided at phone widths). Values are minor units; positions are pixels.

/** 1, 2 or 5 times a power of ten, at least `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}

/**
 * The value axis: from below the lowest value (and zero) to above the highest, in about `count`
 * steps of a round amount. `unit` is one major unit in minor units, the smallest step allowed.
 */
export function valueAxis(values: readonly number[], count = 4, unit = 100): { lo: number; hi: number; ticks: number[] } {
  const lo0 = Math.min(0, ...values)
  const hi0 = Math.max(0, ...values)
  const step = Math.max(unit, niceStep((hi0 - lo0 || unit) / count))
  const lo = Math.floor(lo0 / step) * step
  const hi = Math.max(lo + step, Math.ceil(hi0 / step) * step)
  const ticks: number[] = []
  for (let v = lo; v <= hi; v += step) ticks.push(v)
  return { lo, hi, ticks }
}

/** Rough width of a label in Inter at `size` px: enough to keep labels apart, not to typeset. */
export function textWidth(text: string, size = 11.5): number {
  return Math.ceil(text.length * size * 0.56)
}

/**
 * Which day indices get a date label: every `every` days from the first, as long as the labels
 * keep `gap` pixels between them; the step doubles until they do.
 */
export function dayTicks(count: number, plotWidth: number, labelWidth: number, every = 7, gap = 16): number[] {
  if (count < 2) return count === 1 ? [0] : []
  const perDay = plotWidth / (count - 1)
  let step = every
  while (step < count && step * perDay < labelWidth + gap) step *= 2
  const out: number[] = []
  for (let i = 0; i < count; i += step) out.push(i)
  return out
}

export interface LabelBox {
  id: string
  /** The anchor point: where the label's start, middle or end sits. */
  x: number
  /** Text baseline. */
  y: number
  width: number
  height: number
  anchor: 'start' | 'middle' | 'end'
  /** Higher survives a collision. */
  priority: number
}

interface Rect {
  left: number
  right: number
  top: number
  bottom: number
}

function rect(b: LabelBox): Rect {
  const left = b.anchor === 'start' ? b.x : b.anchor === 'end' ? b.x - b.width : b.x - b.width / 2
  return { left, right: left + b.width, top: b.y - b.height, bottom: b.y }
}

const overlaps = (a: Rect, b: Rect, pad: number) =>
  a.left < b.right + pad && b.left < a.right + pad && a.top < b.bottom + pad && b.top < a.bottom + pad

/**
 * Keeps the labels that fit: each is first moved inside the bounds (flipping its anchor at an
 * edge), then dropped if it overlaps one of higher priority already placed. Returns them in
 * priority order.
 */
export function placeLabels(boxes: readonly LabelBox[], bounds: Rect, pad = 4): LabelBox[] {
  const placed: { box: LabelBox; r: Rect }[] = []
  for (const original of [...boxes].sort((a, b) => b.priority - a.priority)) {
    let box = { ...original }
    let r = rect(box)
    if (r.right > bounds.right) box = { ...box, anchor: 'end', x: Math.min(box.x, bounds.right) }
    r = rect(box)
    if (r.left < bounds.left) box = { ...box, anchor: 'start', x: Math.max(box.x, bounds.left) }
    r = rect(box)
    if (r.top < bounds.top) box = { ...box, y: bounds.top + box.height }
    if (r.bottom > bounds.bottom) box = { ...box, y: bounds.bottom }
    r = rect(box)
    if (r.left < bounds.left - 0.5 || r.right > bounds.right + 0.5) continue
    if (placed.some((p) => overlaps(p.r, r, pad))) continue
    placed.push({ box, r })
  }
  return placed.map((p) => p.box)
}

/** The day nearest a horizontal position, for the hover readout. */
export function nearestIndex(x: number, left: number, plotWidth: number, count: number): number {
  if (count < 2) return 0
  const rel = (x - left) / plotWidth
  return Math.max(0, Math.min(count - 1, Math.round(rel * (count - 1))))
}
