import type { ReactNode } from 'react'
import { initialsOf } from '../lib/mailModel'

export function Card({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

/** Fills defined in styles/tokens.css (--avatar-1 …). */
const AVATAR_FILLS = 8

/** A sender's initials. Decoration: the name is always written beside it. */
export function Avatar({ name }: { name: string }) {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % AVATAR_FILLS
  return (
    <span className="avatar" aria-hidden style={{ background: `var(--avatar-${h + 1})` }}>
      {initialsOf(name)}
    </span>
  )
}
