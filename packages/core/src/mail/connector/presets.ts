import type { MailProvider, MailSecurity } from '@aide/shared'

export interface MailServer {
  host: string
  port: number
  security: MailSecurity
}

/** Where each provider's IMAP server is. For `other` the user types it in. */
export const MAIL_PRESETS: Readonly<Record<Exclude<MailProvider, 'other'>, Readonly<MailServer>>> = {
  outlook: { host: 'outlook.office365.com', port: 993, security: 'tls' },
  gmail: { host: 'imap.gmail.com', port: 993, security: 'tls' },
  fastmail: { host: 'imap.fastmail.com', port: 993, security: 'tls' },
  icloud: { host: 'imap.mail.me.com', port: 993, security: 'tls' },
}
