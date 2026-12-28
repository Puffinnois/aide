import { describe, expect, it } from 'vitest'
import { htmlToText, parseMessage } from '../../../src/mail/parse/index.js'
import { fixture, FIXTURE_NAMES, messageOf, TAG } from './helpers.js'

const text = (source: string) => htmlToText(source).text
const links = (source: string) => htmlToText(source).links

describe('what is dropped', () => {
  it.each([
    // The two postal-mime lets through.
    ['a<script>evil()', 'a'],
    ['<style>p{color:red}', ''],
    ['a<script>x</script>b', 'ab'],
    ['a<SCRIPT src=x>evil()</ScRiPt\n>b', 'ab'],
    ['a<script>"</scripted>" evil()</script/>b', 'ab'],
    ['a<script><!-- <script>evil()</script> evil() --></script>b', 'ab'],
    ['a<script><!-->evil()<script></script>b', 'ab'],
    ['<head><title>T</title><meta x>evil</head>b', 'b'],
    ['<head><title>T</title><body>b', 'b'],
    ['<head><title>T</title><p>b', 'b'],
    ['<title>T', ''],
    ['a<noscript>x<p>y', 'a'],
    ['a<template><template>x</template>y</template>b', 'ab'],
    ['a<svg><svg/><svg>x</svg>y</svg>b', 'ab'],
    ['a<svg/>b', 'ab'],
    ['a<!-- x > y --!>b<!-->c<!--->d<!-- x', 'abcd'],
    ['a<![CDATA[x > y]]>b<![cdata[x', 'ab'],
    ['<!DOCTYPE html><?xml x?>a</>b</ x>c', 'abc'],
    ['a<img alt="x > y" src=\'https://p.example/"\'>b', 'ab'],
    ['a<div style="color:red; DISPLAY : none !important">x<div>y</div>z</div>b', 'ab'],
    ['<div style="font-size:0"><p>shown</p></div>', 'shown'],
    ['<p style="display:none">shown, as a p has no sure end', 'shown, as a p has no sure end'],
    ['a<p', 'a'],
    ['a<p title="x>y', 'a'],
  ])('%s', (source, expected) => expect(text(source)).toBe(expected))
})

describe('layout', () => {
  it.each([
    ['<p>a</p><p>b</p>', 'a\n\nb'],
    ['<div>a</div><div>b<br></div><div>c</div>', 'a\nb\nc'],
    ['a<br><br><br><br>b', 'a\n\nb'],
    ['a \n\t &nbsp; b <b> c</b>', 'a b c'],
    ['<ul><li>a<ul><li>b</ul><li></li><li>c</ul>d', '- a\n- b\n- c\n\nd'],
    ['<ol><li>a<li>b</ol>', '1. a\n2. b'],
    ['<table><tr><td>a<td>b</tr><tr><td><td>c</table>', 'a | b\nc'],
    ['<pre>a\n  b</pre>c', 'a\nb\n\nc'],
    ['1 < 2 <3 a<b>c</b>', '1 < 2 <3 ac'],
  ])('%s', (source, expected) => expect(text(source)).toBe(expected))
})

describe('character references', () => {
  it.each([
    ['&eacute;&Eacute;&ccedil;&agrave;&oelig;&euro;&laquo;&rsquo;&hellip;', 'éÉçàœ€«’…'],
    ['&#233;&#xE9;&#XE9;&#128512;&#146;', 'ééé😀’'],
    ['a&#0;b&#xD800;c&#x110000;d&#9999999999999999;e', 'a\ufffdb\ufffdc\ufffdd\ufffde'],
    ['a&#7;&#x1b;&#x7f;&#x81;b&#10;c', 'ab c'],
    ['&eacute &bogus; & &; &# &#x; AT&T', 'é &bogus; & &; &# &#x; AT&T'],
    ['&amp;lt;b&amp;gt;', '&lt;b&gt;'],
    // What decoding or a removed tag would turn into a tag.
    ['&lt;script&gt;x&lt;/script&gt;', '< script>x< /script>'],
    ['<<b>script>x', '< script>x'],
    ['&lt;claire@cabinet.example&gt;', '<claire@cabinet.example>'],
    ['&lt;img@x onerror=y&gt;', '< img@x onerror=y>'],
  ])('%s', (source, expected) => expect(text(source)).toBe(expected))
})

