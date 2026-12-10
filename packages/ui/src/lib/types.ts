export type Category =
  | 'Income'
  | 'Rent'
  | 'Utilities'
  | 'Subscriptions'
  | 'Insurance'
  | 'Groceries'
  | 'Dining'
  | 'Transport'
  | 'Shopping'
  | 'Other'

export interface Txn {
  id: string
  date: string // yyyy-mm-dd
  merchant: string
  amount: number // negative = money out
  category: Category
}

export interface Recurring {
  merchant: string
  category: Category
  amount: number
  previousAmount?: number // set when the latest charge differs from the usual one
  lastDate: string
  nextDate: string
  count: number
  overdueDays: number // > 0 when the expected charge has not shown up
}

export type Severity = 'critical' | 'warning' | 'info'

interface AlertBase {
  id: string
  severity: Severity
  txnIds?: string[]
  /** When set, the alert offers a reminder due this many days from now. */
  suggestDueInDays?: number
}

// Alerts carry data, not text: amounts are positive, in display units, and
// the interface turns each kind into words in the chosen language.
export type Alert = AlertBase &
  (
    | { kind: 'low-balance'; days: number; balance: number; buffer: number; cause?: { label: string; amount: number } }
    | { kind: 'missed'; merchant: string; amount: number; months: number; overdueDays: number }
    | { kind: 'price-change'; merchant: string; amount: number; previous: number }
    | { kind: 'suspicious'; merchant: string; amount: number }
    | { kind: 'duplicate'; merchant: string; amount: number; count: number }
  )

export interface ForecastPoint {
  date: string
  balance: number
  projected: boolean
  events: { label: string; amount: number }[]
}

export type EmailCategory =
  | 'bills'
  | 'deadlines'
  | 'people'
  | 'security'
  | 'updates'
  | 'newsletters'
  | 'promotions'

export interface EmailAction {
  kind: 'reminder' | 'reply'
  title?: string
  dueInDays?: number
  draft?: string
}

export interface Email {
  id: string
  from: string
  address: string
  subject: string
  body: string
  hoursAgo: number
  category: EmailCategory
  summary: string
  actions: EmailAction[]
}

export interface Reminder {
  id: string
  title: string
  due: string
  done: boolean
  source?: string // sender of the email it came from
  alertId?: string // money alert it came from
}

export interface Rules {
  categories: Record<EmailCategory, boolean>
  vip: string[] // addresses always important
  muted: string[] // addresses never important
}
