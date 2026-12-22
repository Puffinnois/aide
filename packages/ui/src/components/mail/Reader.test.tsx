// What of a hostile email reaches the page: rendered to markup, with no browser.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MailLink } from '@aide/shared'
import { i18n } from '../../i18n'
import { Attachments, Links, MailText } from './Reader'

beforeAll(() => i18n.changeLanguage('en'))

describe('a hostile email', () => {
  it('is text and nothing else', () => {
    const html = renderToStaticMarkup(<MailText text={'<script>window.hit=1</script>\n\n<img src=x onerror=alert(1)>\n<a href="javascript:alert(1)">x</a>'} />)
    expect(html).not.toMatch(/<(script|img|a)\b/i)
    expect(html).toContain('&lt;script&gt;window.hit=1&lt;/script&gt;')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('lang=')
  })

  it('gets no link but web ones, each with its host, and a warning when its text names another', () => {
    const link = (url: string, more: Partial<MailLink> = {}): MailLink => ({ label: 'Here', url, host: 'site.example', ...more })
    const html = renderToStaticMarkup(<Links links={[link('javascript:alert(1)'), link('data:text/html,x'), link('https://site.example/x', { label: '<b>bank.example</b>', mismatch: true })]} />)
    expect(html.match(/<a\b/g)).toHaveLength(1)
    expect(html).toContain('href="https://site.example/x" target="_blank" rel="noreferrer noopener"')
    expect(html).toContain('&lt;b&gt;bank.example&lt;/b&gt;')
    expect(html).toContain('opens site.example in your browser')
    expect(html).toContain('names another site')
    expect(renderToStaticMarkup(<Links links={[link('javascript:alert(1)')]} />)).toBe('')
  })

  it('lists files by name, and images placed in the text as a count', () => {
    const file = { type: 'application/pdf', size: 2048, statement: null }
    const html = renderToStaticMarkup(<Attachments attachments={[{ ...file, index: 0, name: 'Mandate.pdf' }, { ...file, index: 1, name: 'logo.png', type: 'image/png', inline: true }]} />)
    expect(html).toContain('PDF, 2 KB · not downloaded')
    expect(html).toContain('1 image placed in the text is not shown.')
    expect(html).not.toContain('logo.png')
  })
})
