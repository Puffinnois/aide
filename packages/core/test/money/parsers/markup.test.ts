import { describe, expect, it } from 'vitest'
import { at, MAX_DEPTH, parseMarkup, textAt, type Element } from '../../../src/money/parsers/markup.js'

function root(text: string, mode: 'xml' | 'sgml' = 'xml'): Element {
  const r = parseMarkup(text, mode)
  if (!r.ok) expect.fail(`expected a tree, got ${r.code}`)
  return r.root
}

function code(text: string, mode: 'xml' | 'sgml' = 'xml'): string | undefined {
  const r = parseMarkup(text, mode)
  return r.ok ? undefined : r.code
}

describe('parseMarkup, XML', () => {
  it('reads elements by local name with attributes, entities, references, CDATA and comments', () => {
    const r = parseMarkup(`<?xml version="1.0" encoding="UTF-8"?>
<!-- a comment -->
<x:Doc xmlns:x="urn:example"><x:A Ccy="EUR" note='a &amp; b'>1 &lt; 2 &gt; 0 &quot;&apos; &#233;&#xE9; &#x1F600;</x:A>
<B><![CDATA[<raw> & stuff]]></B><C/></x:Doc>`, 'xml')
    if (!r.ok) expect.fail(r.code)
    expect(r.instructions).toEqual([{ target: 'xml', body: 'version="1.0" encoding="UTF-8"' }])
    expect(r.root.name).toBe('Doc')
    expect(r.root.line).toBe(3)
    expect(at(r.root, 'A')?.attrs).toEqual({ Ccy: 'EUR', note: 'a & b' })
    expect(textAt(r.root, 'A')).toBe('1 < 2 > 0 "\' éé 😀')
    expect(textAt(r.root, 'B')).toBe('<raw> & stuff')
    expect(at(r.root, 'B')?.line).toBe(4)
    expect(at(r.root, 'C')?.children).toEqual([])
  })

  it('refuses any markup declaration before interpreting it', () => {
    expect(code('<!DOCTYPE a><a/>')).toBe('xml-declaration-refused')
    expect(code('<a><!ENTITY x "y"></a>')).toBe('xml-declaration-refused')
    expect(code('<a><!ELEMENT a ANY></a>')).toBe('xml-declaration-refused')
    expect(code('<!DOCTYPE a>', 'sgml')).toBe('xml-declaration-refused')
  })

  it('refuses the billion laughs without expanding anything', () => {
    const lol = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;">]><lolz>&lol2;</lolz>'
    expect(parseMarkup(lol, 'xml')).toEqual({ ok: false, code: 'xml-declaration-refused', line: 1 })
  })

  it('expands only the five predefined entities and valid character references', () => {
    expect(code('<a>&nbsp;</a>')).toBe('xml-bad-entity')
    expect(code('<a>&amp</a>')).toBe('xml-bad-entity')
    expect(code('<a>AT&T</a>')).toBe('xml-bad-entity')
    expect(code('<a>&#0;</a>')).toBe('xml-bad-entity')
    expect(code('<a>&#xD800;</a>')).toBe('xml-bad-entity')
    expect(code('<a>&#x110000;</a>')).toBe('xml-bad-entity')
    expect(code('<a b="&ext;"/>')).toBe('xml-bad-entity')
  })

  it('refuses malformed and truncated documents', () => {
    expect(code('<a><b></a></b>')).toBe('xml-malformed')
    expect(code('<a/><b/>')).toBe('xml-malformed')
    expect(code('text<a/>')).toBe('xml-malformed')
    expect(code('<a/>text')).toBe('xml-malformed')
    expect(code('<a b="<"/>')).toBe('xml-malformed')
    expect(code('<1a/>')).toBe('xml-malformed')
    expect(code('')).toBe('xml-truncated')
    expect(code('<a><b>')).toBe('xml-truncated')
    expect(code('<a><b')).toBe('xml-truncated')
    expect(code('<a></b')).toBe('xml-truncated')
    expect(code('<a><!-- no end')).toBe('xml-truncated')
    expect(code('<a><![CDATA[ no end')).toBe('xml-truncated')
    expect(code('<?xml no end')).toBe('xml-truncated')
    expect(code('<')).toBe('xml-truncated')
  })

  it('bounds nesting depth', () => {
    const ok = '<a>'.repeat(MAX_DEPTH) + '</a>'.repeat(MAX_DEPTH)
    const deep = '<a>'.repeat(MAX_DEPTH + 1) + '</a>'.repeat(MAX_DEPTH + 1)
    expect(code(ok)).toBeUndefined()
    expect(code(deep)).toBe('xml-too-deep')
    expect(code('<A>'.repeat(10_000) + '</A>', 'sgml')).toBe('xml-too-deep')
  })
})

describe('parseMarkup, SGML (OFX 1.x)', () => {
  it('closes leaf elements at the next tag and containers at their closing tag', () => {
    const r = root('HEADER:IGNORED\n<OFX>\n<STMTTRN>\n<trnamt>-1,00\n<NAME>A & B &amp; C &foo; 1 < 2\n</STMTTRN>\n<X>after\n</OFX>', 'sgml')
    expect(r.name).toBe('OFX')
    expect(r.children.map((c) => c.name)).toEqual(['STMTTRN', 'X'])
    expect(textAt(r, 'STMTTRN/TRNAMT')).toBe('-1,00')
    expect(textAt(r, 'STMTTRN/NAME')).toBe('A & B & C &foo; 1 < 2')
    expect(at(r, 'STMTTRN/NAME')?.line).toBe(5)
    expect(textAt(r, 'X')).toBe('after')
  })

  it('implicitly closes elements left open inside a closed container, and ignores stray closing tags', () => {
    const r = root('<OFX><A><B>x</NOPE><C>y</A><D>z</OFX>', 'sgml')
    expect(r.children.map((c) => c.name)).toEqual(['A', 'D'])
    expect(at(r, 'A')?.children.map((c) => [c.name, c.text])).toEqual([['B', 'x'], ['C', 'y']])
  })

  it('closes aggregates a content model names, where the next element shows they ended', () => {
    const model = new Map([
      ['R', new Set(['LIST', 'BAL'])],
      ['LIST', new Set(['ITEM'])],
      ['ITEM', new Set(['V'])],
    ])
    const r = parseMarkup('<R><LIST><ITEM><V>1<ITEM><V>2<EXT>e<BAL>9</R>', 'sgml', { contentModel: model })
    if (!r.ok) expect.fail(r.code)
    expect(r.root.children.map((c) => c.name)).toEqual(['LIST', 'BAL'])
    expect(at(r.root, 'LIST')?.children.map((c) => c.children.map((g) => [g.name, g.text]))).toEqual([[['V', '1']], [['V', '2'], ['EXT', 'e']]])
    expect(textAt(r.root, 'BAL')).toBe('9')
    // Without the model the never-closed names are leaves.
    expect(root('<R><LIST><ITEM><V>1<BAL>9</R>', 'sgml').children.map((c) => c.name)).toEqual(['LIST', 'ITEM', 'V', 'BAL'])
    // XML ignores it.
    expect(code('<R><LIST></R>', 'xml')).toBe('xml-malformed')
  })

  it('refuses a document whose root is never closed', () => {
    expect(code('<OFX><A>1', 'sgml')).toBe('xml-truncated')
    expect(code('no markup at all', 'sgml')).toBe('xml-truncated')
  })
})
