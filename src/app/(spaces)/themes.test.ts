// src/app/(spaces)/themes.test.ts
import { expect, test, describe } from 'bun:test'
import { isThemeId, THEME_LIST, THEMES, DEFAULT_THEME, themeSelectOptions } from './themes'

describe('isThemeId', () => {
  test('accepts every id in the registry', () => {
    expect(THEME_LIST.length).toBeGreaterThan(0)
    for (const theme of THEME_LIST) {
      expect(isThemeId(theme.id)).toBe(true)
    }
  })

  test('rejects themes that were removed from the registry', () => {
    // These two ids are still stored on live user records; they must be
    // recognised as invalid so the Users beforeValidate hook coerces them.
    expect(isThemeId('emerald')).toBe(false)
    expect(isThemeId('void')).toBe(false)
  })

  test('rejects empty and non-string values', () => {
    expect(isThemeId('')).toBe(false)
    expect(isThemeId(null)).toBe(false)
    expect(isThemeId(undefined)).toBe(false)
    expect(isThemeId(0)).toBe(false)
    expect(isThemeId({})).toBe(false)
    expect(isThemeId([])).toBe(false)
    expect(isThemeId(true)).toBe(false)
  })

  test('rejects arbitrary unknown ids', () => {
    expect(isThemeId('nope')).toBe(false)
    expect(isThemeId('SONAR')).toBe(false)
    expect(isThemeId(' sonar')).toBe(false)
  })

  test('is not fooled by inherited Object.prototype keys', () => {
    // `id in THEMES` would otherwise report true for prototype members.
    expect(isThemeId('toString')).toBe(false)
    expect(isThemeId('constructor')).toBe(false)
    expect(isThemeId('hasOwnProperty')).toBe(false)
  })
})

describe('DEFAULT_THEME', () => {
  test('is itself a valid theme id', () => {
    // Invariant: the Users beforeValidate coercion writes DEFAULT_THEME, so if
    // this ever went stale the "fix" would store another invalid selection.
    expect(isThemeId(DEFAULT_THEME)).toBe(true)
  })

  test('resolves to a real theme definition', () => {
    expect(THEMES[DEFAULT_THEME]?.id).toBe(DEFAULT_THEME)
  })

  test('is offered by the Payload select options', () => {
    const values = themeSelectOptions().map((o) => o.value)
    expect(values).toContain(DEFAULT_THEME)
    expect(values.sort()).toEqual(THEME_LIST.map((t) => t.id).sort())
  })
})

// ─── Contrast (WCAG 2.x relative luminance) ──────────────────────────────────

function luminance(hex: string): number {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const isHex = (v: string) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)

describe('theme text contrast', () => {
  const TEXT = ['primary', 'secondary', 'tertiary', 'muted'] as const
  const BACKGROUNDS = ['--space-bg-base', '--space-bg-card'] as const
  const STATUS = ['ok', 'active', 'warn', 'hold', 'danger', 'idle'] as const

  for (const theme of THEME_LIST) {
    for (const bg of BACKGROUNDS) {
      for (const level of TEXT) {
        test(`${theme.id}: text-${level} is ≥ 4.5:1 on ${bg}`, () => {
          const fg = theme.vars[`--space-text-${level}`]
          const back = theme.vars[bg]
          expect(isHex(fg) && isHex(back)).toBe(true)
          expect(contrast(fg, back)).toBeGreaterThanOrEqual(4.5)
        })
      }
      // Status foregrounds are used as text on the client money views.
      for (const s of STATUS) {
        test(`${theme.id}: status-${s} is ≥ 4.5:1 on ${bg}`, () => {
          expect(contrast(theme.vars[`--space-status-${s}`], theme.vars[bg])).toBeGreaterThanOrEqual(4.5)
        })
      }
    }

    test(`${theme.id}: text ramp steps down primary → secondary → tertiary → muted`, () => {
      const bg = theme.vars['--space-bg-base']
      const [p, s, t, m] = TEXT.map((l) => contrast(theme.vars[`--space-text-${l}`], bg))
      expect(p).toBeGreaterThan(s)
      expect(s).toBeGreaterThan(t)
      expect(t).toBeGreaterThan(m)
    })

    if (theme.mode === 'dark') {
      test(`${theme.id}: secondary text is brighter than tertiary`, () => {
        expect(luminance(theme.vars['--space-text-secondary'])).toBeGreaterThan(
          luminance(theme.vars['--space-text-tertiary']),
        )
      })
    }
  }
})
