import type { MessageStructureObject } from 'imapflow'
import { PARSE_LIMITS, type PartStructure } from '../parse/index.js'

/** imapflow's BODYSTRUCTURE as the parser's. Two levels past the parser's limit are kept, so that it sees it is passed. */
export function partStructure(node: MessageStructureObject, depth = 0): PartStructure {
  const multipart = node.type.startsWith('multipart/')
  return {
    type: node.type,
    params: { ...node.parameters },
    disposition: node.disposition ?? '',
    dispositionParams: { ...node.dispositionParameters },
    contentId: node.id ?? null,
    encoding: node.encoding ?? '',
    size: node.size ?? 0,
    // An attached message has a child too: what is inside it. It is listed, not opened.
    children: multipart && depth <= PARSE_LIMITS.depth + 1 ? (node.childNodes ?? []).map((c) => partStructure(c, depth + 1)) : [],
  }
}
