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

const {
  CLIENT_ACCOUNT_MCP_MONEY,
  MONEY_RECALC_CONTEXT,
  RETAINER_MCP_MONEY,
  rejectMcpMoneyWrites,
  rejectMcpPackageLineTermEdits,
  runAsMcp,
  runOutsideMcp,
} = await import('./mcpMoney')

const call = (
  hook: ReturnType<typeof rejectMcpMoneyWrites>,
  data: Record<string, unknown>,
  originalDoc: Record<string, unknown>,
  context: Record<string, unknown> = {},
) => hook({ data, originalDoc, operation: 'update', req: { context } } as any)

const retainers = rejectMcpMoneyWrites('retainers', RETAINER_MCP_MONEY)
const accounts = rejectMcpMoneyWrites('client-accounts', CLIENT_ACCOUNT_MCP_MONEY)

const retainer = { id: 'r1', status: 'active', tier: 'growth', hoursPerMonth: 20, monthlyFee: 2000, deactivateOn: null }
const account = { id: 'c1', stripeCustomerId: 'cus_1', defaultPaymentConfig: 'pmc_1', accountBalance: 500 }

describe('MCP money lock covers plan shape and account billing fields (audit 2026-11-24)', () => {
  for (const [field, value] of [
    ['status', 'inactive'],
    ['tier', 'enterprise'],
    ['hoursPerMonth', 40],
    ['pendingTier', 'basic'],
    ['pendingHoursPerMonth', 10],
    ['deactivateOn', '2026-12-10T00:00:00.000Z'],
  ] as const) {
    test(`retainers.${field} is refused over MCP`, () => {
      expect(() => runAsMcp(() => call(retainers, { [field]: value }, retainer))).toThrow(field)
    })
  }

  for (const [field, value] of [
    ['defaultPaymentConfig', 'pmc_2'],
    ['accountBalance', 0],
  ] as const) {
    test(`client-accounts.${field} is refused over MCP`, () => {
      expect(() => runAsMcp(() => call(accounts, { [field]: value }, account))).toThrow(field)
    })
  }

  test('unchanged values and non-money fields pass over MCP', () => {
    expect(() => runAsMcp(() => call(retainers, { status: 'active', recapDrafts: [] }, retainer))).not.toThrow()
    expect(() => runAsMcp(() => call(accounts, { name: 'x', accountBalance: 500 }, account))).not.toThrow()
  })

  test('the balance hook recalc (MONEY_RECALC_CONTEXT) may rewrite accountBalance, nothing else', () => {
    expect(() =>
      runAsMcp(() => call(accounts, { accountBalance: 0, totalOrders: 3 }, account, { ...MONEY_RECALC_CONTEXT })),
    ).not.toThrow()
    expect(() =>
      runAsMcp(() => call(accounts, { defaultPaymentConfig: 'pmc_2' }, account, { ...MONEY_RECALC_CONTEXT })),
    ).toThrow('defaultPaymentConfig')
  })

  test('non-MCP writes and settleRetainer (runOutsideMcp) are unaffected', () => {
    expect(() => call(retainers, { status: 'inactive', tier: 'basic' }, retainer)).not.toThrow()
    expect(() => call(accounts, { accountBalance: 0, defaultPaymentConfig: 'pmc_2' }, account)).not.toThrow()
    expect(() =>
      runAsMcp(() => runOutsideMcp(() => call(retainers, { status: 'inactive', deactivateOn: null }, retainer))),
    ).not.toThrow()
  })
})

describe('package line terms are locked for MCP updates (#11)', () => {
  const pkg = {
    lineItems: [{ id: 'l1', name: 'Build', quantity: 1, hours: 10, sourceServiceItem: 'si1', isRecurring: false }],
  }
  const run = (data: Record<string, unknown>, operation = 'update', mcp = true) => {
    const call = () => rejectMcpPackageLineTermEdits({ data, originalDoc: pkg, operation, req: { context: {} } } as any)
    return mcp ? runAsMcp(call) : call()
  }

  test('quantity, hours, catalog item and new lines are refused', () => {
    expect(() => run({ lineItems: [{ ...pkg.lineItems[0], quantity: 50 }] })).toThrow(/quantity/)
    expect(() => run({ lineItems: [{ ...pkg.lineItems[0], hours: 100 }] })).toThrow(/hours/)
    expect(() => run({ lineItems: [{ ...pkg.lineItems[0], sourceServiceItem: 'si2' }] })).toThrow(/sourceServiceItem/)
    expect(() => run({ lineItems: [...pkg.lineItems, { id: 'l2', name: 'Extra', quantity: 1, sourceServiceItem: 'si1' }] })).toThrow()
  })

  test('renaming a line, a populated relationship round-trip, creates and non-MCP edits pass', () => {
    expect(() => run({ lineItems: [{ ...pkg.lineItems[0], name: 'Website build' }] })).not.toThrow()
    expect(() => run({ lineItems: [{ ...pkg.lineItems[0], sourceServiceItem: { id: 'si1', name: 'x' } }] })).not.toThrow()
    expect(() => run({ lineItems: [{ name: 'New', quantity: 3, hours: 2, sourceServiceItem: 'si1' }] }, 'create')).not.toThrow()
    expect(() => run({ lineItems: [{ ...pkg.lineItems[0], quantity: 50 }] }, 'update', false)).not.toThrow()
    expect(() => run({ name: 'Renamed' })).not.toThrow()
  })
})

