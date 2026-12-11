import type { CSSProperties, ReactNode } from 'react'

export interface SkeletonProps {
  /** Any CSS length; defaults to the container's width. */
  width?: CSSProperties['width']
  /** text: one line of body text. figure: a headline amount. block: a chart or a table. */
  shape?: 'text' | 'figure' | 'block'
  height?: CSSProperties['height']
}

/** The grey shape of content that is loading, in its final place (design: Empty.dc.html). */
export function Skeleton({ width, shape = 'text', height }: SkeletonProps) {
  return <span className={`ui-skeleton ${shape}`} style={{ width, height }} aria-hidden />
}

/** Wraps skeletons so assistive technology hears one "Loading" instead of nothing. */
export function SkeletonGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="ui-skeleton-group">
      {children}
    </div>
  )
}