describe('links', () => {
  it('keeps the text in place and the target apart', () => {
    expect(htmlToText('See <a title=">" href="https://a.example/?x=1&amp;y=2&copy=3">the <b>page</b></a>.')).toEqual({
      text: 'See the page.',
      links: [{ label: 'the page', url: 'https://a.example/?x=1&y=2&copy=3', host: 'a.example', mismatch: false }],
      truncated: false,
    })
  })

  it('takes http and https only', () => {
    const others = ['javascript:x', 'java\nscript:x', '&#106;avascript:x', 'data:text/html,x', 'mailto:a@b.example', '/x', '//x.example', 'cid:x', 'https://', 'ftp://x.example', '']
    for (const href of others) expect(htmlToText(`<a href="${href}">x</a>`), href).toEqual({ text: 'x', links: [], truncated: false })
    expect(links('<a>x</a><area href="https://a.example"><link href="https://a.example"><base href="https://a.example">')).toEqual([])
    expect(links(`<a href="https://a.example/${'x'.repeat(5000)}">x</a>`)).toEqual([])
  })

  it('ends a link at the next one or at the end, and drops hidden ones', () => {
    expect(links('<a href=https://a.example/>a<a href=https://b.example>b').map((l) => [l.label, l.url])).toEqual([
      ['a', 'https://a.example/'],
      ['b', 'https://b.example/'],
    ])
    expect(links('<div hidden><a href="https://a.example">a</a></div>')).toEqual([])
  })

  it.each([
    ['https://evil.example/', 'https://bank.example/login', true],
    ['https://evil.example/', 'Go to www.bank.example, now', true],
    ['https://evil.example/', '(BANK.example)', true],
    ['https://bank.example.evil.example/', 'bank.example', true],
    ['https://evil.example/', 'bаnk.example', true],
    ['https://bank.example@evil.example/', 'Sign in', true],
    ['https://xn--bnk-6cd.example/', 'bаnk.example', false],
    ['https://click.bank.example/x', 'www.bank.example', false],
    ['https://bank.example/', 'secure.bank.example', false],
    ['https://evil.example/', 'Sign in', false],
    ['https://evil.example/', 'invoice.pdf', false],
    ['https://evil.example/', 'claire@bank.example', false],
    ['https://evil.example/', 'v1.2.3, e.g. 10.50', false],
  ])('%s shown as "%s": mismatch %s', (href, label, mismatch) => {
    expect(links(`<a href="${href}">${label}</a>`)[0]?.mismatch).toBe(mismatch)
  })

  it('keeps the misleading label of a URL linked twice', () => {
    const twice = '<a href="https://x.example"><img></a><a href="https://x.example">Shop</a><a href="https://x.example">bank.example</a><a href="https://x.example">Shop</a>'
    expect(links(twice)).toEqual([{ label: 'bank.example', url: 'https://x.example/', host: 'x.example', mismatch: true }])
  })
})

describe('the HTML fixtures', () => {
  it('has something to check', () => expect(FIXTURE_NAMES.filter((n) => n.startsWith('html-')).length).toBe(4))

  it.each(FIXTURE_NAMES.filter((n) => n.startsWith('html-') || n === 'newsletter' || n === 'charset-1252'))(
    '%s: no tag, no script or style text, no fetched resource',
    async (name) => {
      const m = messageOf(await parseMessage(fixture(name)))
      expect(m.text).not.toBe('')
      const shown = JSON.stringify([m.text, m.snippet, m.links])
      expect(shown).not.toMatch(TAG)
      expect(shown).not.toMatch(/EVILSCRIPT|[A-Z]+LEAK|pix\.traceur|frame\.traceur|cdn\.jardin|open\.gif/)
      for (const link of m.links) expect(link.url).toMatch(/^https?:\/\//)
    },
  )

  it('warns about the links that lie', async () => {
    const m = messageOf(await parseMessage(fixture('html-hostile')))
    expect(m.links.map((l) => [l.label, l.host, l.mismatch])).toEqual([
      ['https://www.banque.example/login', 'connexion.pirate.example', true],
      ['Espace client', 'pirate.example', true],
      ['banque.example', 'secure.banque.example', false],
      ['facture.pdf', 'xn--bnque-esa.example', false],
    ])
  })
})
