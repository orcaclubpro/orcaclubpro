import { describe, expect, test } from 'bun:test'

import { qaCompletionError, trackedUpdateError } from './qaGate'

const run = (data: Record<string, any>, originalDoc: Record<string, any>) => {
  const err = qaCompletionError(data, originalDoc)
  if (err) throw new Error(err)
}

const tracked = { status: 'in-progress', ccqTaskId: 'T261103-120329' }

describe('close gate: tracked tasks complete on qa pass + commit or reportLink', () => {
  test('pass + commit completes', () => {
    expect(() => run({ status: 'completed', qa: { status: 'pass', commit: 'a'.repeat(40) } }, tracked)).not.toThrow()
  })

  test('pass + reportLink (no commit) completes', () => {
    expect(() =>
      run({ status: 'completed', qa: { status: 'pass', commit: null, reportLink: 'https://discord.com/x' } }, tracked),
    ).not.toThrow()
  })

  test('pass with neither commit nor reportLink is refused', () => {
    expect(() => run({ status: 'completed', qa: { status: 'pass', commit: '', reportLink: '  ' } }, tracked)).toThrow(
      /qa\.commit or qa\.reportLink/,
    )
  })

  test('reportLink without a pass is refused', () => {
    expect(() => run({ status: 'completed', qa: { status: 'pending', reportLink: 'https://x' } }, tracked)).toThrow()
    expect(() => run({ status: 'completed', qa: { status: 'fail', commit: 'abc' } }, tracked)).toThrow()
  })

  test('reportLink already on the stored QA record counts (qa merged from originalDoc)', () => {
    expect(() =>
      run({ status: 'completed' }, { ...tracked, qa: { status: 'pass', reportLink: 'https://x' } }),
    ).not.toThrow()
  })

  test('untracked portal tasks and non-completing writes are unaffected', () => {
    expect(() => run({ status: 'completed' }, { status: 'in-progress' })).not.toThrow()
    expect(() => run({ status: 'in-progress' }, { ...tracked, status: 'pending' })).not.toThrow()
  })
})

describe('close gate bypasses (audit 2026-11-24)', () => {
  test('clearing ccqTaskId in the completing write does not skip the QA gate', () => {
    expect(() => run({ status: 'completed', ccqTaskId: null }, tracked)).toThrow(/T261103-120329/)
    expect(() => run({ status: 'completed', ccqTaskId: '' }, tracked)).toThrow()
  })

  test('task_update refuses clearing a stored ccqTaskId', () => {
    expect(trackedUpdateError({ ccqTaskId: null }, tracked)).toMatch(/can't be cleared/)
    expect(trackedUpdateError({ ccqTaskId: '  ' }, tracked)).toMatch(/can't be cleared/)
    expect(trackedUpdateError({ ccqTaskId: 'T261124-000000' }, tracked)).toBeNull()
    expect(trackedUpdateError({ ccqTaskId: null }, { status: 'pending' })).toBeNull()
  })

  test('task_update refuses emptying a list that has rows', () => {
    const withItems = { deliverables: [{ id: 'a', text: 'x' }], checklist: [{ id: 'b', text: 'y' }] }
    expect(trackedUpdateError({ deliverables: [] }, withItems)).toMatch(/deliverables can't be emptied/)
    expect(trackedUpdateError({ checklist: [] }, withItems)).toMatch(/checklist can't be emptied/)
    expect(trackedUpdateError({ deliverables: [{ id: 'a', text: 'x' }] }, withItems)).toBeNull()
    expect(trackedUpdateError({ deliverables: [] }, { deliverables: [] })).toBeNull()
    expect(trackedUpdateError({}, withItems)).toBeNull()
  })
})

describe('R1: task_update refuses a whole-list replace once rows exist', () => {
  const withItems = {
    deliverables: [{ id: 'a', text: 'x', status: 'open', owner: 'dev' }],
    checklist: [{ id: 'b', text: 'y', status: 'done', proof: 'abc' }],
  }

  test('a new list over stored rows is refused, even when it keeps them', () => {
    expect(trackedUpdateError({ checklist: [{ text: 'z' }] }, withItems)).toMatch(/replaced as a whole list/)
    expect(
      trackedUpdateError({ deliverables: [{ id: 'a', text: 'x', status: 'done', owner: 'dev' }] }, withItems),
    ).toMatch(/task_add_items/)
    expect(
      trackedUpdateError({ checklist: [...withItems.checklist, { text: 'new' }] }, withItems),
    ).toMatch(/replaced as a whole list/)
  })

  test('an unchanged restatement passes', () => {
    expect(trackedUpdateError({ ...withItems }, withItems)).toBeNull()
  })

  test('a list with no stored rows can still be set', () => {
    expect(trackedUpdateError({ checklist: [{ text: 'first' }] }, { checklist: [] })).toBeNull()
    expect(trackedUpdateError({ deliverables: [{ text: 'first' }] }, {})).toBeNull()
  })
})
