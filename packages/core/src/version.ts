import { readFileSync } from 'node:fs'
import { z } from 'zod'

// Resolves to packages/core/package.json from both src/ and dist/.
const pkg = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')))

export const CORE_VERSION = pkg.version
