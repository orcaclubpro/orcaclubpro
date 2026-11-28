import { cache } from 'react'
import { getPayload } from 'payload'
import config from '@payload-config'
import type { Project } from '@/types/payload-types'
import { getViewContext, type ViewContext } from '@/app/(spaces)/view-context'
import { isAssignedTo, relId } from '@/lib/auth/staffScope'

/**
 * Who may view this project, shared by layout, page and sprint page (a layout's
 * gate alone doesn't protect a page — they render in parallel).
 *  - client experience (real client OR staff previewing): the project must
 *    belong to the active account (`ViewContext.activeAccountId`)
 *  - staff: admin always; `user` only when assigned to the project
 */
export function projectViewDecision(
  user: { id: string; role?: string | null },
  ctx: ViewContext,
  project: Pick<Project, 'client' | 'assignedTo'>,
): 'allow' | 'not-owner' | 'not-assigned' {
  if (ctx.experience === 'client') {
    return ctx.activeAccountId && relId(project.client) === ctx.activeAccountId ? 'allow' : 'not-owner'
  }
  if (user.role === 'admin') return 'allow'
  return isAssignedTo(user, project.assignedTo) ? 'allow' : 'not-assigned'
}

// Layout, page, and generateMetadata all need the project in the same
// request — cache() collapses their three findByID calls into one.
// Returns null on missing/invalid id; callers decide notFound() vs fallback.
//
// depth 1 + populate: the views read only the client's name/email/company and
// the assignees' names. depth 2 used to drag in each assignee's and the client
// account's own relationships (users' emails, the account's team, Stripe ids)
// and ship them to the browser — to clients too.
export const getProjectDetail = cache(
  async (projectId: string): Promise<Project | null> => {
    try {
      const payload = await getPayload({ config })
      return await payload.findByID({
        collection: 'projects',
        id: projectId,
        depth: 1,
        populate: {
          'client-accounts': { name: true, email: true, company: true },
          users: { firstName: true, lastName: true, name: true },
        },
      })
    } catch {
      return null
    }
  },
)

export type ProjectAccess =
  | { decision: 'allow'; ctx: ViewContext; project: Project }
  | { decision: 'not-found' | 'not-owner' | 'not-assigned'; ctx: ViewContext; project: null }

/**
 * THE gate for a project detail route. Layout, page and sprint page all call it
 * (a layout's gate doesn't protect its page — they render in parallel); cache()
 * makes it one lookup per request. Returns the project only when allowed, and
 * for the client experience with staff-only figures removed.
 */
export const resolveProjectAccess = cache(
  async (
    user: { id: string; role?: string | null; clientAccount?: unknown },
    projectId: string,
  ): Promise<ProjectAccess> => {
    const [ctx, project] = await Promise.all([getViewContext(user), getProjectDetail(projectId)])
    if (!project) return { decision: 'not-found', ctx, project: null }
    const decision = projectViewDecision(user, ctx, project)
    if (decision !== 'allow') return { decision, ctx, project: null }
    const visible: Project =
      ctx.experience === 'client' ? { ...project, budgetAmount: null, currency: null } : project
    return { decision, ctx, project: visible }
  },
)

/**
 * Populate for task lists on project/sprint routes, which clients see too.
 * Views read only names off the joined docs; a bare depth 1 shipped whole user
 * docs (emails), the full project (budget) and the full package (prices).
 */
export const TASK_POPULATE = {
  users: { name: true, firstName: true, lastName: true },
  projects: { name: true },
  sprints: { name: true },
  packages: { name: true },
} as const

// Layout (sidebar counts) and page (tabs) both list the project's tasks —
// one shared depth-1 fetch per request instead of two.
export const getProjectTasks = cache(async (projectId: string) => {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'tasks',
    where: { project: { equals: projectId } },
    depth: 1,
    populate: TASK_POPULATE,
    sort: '-createdAt',
    limit: 200,
  })
  return docs
})

/**
 * The proposals raised against this project.
 *
 * The link lives on the package (`packages.projectRef`, indexed), so a project
 * reaches its packages by the inverse — and can have more than one: a build
 * proposal and a retainer are two packages against the same project.
 *
 * Shared by the layout (the sidebar's quick link) and the Packages tab, so the
 * cache() collapses their two queries into one per request.
 */
export const getProjectPackages = cache(async (projectId: string): Promise<any[]> => {
  const payload = await getPayload({ config })
  const { docs } = await payload
    .find({
      collection: 'packages',
      where: { projectRef: { equals: projectId } },
      depth: 0,
      sort: '-createdAt',
      limit: 50,
    })
    .catch(() => ({ docs: [] as any[] }))
  return docs
})

/** Orders raised against any of these packages — drives the invoiced/paid bars. */
export const getPackagesOrders = cache(async (packageIds: string): Promise<any[]> => {
  const ids = packageIds ? packageIds.split(',') : []
  if (ids.length === 0) return []
  const payload = await getPayload({ config })
  const { docs } = await payload
    .find({
      collection: 'orders',
      where: { packageRef: { in: ids } },
      depth: 0,
      sort: '-createdAt',
      limit: 200,
    })
    .catch(() => ({ docs: [] as any[] }))
  return docs
})

/**
 * Every proposal belonging to this project's client.
 *
 * `projectRef` is set by hand and almost never is: at the time this was written
 * 25 of 26 proposals carried a client but no project, so a Packages tab that
 * only queried the link came up empty on nine projects out of ten. The client is
 * always set, so the tab lists these as candidates and offers to make the link
 * in one click — the tab is useful immediately, and the data heals as it is used.
 */
export const getClientPackages = cache(async (clientId: string): Promise<any[]> => {
  if (!clientId) return []
  const payload = await getPayload({ config })
  const { docs } = await payload
    .find({
      collection: 'packages',
      where: { clientAccount: { equals: clientId }, type: { equals: 'proposal' } },
      depth: 0,
      sort: '-createdAt',
      limit: 50,
    })
    .catch(() => ({ docs: [] as any[] }))
  return docs
})
