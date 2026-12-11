// Resolution for the importer: a raw description in, the merchant and the category out, the
// merchant created on first sight. One resolver per import run, used inside the run's database
// transaction; it caches what it has looked up, so a 5,000-row file costs one lookup per
// distinct description and one per distinct key.
import type { Category } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { MerchantStore } from '../stores/merchants.js'
import { directionOf, refineKind, ruleCategory } from './match.js'
import { normaliseDescription } from './normalise.js'
import { BUILTIN_RULES } from './rules.js'
import type { MerchantRule, MovementKind, NormalisedDescription } from './types.js'

export interface Resolution {
  merchantId: string
  /** The merchant's category, or `other` while no rule, model or person has given it one. */
  category: Category
  /** This description's normalised key: the merchant's own key, or one of its aliases. */
  key: string
  /** The movement's kind; a transfer takes its direction from the amount. */
  kind: MovementKind
}

/** Past this many distinct descriptions the description cache starts again; keys stay cached. */
const DESCRIPTION_CACHE_LIMIT = 20_000

export class MerchantResolver {
  private readonly merchants: MerchantStore
  private readonly byKey = new Map<string, { merchantId: string; category: Category | null }>()
  private readonly byDescription = new Map<string, NormalisedDescription>()

  constructor(
    db: Db,
    private readonly rules: readonly MerchantRule[] = BUILTIN_RULES,
  ) {
    this.merchants = new MerchantStore(db)
  }

  /**
   * The merchant for one description. A known key or alias resolves to its merchant and that
   * merchant's category as it stands, whoever set it; a rule never overrides it here. A new key
   * creates the merchant, with the built-in rules' category (source `rule`) or none.
   */
  resolve(description: string, amountMinor: number | undefined, now: string): Resolution {
    const normalised = this.normalise(description)
    const kind = refineKind(normalised.kind, amountMinor)
    let merchant = this.byKey.get(normalised.key)
    if (merchant === undefined) {
      const found =
        this.merchants.findByKey(normalised.key) ??
        this.merchants.create(
          {
            key: normalised.key,
            name: normalised.name,
            category: ruleCategory(
              { key: normalised.key, text: normalised.text, kind, direction: directionOf(kind, amountMinor) },
              this.rules,
            ),
            categorySource: 'rule',
          },
          now,
        )
      merchant = { merchantId: found.id, category: found.category }
      this.byKey.set(normalised.key, merchant)
    }
    return { merchantId: merchant.merchantId, category: merchant.category ?? 'other', key: normalised.key, kind }
  }

  private normalise(description: string): NormalisedDescription {
    let normalised = this.byDescription.get(description)
    if (normalised === undefined) {
      if (this.byDescription.size >= DESCRIPTION_CACHE_LIMIT) this.byDescription.clear()
      normalised = normaliseDescription(description)
      this.byDescription.set(description, normalised)
    }
    return normalised
  }
}
