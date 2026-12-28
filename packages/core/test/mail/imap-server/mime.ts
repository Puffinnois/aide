// The scripted server's own reading of a message: where each part is, and its BODYSTRUCTURE.
// Written apart from the parser under test, so that one cannot hide a mistake of the other. It
// reads well-formed messages; on broken ones it answers something a server could.

const CRLF2 = Buffer.from('\r\n\r\n')
const text = (b: Buffer) => b.toString('latin1')
const bytes = (s: string) => Buffer.from(s, 'latin1')

interface Field {
  value: string
  params: [string, string][]
}

export interface ServerPart {
  /** Headers with the blank line that ends them. */
  header: Buffer
  body: Buffer
  type: Field
  disposition: Field | undefined
  encoding: string
  contentId: string | undefined
  children: ServerPart[]
}

function parseField(raw: string): Field {
  const [value = '', ...rest] = raw.match(/(?:"(?:\\.|[^"\\])*"|[^;"])+/g) ?? []
  const params = rest.flatMap((p): [string, string][] => {
    const m = /^\s*([^=\s]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|(.*?))\s*$/s.exec(p)
    return m ? [[m[1] as string, (m[2]?.replace(/\\(.)/g, '$1') ?? m[3]) as string]] : []
  })
  return { value: value.trim().toLowerCase(), params }
}

export function parseMessage(raw: Buffer): ServerPart {
  const startsBlank = raw.subarray(0, 2).equals(Buffer.from('\r\n'))
  const gap = startsBlank ? -2 : raw.indexOf(CRLF2)
  const end = gap === -1 ? raw.length : gap + 4
  const header = raw.subarray(0, end)
  const body = raw.subarray(end)
  const fields = text(header).replace(/\r\n[ \t]+/g, ' ').split('\r\n')
  const get = (name: string) => fields.find((f) => f.toLowerCase().startsWith(`${name}:`))?.slice(name.length + 1).trim()

  const declared = parseField(get('content-type') ?? '')
  const type = /^[\w-]+\/[\w.+-]+$/.test(declared.value) ? declared : { value: 'text/plain', params: [['charset', 'us-ascii']] as [string, string][] }
  const disposition = get('content-disposition')
  const part: ServerPart = {
    header,
    body,
    type,
    disposition: disposition === undefined ? undefined : parseField(disposition),
    encoding: get('content-transfer-encoding')?.toLowerCase() ?? '7bit',
    contentId: get('content-id'),
    children: [],
  }
  const boundary = type.params.find(([k]) => k.toLowerCase() === 'boundary')?.[1]
  if (type.value.startsWith('multipart/') && boundary !== undefined) {
    // Each delimiter owns the line break before it.
    const delimiter = `\r\n--${boundary}`
    const whole = `\r\n${text(body)}`
    let at = whole.indexOf(delimiter)
    while (at >= 0 && !whole.startsWith('--', at + delimiter.length)) {
      const next = whole.indexOf(delimiter, at + delimiter.length)
      const from = whole.indexOf('\r\n', at + delimiter.length)
      if (from < 0) break
      part.children.push(parseMessage(bytes(whole.slice(from + 2, next < 0 ? undefined : Math.max(from + 2, next)))))
      at = next
    }
  }
  return part
}

/** BODY[1.2]: the body of that part. A message that is not a multipart has one part, "1". */
export function findPart(root: ServerPart, number: string): ServerPart | undefined {
  let part: ServerPart | undefined = root
  for (const [depth, n] of number.split('.').map(Number).entries()) {
    if (part === undefined) return undefined
    if (part.children.length > 0) part = part.children[n - 1]
    else if (n !== 1 || depth > 0) return undefined
  }
  return part
}

/** An IMAP nstring: a literal as soon as quotes cannot hold it, as real servers do. */
const string = (s: string | undefined): string => (s === undefined ? 'NIL' : /^[\x20-\x7e]*$/.test(s) ? `"${s.replace(/["\\]/g, '\\$&')}"` : `{${s.length}}\r\n${s}`)
const list = (params: [string, string][]): string => (params.length === 0 ? 'NIL' : `(${params.flat().map(string).join(' ')})`)
const dispositionOf = (d: Field | undefined): string => (d === undefined ? 'NIL' : `(${string(d.value)} ${list(d.params)})`)

/** In latin1: one character for each byte sent. */
export function bodyStructure(part: ServerPart): string {
  const [major = '', minor = ''] = part.type.value.toUpperCase().split('/')
  if (part.children.length > 0) {
    return `(${part.children.map(bodyStructure).join('')} ${string(minor)} ${list(part.type.params)} ${dispositionOf(part.disposition)} NIL NIL)`
  }
  const lines = text(part.body).split('\r\n').length - 1
  // A multipart whose boundary never appears has no part to describe.
  const [shownMajor, shownMinor] = major === 'MULTIPART' ? ['TEXT', 'PLAIN'] : [major, minor]
  const basic = `${string(shownMajor)} ${string(shownMinor)} ${list(part.type.params)} ${string(part.contentId)} NIL ${string(part.encoding.toUpperCase())} ${part.body.length}`
  const more = part.type.value === 'message/rfc822' ? ` NIL ${bodyStructure(parseMessage(part.body))} ${lines}` : shownMajor === 'TEXT' ? ` ${lines}` : ''
  return `(${basic}${more} NIL ${dispositionOf(part.disposition)} NIL NIL)`
}
