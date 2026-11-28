import { describe, expect, mock, test } from 'bun:test'

// mcpMoney imports `payload` (APIError only); the real package can't load under bun test.
mock.module('payload', () => ({ APIError: class APIError extends Error {} }))

const { GENERIC_TOOL_ERROR, isCallerFacingError, publicErrorMessage } = await import('./publicError')
const { runAsMcp } = await import('@/lib/payload/access/mcpMoney')

class Http extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

const quiet = <T>(fn: () => T): T => {
  const orig = console.error
  console.error = () => {}
  try {
    return fn()
  } finally {
    console.error = orig
  }
}

describe('publicErrorMessage (#13)', () => {
  test('caller-facing 4xx messages pass, MCP or not', () => {
    const gate = new Http("Task can't complete yet; still open: x", 400)
    expect(isCallerFacingError(gate)).toBe(true)
    expect(publicErrorMessage(gate)).toBe(gate.message)
    expect(runAsMcp(() => publicErrorMessage(gate))).toBe(gate.message)
    expect(runAsMcp(() => publicErrorMessage(new Http('Not Found', 404)))).toBe('Not Found')
  })

  test('unexpected errors are generic under MCP', () => {
    const raw = new Error('E11000 duplicate key error collection: prod.tasks index: _id_ dup key')
    expect(quiet(() => runAsMcp(() => publicErrorMessage(raw)))).toBe(GENERIC_TOOL_ERROR)
    expect(quiet(() => runAsMcp(() => publicErrorMessage(raw, 'Failed to create milestone')))).toBe(
      'Failed to create milestone',
    )
    expect(quiet(() => runAsMcp(() => publicErrorMessage(new Http('upstream', 502))))).toBe(GENERIC_TOOL_ERROR)
  })

  test('outside MCP (staff dashboard) the raw message is kept', () => {
    const raw = new Error('Stripe: No such customer')
    expect(publicErrorMessage(raw, 'Failed')).toBe('Stripe: No such customer')
    expect(publicErrorMessage('not an error', 'Failed')).toBe('Failed')
  })
})
