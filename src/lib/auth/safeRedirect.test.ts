import { describe, expect, test } from 'bun:test'

import { safeCallbackUrl } from './safeRedirect'

const FB = '/u/someone'

describe('safeCallbackUrl', () => {
  test('keeps same-origin paths with query and hash', () => {
    expect(safeCallbackUrl('/u/someone/invoices', FB)).toBe('/u/someone/invoices')
    expect(safeCallbackUrl('/c/acme?x=1#top', FB)).toBe('/c/acme?x=1#top')
  })

  test('falls back on empty or missing values', () => {
    expect(safeCallbackUrl(undefined, FB)).toBe(FB)
    expect(safeCallbackUrl(null, FB)).toBe(FB)
    expect(safeCallbackUrl('', FB)).toBe(FB)
  })

  test('rejects absolute and protocol-relative URLs', () => {
    for (const bad of [
      'https://example.com',
      'http://example.com/u/x',
      '//example.com',
      '//example.com/path',
      '/\\example.com',
      '/\\/example.com',
      'javascript:alert(1)',
      'example.com',
      '/\t/example.com',
      '/\n/example.com',
      ' //example.com',
    ]) {
      expect(safeCallbackUrl(bad, FB)).toBe(FB)
    }
  })
})
