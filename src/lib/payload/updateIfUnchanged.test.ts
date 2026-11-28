import { describe, expect, test } from 'bun:test'

import { UpdateRefusedError, updateIfUnchanged } from './updateIfUnchanged'

/** One stored doc; update(where) applies only when id + updatedAt still match (what Mongo does for us). */
function fakePayload(initial: Record<string, any>, opts: { onRead?: (n: number) => void; errors?: any[] } = {}) {
  let doc = { ...initial }
  let reads = 0
  let tick = 0
  const payload = {
    findByID: async () => {
      reads++
      const snapshot = structuredClone(doc)
      opts.onRead?.(reads)
      return snapshot
    },
    update: async ({ where, data }: any) => {
      if (opts.errors?.length) return { docs: [], errors: [opts.errors.shift()] }
      const want = where.and[1].updatedAt.equals
      if (want !== doc.updatedAt) return { docs: [], errors: [] }
      doc = { ...doc, ...data, updatedAt: `t${++tick}` }
      return { docs: [doc], errors: [] }
    },
    // test helpers
    write: (patch: Record<string, any>) => {
      doc = { ...doc, ...patch, updatedAt: `x${++tick}` }
    },
    get doc() {
      return doc
    },
  }
  return payload
}

const append = (row: string) => (d: Record<string, any>) => ({ data: { milestones: [...(d.milestones ?? []), row] } })

describe('updateIfUnchanged (#10)', () => {
  test('a concurrent write between read and write is re-read, not overwritten', async () => {
    const p = fakePayload({ id: 'p1', updatedAt: 't0', milestones: ['a'] }, {
      onRead: (n) => {
        if (n === 1) p.write({ milestones: ['a', 'other-writer'] })
      },
    })
    const res = await updateIfUnchanged(p as any, { collection: 'projects', id: 'p1', build: append('mine') })
    expect(res.ok).toBe(true)
    expect(p.doc.milestones).toEqual(['a', 'other-writer', 'mine'])
  })

  test('a stop from build is returned and nothing is written', async () => {
    const p = fakePayload({ id: 'p1', updatedAt: 't0', milestones: [] })
    const res = await updateIfUnchanged(p as any, { collection: 'projects', id: 'p1', build: () => ({ stop: 'Milestone not found' }) })
    expect(res).toEqual({ ok: false, error: 'Milestone not found' })
  })

  test('transient write conflicts are retried', async () => {
    const p = fakePayload({ id: 'p1', updatedAt: 't0', milestones: [] }, {
      errors: [{ message: 'WriteConflict error: this operation conflicted', isPublic: false }],
    })
    const res = await updateIfUnchanged(p as any, { collection: 'projects', id: 'p1', build: append('x') })
    expect(res.ok).toBe(true)
    expect(p.doc.milestones).toEqual(['x'])
  })

  test('a public refusal (hook gate) is thrown as a caller-facing 400', async () => {
    const p = fakePayload({ id: 't1', updatedAt: 't0' }, { errors: [{ message: "Task can't complete yet", isPublic: true }] })
    const err = await updateIfUnchanged(p as any, { collection: 'tasks', id: 't1', build: () => ({ data: { status: 'completed' } }) }).catch(
      (e) => e,
    )
    expect(err).toBeInstanceOf(UpdateRefusedError)
    expect(err.status).toBe(400)
  })

  test('no match while the doc is unchanged = no update access, not an endless retry', async () => {
    const p = fakePayload({ id: 'p1', updatedAt: 't0' })
    p.update = async () => ({ docs: [], errors: [] })
    const res = await updateIfUnchanged(p as any, { collection: 'projects', id: 'p1', build: append('x') })
    expect(res).toEqual({ ok: false, error: 'You cannot update this document' })
  })
})
