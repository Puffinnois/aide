// Mail parsing: bytes in, data out. Pure (spec §13): no file system, no clock, no network, limits
// on everything a sender controls, and no exception on any input.
export { snippetOf } from './clean.js'
export { attachmentPart, decodePart, parseFetched, textParts, type TextPart } from './fetched.js'
export { htmlToText, type HtmlText } from './html-to-text.js'
export { chooseText, extractPart, parseMessage } from './message.js'
export {
  PARSE_LIMITS,
  type ExtractedPart,
  type ExtractPartResult,
  type FetchedMessage,
  type FetchedPart,
  type ParsedAddress,
  type ParsedAttachment,
  type ParsedLink,
  type ParsedMessage,
  type ParseError,
  type ParseErrorCode,
  type ParseLimits,
  type ParseMessageResult,
  type ParseWarning,
  type ParseWarningCode,
  type PartStructure,
} from './types.js'
