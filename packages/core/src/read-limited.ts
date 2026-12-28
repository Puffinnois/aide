// Reading an answer from the network without trusting its size.

/** The body as text, cut off past `limit` bytes; undefined when the stream fails. */
export async function readLimited(res: Response, limit: number): Promise<string | undefined | 'too-large'> {
  const declared = Number(res.headers.get('content-length') ?? '0')
  if (declared > limit) {
    await res.body?.cancel().catch(() => undefined)
    return 'too-large'
  }
  if (res.body === null) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel().catch(() => undefined)
        return 'too-large'
      }
      chunks.push(value)
    }
  } catch {
    return undefined
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}
