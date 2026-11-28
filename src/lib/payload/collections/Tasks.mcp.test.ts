import { describe, expect, mock, test } from 'bun:test'

// The real `payload` package can't load under bun test (undici Agent); the hooks
// only need its APIError.
mock.module('payload', () => ({
  APIError: class APIError extends Error {
    constructor(
      message: string,
      public status = 500,
    ) {
      super(message)
    }
  },
}))

const { rejectMcpTrackedEdits } = await import('./Tasks')
const { runAsMcp } = await import('../access/mcpMoney')

const stored = {
  id: 't1',
  status: 'in-progress',
  ccqTaskId: 'T261103-120329',
  deliverables: [{ id: 'd1', text: 'Ship it', status: 'open', owner: 'dev' }],
  checklist: [{ id: 'c1', text: 'Build passes', status: 'done', owner: 'dev', proof: 'abc' }],
}

const call = (data: Record<string, unknown>, req: Record<string, unknown> = {}, operation = 'update') =>
  rejectMcpTrackedEdits({ data, originalDoc: stored, operation, req: { context: {}, ...req } } as any)

const bearer = { user: { id: 'u1', role: 'user', _strategy: 'oauth-access-token' } }
const apiKey = { user: { id: 'u1', role: 'admin', _strategy: 'api-key' } }
const browser = { user: { id: 'u1', role: 'admin', _strategy: 'local-jwt' } }

describe('Tasks rejectMcpTrackedEdits (R3: REST PATCH with bearer / API key)', () => {
  test('clearing ccqTaskId is refused for bearer and API-key callers', () => {
    expect(() => call({ ccqTaskId: null }, bearer)).toThrow(/can't be cleared/)
    expect(() => call({ ccqTaskId: '' }, apiKey)).toThrow(/can't be cleared/)
  })

  test('emptying a list with rows is refused', () => {
    expect(() => call({ deliverables: [] }, bearer)).toThrow(/can't be emptied/)
    expect(() => call({ checklist: [] }, apiKey)).toThrow(/can't be emptied/)
  })

  test('whole-list replace of a list with rows is refused (R1)', () => {
    expect(() => call({ deliverables: [{ text: 'Ship it', status: 'done' }] }, bearer)).toThrow(/replaced as a whole list/)
    expect(() =>
      call({ checklist: [{ id: 'c1', text: 'Build passes', status: 'done', owner: 'dev', proof: 'abc' }, { text: 'new' }] }, bearer),
    ).toThrow(/replaced as a whole list/)
  })

  test('restating the stored list unchanged is allowed', () => {
    expect(() => call({ deliverables: stored.deliverables, checklist: stored.checklist, title: 'x' }, bearer)).not.toThrow()
  })

  test('the AsyncLocalStorage MCP marker (server actions under runAsMcp) is covered', () => {
    expect(() => runAsMcp(() => call({ ccqTaskId: null }, browser))).toThrow(/can't be cleared/)
  })

  test('req.context.viaMcp is covered', () => {
    expect(() => call({ deliverables: [] }, { ...browser, context: { viaMcp: true } })).toThrow(/can't be emptied/)
  })

  test('staff browser sessions are unaffected', () => {
    expect(() => call({ ccqTaskId: null, deliverables: [] }, browser)).not.toThrow()
  })

  test('creates and unrelated MCP edits pass', () => {
    expect(() => call({ deliverables: [{ text: 'a' }] }, bearer, 'create')).not.toThrow()
    expect(() => call({ title: 'Renamed', status: 'in-progress' }, bearer)).not.toThrow()
  })
})
