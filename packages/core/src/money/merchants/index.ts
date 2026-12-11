// Merchants and categories (spec §7.6): normalisation, the built-in rule table, resolution for
// the importer and the user's corrections.
export { BRANDS, GENERIC_MERCHANTS, type Brand } from './brands.js'
export { directionOf, matchRule, refineKind, ruleCategory, ruleMatches } from './match.js'
export { foldDescription, MAX_DESCRIPTION_LENGTH, merchantKey, normaliseDescription } from './normalise.js'
export { MerchantResolver, type Resolution } from './resolve.js'
export { BUILTIN_RULES } from './rules.js'
export { MerchantService, type MerchantChange, type RuleRerun } from './service.js'
export {
  MOVEMENT_KINDS,
  type Direction,
  type MerchantRule,
  type MovementKind,
  type NormalisedDescription,
  type RuleContext,
  type RuleMatch,
} from './types.js'
