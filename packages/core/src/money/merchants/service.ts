// What the user can do to merchants (spec §7.6 step 3), for the API to call. A user's choice is
// stored on the merchant (category with source `user`, aliases, notes) and always wins over the
// built-in rules; a category the user gave one transaction is never overwritten by any of this.
import type { Category, Merchant } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { MerchantStore } from '../stores/merchants.js'
import { TransactionStore } from '../stores/transactions.js'
import { directionOf, refineKind, ruleCategory } from './match.js'
import { normaliseDescription } from './normalise.js'
import { MerchantResolver } from './resolve.js'
import { BUILTIN_RULES } from './rules.js'
import type { MerchantRule } from './types.js'

export interface MerchantChange {
  merchant: Merchant
  /** Transactions whose category changed as a result. */
  transactionsChanged: number
}

export interface RuleRerun {
  merchantsChanged: number
  transactionsChanged: number
}

const PAGE = 10_000

export class MerchantService {
  private readonly merchants: MerchantStore
  private readonly transactions: TransactionStore

  constructor(
    private readonly db: Db,
    private readonly rules: readonly MerchantRule[] = BUILTIN_RULES,
  ) {
    this.merchants = new MerchantStore(db)
    this.transactions = new TransactionStore(db)
  }

  /** A resolver for one import run. */
  resolver(): MerchantResolver {
    return new MerchantResolver(this.db, this.rules)
  }

  /**
   * "This merchant is groceries": the user's category, applied to its past transactions except
   * those the user categorised one by one. Rule re-runs leave it alone from now on.
   */
  setCategory(merchantId: string, category: Category, now: string): MerchantChange | undefined {
    return this.db.transaction(() => {
      if (!this.merchants.get(merchantId)) return undefined
      this.merchants.setCategory(merchantId, category, 'user', now)
      return this.changed(merchantId, this.transactions.applyMerchantCategory(merchantId, category))
    })()
  }

  /** Withdraws the user's category: the merchant goes back to what the built-in rules say. */
  clearCategory(merchantId: string, now: string): MerchantChange | undefined {
    return this.db.transaction(() => {
      const merchant = this.merchants.get(merchantId)
      if (!merchant) return undefined
      const category = this.ruleCategoryFor(merchant)
      this.merchants.setCategory(merchantId, category, 'rule', now)
      return this.changed(merchantId, this.transactions.applyMerchantCategory(merchantId, category ?? 'other'))
    })()
  }

  /** The display name only; the key, and so what resolves to the merchant, does not change. */
  rename(merchantId: string, name: string, now: string): Merchant | undefined {
    const trimmed = name.trim()
    if (trimmed === '') throw new RangeError('A merchant name cannot be empty')
    return this.merchants.update(merchantId, { name: trimmed }, now)
  }

  /** The user's note on a merchant (an entity note, spec §10.4). Empty clears it. */
  setNotes(merchantId: string, notes: string | null, now: string): Merchant | undefined {
    const trimmed = notes?.trim() ?? ''
    return this.merchants.update(merchantId, { notes: trimmed === '' ? null : trimmed }, now)
  }

  /**
   * "These two are the same": `mergedId`'s key and aliases now resolve to `keepId`, its
   * transactions move over and take the kept merchant's category (unless categorised one by
   * one). A user category on either side wins over a rule category on the other.
   */
  merge(keepId: string, mergedId: string, now: string): MerchantChange | undefined {
    return this.db.transaction(() => {
      const keep = this.merchants.get(keepId)
      const merged = this.merchants.get(mergedId)
      if (!keep || !merged) return undefined
      if (keepId === mergedId) return { merchant: keep, transactionsChanged: 0 }
      if (merged.categorySource === 'user' && keep.categorySource !== 'user' && merged.category !== null) {
        this.merchants.setCategory(keepId, merged.category, 'user', now)
      }
      const result = this.merchants.merge(keepId, mergedId, now) as Merchant
      const changed = result.category === null ? 0 : this.transactions.applyMerchantCategory(keepId, result.category)
      return this.changed(keepId, changed)
    })()
  }

  /**
   * Undoes a merge for one alias: the key becomes a merchant of its own again (with the rules'
   * category), and the transactions whose description normalises to it move back. A category
   * the user had given the merged merchant before the merge is not remembered.
   */
  detachAlias(merchantId: string, aliasKey: string, now: string): MerchantChange | undefined {
    return this.db.transaction(() => {
      const owner = this.merchants.get(merchantId)
      if (!owner || !owner.aliases.includes(aliasKey)) return undefined
      this.merchants.removeAlias(aliasKey, now)
      const moving = this.allTransactions(merchantId).filter((t) => normaliseDescription(t.description).key === aliasKey)
      const sample = moving[0]
      const normalised = normaliseDescription(sample?.description ?? aliasKey)
      const kind = refineKind(normalised.kind, sample?.amountMinor)
      const category = ruleCategory(
        { key: aliasKey, text: normalised.text, kind, direction: directionOf(kind, sample?.amountMinor) },
        this.rules,
      )
      const name = normalised.key === aliasKey ? normalised.name : aliasKey
      const created = this.merchants.create({ key: aliasKey, name, category, categorySource: 'rule' }, now)
      for (const t of moving) this.transactions.setMerchant(t.id, created.id)
      return this.changed(created.id, this.transactions.applyMerchantCategory(created.id, category ?? 'other'))
    })()
  }

  /**
   * Runs the built-in rules again over every merchant whose category came from a rule or is
   * missing, after an update changed the table. Merchants categorised by the user or by the
   * model are left alone. Idempotent: a second run changes nothing.
   */
  reapplyRules(now: string): RuleRerun {
    return this.db.transaction(() => {
      let merchantsChanged = 0
      let transactionsChanged = 0
      for (const merchant of this.merchants.list()) {
        if (merchant.categorySource === 'user' || merchant.categorySource === 'model') continue
        const category = this.ruleCategoryFor(merchant)
        if (category !== merchant.category) {
          this.merchants.setCategory(merchant.id, category, 'rule', now)
          merchantsChanged++
        }
        transactionsChanged += this.transactions.applyMerchantCategory(merchant.id, category ?? 'other')
      }
      return { merchantsChanged, transactionsChanged }
    })()
  }

  /** Merchants no rule, model or person has categorised: what the model step (stage 4) will fill. */
  uncategorised(): Merchant[] {
    return this.merchants.list().filter((m) => m.category === null)
  }

  /**
   * What the built-in rules say about a merchant. Rules can depend on the movement (direction,
   * kind, words outside the key), which the merchant row does not keep, so they are read from
   * its latest transaction; a merchant without transactions is judged on its key alone.
   */
  ruleCategoryFor(merchant: Merchant): Category | null {
    const latest = this.transactions.list({ merchantId: merchant.id }, { limit: 1 })[0]
    const normalised = normaliseDescription(latest?.description ?? merchant.key)
    const kind = refineKind(normalised.kind, latest?.amountMinor)
    return ruleCategory(
      { key: merchant.key, text: normalised.text, kind, direction: directionOf(kind, latest?.amountMinor) },
      this.rules,
    )
  }

  private changed(merchantId: string, transactionsChanged: number): MerchantChange {
    return { merchant: this.merchants.get(merchantId) as Merchant, transactionsChanged }
  }

  private allTransactions(merchantId: string) {
    const all = []
    for (let offset = 0; ; offset += PAGE) {
      const page = this.transactions.list({ merchantId }, { limit: PAGE, offset })
      all.push(...page)
      if (page.length < PAGE) return all
    }
  }
}
