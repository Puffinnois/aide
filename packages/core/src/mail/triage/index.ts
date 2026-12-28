// Triage stages 0 and 1 (spec §8.3): pure functions. MailService applies them to stored mail.
export { isNoReply, readHeaders, type HeaderProof, type Headers } from './headers.js'
export { isBank, rulesFor, senderValues, type SenderRule } from './rules.js'
export { correctionOf, triage, type Correction, type TriageQuestion } from './triage.js'
