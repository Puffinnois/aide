// Shipped community profiles: profiles/<country>/<bank>.json at the repository root, packaged
// with the app. Each file is validated against the schema; a bad file is reported and left out
// rather than stopping the core.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  csvProfileColumns,
  CsvProfileSchema,
  headerSignature,
  normaliseHeaderCell,
  type BankProfile,
  type CsvProfile,
} from '@aide/shared'
import { z } from 'zod'
import type { BankProfileStore } from '../stores/bank-profiles.js'

const MAX_PROFILE_BYTES = 64 * 1024

/** The file format of profiles/<country>/<bank>.json. */
export const ShippedProfileFileSchema = z.strictObject({
  /** Shown to the user, e.g. "Crédit Agricole". */
  name: z.string().trim().min(1).max(100),
  institution: z.string().trim().min(1).max(100),
  /** ISO 3166-1 alpha-2, upper case; the folder is the same code in lower case. */
  country: z.string().regex(/^[A-Z]{2}$/),
  /**
   * `unverified`: written from the bank's documented or commonly described export layout, not yet
   * checked against a real export. `verified`: someone confirmed it against a real export.
   */
  status: z.enum(['unverified', 'verified']),
  /** Where the layout comes from, for whoever checks it. */
  source: z.string().trim().min(1).max(1000),
  /** The header row exactly as the bank writes it, or null for an export without a header. */
  header: z.array(z.string().max(200)).min(2).max(64).nullable(),
  profile: CsvProfileSchema,
})
export type ShippedProfileFile = z.infer<typeof ShippedProfileFileSchema>

export interface ShippedProfile extends ShippedProfileFile {
  /** "<country>/<bank>", from the file's path. */
  id: string
  headerSignature: string | null
}

export interface ProfileProblem {
  /** Path relative to the profiles folder. */
  file: string
  problem: string
}

export interface LoadedProfiles {
  profiles: ShippedProfile[]
  problems: ProfileProblem[]
}

/**
 * The repository's profiles/ folder, for development and tests. A packaged app ships the folder
 * as a resource and passes its path to loadShippedProfiles instead.
 */
export function repositoryProfilesDir(): string {
  // Same depth from src/money/profiles and dist/money/profiles.
  return fileURLToPath(new URL('../../../../../profiles/', import.meta.url))
}

function checkFile(file: ShippedProfileFile, country: string): string | undefined {
  if (file.country.toLowerCase() !== country) return `country ${file.country} is not the folder ${country}`
  const p = file.profile
  if (p.hasHeader !== (file.header !== null)) return 'header must be given exactly when profile.hasHeader is true'
  if (file.header !== null) {
    if (headerSignature(file.header) === null) return 'header has fewer than two named columns'
    const names = new Set(file.header.map(normaliseHeaderCell))
    for (const column of csvProfileColumns(p)) {
      if (typeof column === 'string' && !names.has(normaliseHeaderCell(column))) return `column "${column}" is not in the header`
      if (typeof column === 'number' && column > file.header.length) return `column ${column} is past the header`
    }
  }
  return undefined
}

/** Reads and validates every profile under `dir`. Never throws; problems are returned. */
export function loadShippedProfiles(dir: string): LoadedProfiles {
  const profiles: ShippedProfile[] = []
  const problems: ProfileProblem[] = []
  let countries: string[]
  try {
    countries = readdirSync(dir).sort()
  } catch (e) {
    return { profiles, problems: [{ file: '.', problem: e instanceof Error ? e.message : 'unreadable' }] }
  }
  for (const country of countries) {
    const countryDir = join(dir, country)
    try {
      if (!statSync(countryDir).isDirectory()) continue
    } catch {
      continue
    }
    if (!/^[a-z]{2}$/.test(country)) {
      problems.push({ file: country, problem: 'folder name is not a two-letter country code' })
      continue
    }
    let files: string[]
    try {
      files = readdirSync(countryDir).sort()
    } catch (e) {
      problems.push({ file: country, problem: e instanceof Error ? e.message : 'unreadable' })
      continue
    }
    for (const name of files) {
      if (!name.endsWith('.json')) continue
      const rel = `${country}/${name}`
      const bank = name.slice(0, -'.json'.length)
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(bank)) {
        problems.push({ file: rel, problem: 'file name must be lower-case words joined by hyphens' })
        continue
      }
      try {
        const path = join(countryDir, name)
        if (statSync(path).size > MAX_PROFILE_BYTES) {
          problems.push({ file: rel, problem: `larger than ${MAX_PROFILE_BYTES} bytes` })
          continue
        }
        const parsed = ShippedProfileFileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
        if (!parsed.success) {
          problems.push({ file: rel, problem: z.prettifyError(parsed.error) })
          continue
        }
        const problem = checkFile(parsed.data, country)
        if (problem !== undefined) {
          problems.push({ file: rel, problem })
          continue
        }
        profiles.push({ ...parsed.data, id: `${country}/${bank}`, headerSignature: parsed.data.header === null ? null : headerSignature(parsed.data.header) })
      } catch (e) {
        problems.push({ file: rel, problem: e instanceof Error ? e.message : 'unreadable' })
      }
    }
  }
  return { profiles, problems }
}

// Key order does not matter when deciding whether a stored profile changed.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function unchanged(stored: BankProfile, p: ShippedProfile): boolean {
  return (
    stored.origin === 'shipped' &&
    stored.name === p.name &&
    stored.country === p.country &&
    stored.institution === p.institution &&
    stored.headerSignature === p.headerSignature &&
    canonical(stored.profile) === canonical(p.profile satisfies CsvProfile)
  )
}

/**
 * Brings the shipped rows of bank_profiles in line with the loaded files: new and changed ones are
 * saved, unchanged ones left alone, and shipped rows whose file is gone are deleted (an account
 * bound to one falls back to matching). User profiles are never touched.
 */
export function syncShippedProfiles(store: BankProfileStore, loaded: readonly ShippedProfile[], now: string): { saved: string[]; removed: string[] } {
  const saved: string[] = []
  const removed: string[] = []
  const ids = new Set(loaded.map((p) => p.id))
  for (const p of loaded) {
    const stored = store.get(p.id)
    if (stored !== undefined && unchanged(stored, p)) continue
    if (stored !== undefined && stored.origin === 'user') continue
    store.save(
      { id: p.id, name: p.name, origin: 'shipped', format: 'csv', country: p.country, institution: p.institution, headerSignature: p.headerSignature, profile: p.profile },
      now,
    )
    saved.push(p.id)
  }
  for (const stored of store.list('shipped')) {
    if (!ids.has(stored.id) && store.delete(stored.id)) removed.push(stored.id)
  }
  return { saved, removed }
}
