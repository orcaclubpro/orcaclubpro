/**
 * Optimistic read-modify-write for one document (audit low #10).
 *
 * Several actions rebuild an array (project milestones, retainer recapDrafts,
 * task changes[]) from a read and write the whole array back. Two concurrent
 * callers then overwrite each other, or collide in Mongo's transaction and one
 * gets a write-conflict error. Here the write only lands if the document is still
 * the one that was read: it is a bulk `payload.update` filtered on `id` AND the
 * `updatedAt` seen at read time (Payload bumps updatedAt on every write, and the
 * raw task writers set it too). No match, or a transient write conflict → re-read,
 * rebuild, retry. Payload hooks and access run exactly as for a normal update.
 */
import type { CollectionSlug, Payload, Where } from 'payload'

type Doc = Record<string, any>

export type BuildResult = { data: Doc } | { stop: string }

/** Thrown for a refusal Payload marked public (hook gates, validation): its message is for the caller. */
export class UpdateRefusedError extends Error {
  status = 400
}

const TRANSIENT = /write ?conflict|TransientTransactionError/i

export interface UpdateIfUnchangedArgs {
  collection: CollectionSlug
  id: string
  /** Builds the write from the freshly read doc, or stops with a refusal message. Runs once per attempt. */
  build: (doc: Doc) => BuildResult | Promise<BuildResult>
  /** Passed to both the read and the write. Omit (with overrideAccess) for a system write. */
  user?: unknown
  overrideAccess?: boolean
  depth?: number
  attempts?: number
}

export type UpdateIfUnchangedResult = { ok: true; doc: Doc; before: Doc } | { ok: false; error: string }

export async function updateIfUnchanged(payload: Payload, args: UpdateIfUnchangedArgs): Promise<UpdateIfUnchangedResult> {
  const attempts = Math.max(1, args.attempts ?? 4)
  const access = {
    ...(args.user !== undefined ? { user: args.user as any } : {}),
    ...(args.overrideAccess !== undefined ? { overrideAccess: args.overrideAccess } : {}),
  }
  let missedAt: unknown = undefined
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const doc = (await payload.findByID({ collection: args.collection, id: args.id, depth: 0, ...access })) as Doc
    // The last write matched nothing yet the doc did not change: update access, not a race.
    if (missedAt !== undefined && String(doc.updatedAt ?? '') === String(missedAt ?? '')) {
      return { ok: false, error: 'You cannot update this document' }
    }
    const built = await args.build(doc)
    if ('stop' in built) return { ok: false, error: built.stop }

    const where: Where = {
      and: [
        { id: { equals: args.id } },
        doc.updatedAt ? { updatedAt: { equals: doc.updatedAt } } : { updatedAt: { exists: false } },
      ],
    }
    const res = await payload.update({
      collection: args.collection,
      where,
      data: built.data as any,
      depth: args.depth ?? 0,
      ...access,
    })
    if (res.docs.length) return { ok: true, doc: res.docs[0] as Doc, before: doc }
    const err = res.errors[0] as { message?: string; isPublic?: boolean } | undefined
    if (err) {
      if (TRANSIENT.test(err.message ?? '')) continue
      if (err.isPublic) throw new UpdateRefusedError(err.message ?? 'Update refused')
      throw new Error(err.message ?? 'Update failed')
    }
    // Matched nothing: someone wrote in between. Back off a little and rebuild from the new doc.
    missedAt = doc.updatedAt ?? null
    await new Promise((r) => setTimeout(r, 25 * attempt + Math.floor(Math.random() * 25)))
  }
  return { ok: false, error: 'The document kept changing while saving; re-read it and try again.' }
}
