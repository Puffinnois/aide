// Character references of HTML (&eacute; &#233; &#xE9;). A fixed table: nothing is expanded
// from the message, and a reference never yields another one.

// U+00A0 to U+00FF, in order.
const LATIN1 = (
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot ' +
  'cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml ' +
  'Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ' +
  'ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
).split(' ')

// The names a browser also reads without the semicolon.
const LEGACY = new Map<string, string>([
  ...LATIN1.map((name, i): [string, string] => [name, String.fromCharCode(0xa0 + i)]),
  ['amp', '&'], ['AMP', '&'], ['lt', '<'], ['LT', '<'], ['gt', '>'], ['GT', '>'], ['quot', '"'], ['QUOT', '"'], ['COPY', '©'], ['REG', '®'],
])

const NAMED = new Map<string, string>([
  ...LEGACY,
  ['apos', "'"], ['OElig', 'Œ'], ['oelig', 'œ'], ['Scaron', 'Š'], ['scaron', 'š'], ['Yuml', 'Ÿ'], ['fnof', 'ƒ'], ['circ', 'ˆ'], ['tilde', '˜'],
  ['ensp', '\u2002'], ['emsp', '\u2003'], ['thinsp', '\u2009'], ['zwnj', '\u200c'], ['zwj', '\u200d'], ['lrm', '\u200e'], ['rlm', '\u200f'],
  ['ndash', '–'], ['mdash', '—'], ['lsquo', '‘'], ['rsquo', '’'], ['sbquo', '‚'], ['ldquo', '“'], ['rdquo', '”'], ['bdquo', '„'],
  ['dagger', '†'], ['Dagger', '‡'], ['bull', '•'], ['hellip', '…'], ['permil', '‰'], ['prime', '′'], ['Prime', '″'], ['lsaquo', '‹'],
  ['rsaquo', '›'], ['euro', '€'], ['trade', '™'], ['larr', '←'], ['uarr', '↑'], ['rarr', '→'], ['darr', '↓'], ['harr', '↔'], ['minus', '−'],
  ['ne', '≠'], ['le', '≤'], ['ge', '≥'], ['asymp', '≈'], ['infin', '∞'], ['radic', '√'], ['sum', '∑'], ['check', '✓'], ['star', '☆'],
  ['starf', '★'], ['hearts', '♥'], ['phone', '☎'], ['Tab', '\t'], ['NewLine', '\n'], ['excl', '!'], ['num', '#'], ['dollar', '$'],
  ['percnt', '%'], ['lpar', '('], ['rpar', ')'], ['ast', '*'], ['plus', '+'], ['comma', ','], ['period', '.'], ['sol', '/'], ['colon', ':'],
  ['semi', ';'], ['equals', '='], ['quest', '?'], ['commat', '@'], ['lsqb', '['], ['bsol', '\\'], ['rsqb', ']'], ['lowbar', '_'],
  ['grave', '`'], ['lcub', '{'], ['vert', '|'], ['verbar', '|'], ['rcub', '}'], ['hyphen', '‐'], ['dash', '‐'],
])

// What HTML makes of 0x80 to 0x9F: the Windows-1252 characters.
const C1 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'

function fromCode(digits: string, radix: number): string {
  let code = Number.parseInt(digits, radix)
  if (code >= 0x80 && code <= 0x9f) code = C1.charCodeAt(code - 0x80)
  if (code === 9 || code === 10 || code === 13) return ' '
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd'
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return ''
  return String.fromCodePoint(code)
}

const REFERENCE = /&(?:#(?:[xX]([0-9a-fA-F]{1,16})|([0-9]{1,16}))|([a-zA-Z][a-zA-Z0-9]{1,30}))(;?)/g

/**
 * Decodes the references of a text or, with `attribute`, of an attribute value, where a name
 * needs its semicolon: "?a=1&copy=2" is a query, not a copyright sign. What is not known stays
 * as written.
 */
export function decodeEntities(s: string, attribute = false): string {
  if (!s.includes('&')) return s
  return s.replace(REFERENCE, (all: string, hex: string | undefined, dec: string | undefined, name: string | undefined, semi: string) => {
    if (hex !== undefined) return fromCode(hex, 16)
    if (dec !== undefined) return fromCode(dec, 10)
    if (semi === '' && attribute) return all
    return (semi === '' ? LEGACY : NAMED).get(name as string) ?? all
  })
}
