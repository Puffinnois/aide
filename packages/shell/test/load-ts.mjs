// Loads a TypeScript module of the tests into plain Node, for e2e.mjs: Node strips the types itself,
// and "./x.js" between those modules is read as "./x.ts", as the compiler does. No dependency.
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** The hooks are there only while the module and what it imports load. */
export async function loadTestModule(path) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (/^\.{1,2}\/.+\.js$/.test(specifier) && context.parentURL?.endsWith('.ts')) {
        const url = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
        if (existsSync(url)) return { url: url.href, shortCircuit: true }
      }
      return next(specifier, context)
    },
    load(url, context, next) {
      if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, context)
      // `transform`: the test server uses parameter properties, which cannot merely be erased.
      const source = stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform' })
      return { format: 'module', source, shortCircuit: true }
    },
  })
  try {
    return await import(pathToFileURL(path).href)
  } finally {
    hooks.deregister()
  }
}
