/// <reference types="node" />
// Two guards on the design system: the CSS variables match the design system's tokens.json, and
// no file in src/ holds a literal colour except tokens.css (spec §14.3: tokens only).
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = fileURLToPath(new URL('.', import.meta.url))
const src = join(here, '..')
const tokensCss = readFileSync(join(here, 'tokens.css'), 'utf8')
const tokensJson = JSON.parse(readFileSync(join(src, '../../../design/system/project/tokens.json'), 'utf8')) as TokensJson

interface Themed {
  name: string
  value: { dark: string; light: string }
}
interface Plain {
  name: string
  value: string
}
interface TypeStyle {
  name: string
  fontSize: string
  lineHeight: number
  fontWeight: number
  letterSpacing?: string
}
interface TokensJson {
  color: { tokens: Themed[] }
  shadow: { tokens: Themed[] }
  spacing: { tokens: Plain[] }
  radius: { tokens: Plain[] }
  size: { tokens: Plain[] }
  motion: { tokens: Plain[] }
  avatar: { tokens: Plain[] }
  type: { families: Record<string, string>; groups: { family: string; styles: TypeStyle[] }[] }
}

/** The declarations of the first rule whose selector list matches exactly. */
function block(selector: string): Map<string, string> {
  const at = tokensCss.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`No rule for ${selector}`)
  const body = tokensCss.slice(tokensCss.indexOf('{', at) + 1, tokensCss.indexOf('}', at))
  const vars = new Map<string, string>()
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars.set(m[1], m[2].trim())
  return vars
}

const dark = block(":root,\n:root[data-theme='dark']")
const light = block(":root[data-theme='light']")
const shared = block(':root')

describe('tokens.css', () => {
  it('has every colour and shadow of tokens.json in both themes, with the same value', () => {
    for (const t of [...tokensJson.color.tokens, ...tokensJson.shadow.tokens]) {
      expect(dark.get(`--${t.name}`), `${t.name} (dark)`).toBe(t.value.dark)
      expect(light.get(`--${t.name}`), `${t.name} (light)`).toBe(t.value.light)
    }
  })

  it('has the same variables in both themes', () => {
    expect([...light.keys()].sort()).toEqual([...dark.keys()].sort())
  })

  it('has the families, type styles, spacing and radii of tokens.json', () => {
    for (const [name, value] of Object.entries(tokensJson.type.families)) expect(shared.get(`--font-${name}`)).toBe(value)
    for (const group of tokensJson.type.groups) {
      for (const s of group.styles) {
        expect(shared.get(`--type-${s.name}`), s.name).toBe(`${s.fontWeight} ${s.fontSize}/${s.lineHeight} var(--font-${group.family})`)
        expect(shared.get(`--type-${s.name}-size`), s.name).toBe(s.fontSize)
        expect(shared.get(`--type-${s.name}-tracking`), s.name).toBe(s.letterSpacing ?? 'normal')
      }
    }
    for (const t of [...tokensJson.spacing.tokens, ...tokensJson.radius.tokens]) expect(shared.get(`--${t.name}`), t.name).toBe(t.value)
  })

  it('has the sizes, motion and avatar fills of tokens.json', () => {
    for (const t of [...tokensJson.size.tokens, ...tokensJson.motion.tokens, ...tokensJson.avatar.tokens]) {
      expect(shared.get(`--${t.name}`), t.name).toBe(t.value)
    }
  })

  it('declares no variable that tokens.json lacks', () => {
    const known = new Set<string>([
      ...[...tokensJson.color.tokens, ...tokensJson.shadow.tokens].map((t) => `--${t.name}`),
      ...[...tokensJson.spacing.tokens, ...tokensJson.radius.tokens, ...tokensJson.size.tokens, ...tokensJson.motion.tokens, ...tokensJson.avatar.tokens].map((t) => `--${t.name}`),
      ...Object.keys(tokensJson.type.families).map((name) => `--font-${name}`),
      ...tokensJson.type.groups.flatMap((g) => g.styles.flatMap((s) => [`--type-${s.name}`, `--type-${s.name}-size`, `--type-${s.name}-tracking`])),
    ])
    const declared = [...dark.keys(), ...light.keys(), ...shared.keys()]
    expect(declared.filter((name) => !known.has(name))).toEqual([])
  })
})

// Hex (#abc, #aabbcc, #aabbccdd) and colour functions. Not matched: `#` in ids or URLs followed by
// a non-hex letter, and words like "rgb" outside a call.
const LITERAL_COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return files(path)
    return /\.(css|tsx?)$/.test(e.name) ? [path] : []
  })
}

describe('literal colours', () => {
  it('appear nowhere in src/ outside tokens.css', () => {
    const allowed = new Set([join(here, 'tokens.css'), fileURLToPath(import.meta.url)])
    const found: string[] = []
    for (const file of files(src)) {
      if (allowed.has(file)) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const m of line.matchAll(LITERAL_COLOUR)) found.push(`${relative(src, file)}:${i + 1}: ${m[0]}`)
        })
    }
    expect(found).toEqual([])
  })

  it('are caught in every form the check claims to catch', () => {
    const samples = ['#fff', '#0a0a0b', '#0a0a0b80', 'rgb(0 0 0)', 'rgba(0,0,0,.5)', 'hsl(10 20% 30%)', 'oklch(0.5 0.1 200)']
    for (const s of samples) expect(s.match(LITERAL_COLOUR), s).not.toBeNull()
    for (const s of ['#main', 'href="#top"', 'var(--accent)', 'color-mix(in srgb, var(--accent) 50%, transparent)']) {
      expect(s.match(LITERAL_COLOUR), s).toBeNull()
    }
  })
})

// The sizes the design system names (README, "Tokens and literal sizes"): control heights, the
// sidebar and content widths. Hairlines, breakpoints and one-off layout values may stay literal.
const NAMED_SIZE = /\b(?:min-)?height:\s*(?:36|30|24)px|\b(?:236|1180)px/g

describe('literal sizes', () => {
  it('do not repeat a size token in the style sheets', () => {
    const found: string[] = []
    for (const file of files(src)) {
      if (!file.endsWith('.css') || file === join(here, 'tokens.css')) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const m of line.matchAll(NAMED_SIZE)) found.push(`${relative(src, file)}:${i + 1}: ${m[0]}`)
        })
    }
    expect(found).toEqual([])
  })
})
