import { redirect, notFound } from 'next/navigation'
import { getSessionUser } from '@/app/(spaces)/session'
import { resolveProjectAccess, TASK_POPULATE } from '../../detail-data'
import { getPayload } from 'payload'
import config from '@payload-config'
import { SprintDetailView } from '@/components/dashboard/SprintDetailView'
import { SetHeaderTitle } from '@/components/layout/SetHeaderTitle'
import type { Sprint, Task, Project } from '@/types/payload-types'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string; project: string; sprint: string }>
}) {
  const { project: projectId, sprint: sprintId } = await params
  try {
    // Gated like the page: no sprint name in the title unless the viewer may open it.
    const user = await getSessionUser()
    if (!user || (await resolveProjectAccess(user, projectId)).decision !== 'allow') {
      return { title: 'Sprint — ORCACLUB' }
    }
    const payload = await getPayload({ config })
    const sprint = await payload.findByID({ collection: 'sprints', id: sprintId, depth: 0 })
    const sprintProjectId = typeof sprint.project === 'string' ? sprint.project : (sprint.project as any)?.id
    if (sprintProjectId !== projectId) return { title: 'Sprint — ORCACLUB' }
    return { title: `${sprint.name} — ORCACLUB`, description: sprint.goalDescription || sprint.name }
  } catch {
    return { title: 'Sprint — ORCACLUB' }
  }
}

export default async function SprintDetailPage({
  params,
}: {
  params: Promise<{ username: string; project: string; sprint: string }>
}) {
  const { username, project: projectId, sprint: sprintId } = await params

  const user = await getSessionUser()
  if (!user || user.username !== username) redirect('/login')

  // Same cached gate as the project layout/page — the layout alone doesn't
  // protect this page.
  const access = await resolveProjectAccess(user, projectId)
  const { ctx, decision } = access
  if (decision === 'not-found') notFound()
  if (decision === 'not-owner') redirect(`/u/${username}`)
  if (decision === 'not-assigned') notFound()
  const project = access.project as Project
  const isClient = ctx.experience === 'client'
  const payload = await getPayload({ config })

  let sprint: Sprint
  try {
    sprint = await payload.findByID({ collection: 'sprints', id: sprintId, depth: 0 })
    const sprintProjectId =
      typeof sprint.project === 'string' ? sprint.project : (sprint.project as any)?.id
    if (sprintProjectId !== projectId) notFound()
  } catch {
    notFound()
  }

  const [{ docs: sprintTasks }, { docs: projectBacklog }] = await Promise.all([
    payload.find({
      collection: 'tasks',
      where: { sprint: { equals: sprintId } },
      depth: 1,
      populate: TASK_POPULATE,
      sort: 'createdAt',
      limit: 200,
    }),
    payload.find({
      collection: 'tasks',
      where: {
        and: [
          { project: { equals: projectId } },
          { sprint: { exists: false } },
        ],
      },
      depth: 0,
      sort: '-createdAt',
      limit: 100,
    }),
  ])

  return (
    <>
      <SetHeaderTitle title={project.name} subtitle={sprint.name} />
      <SprintDetailView
        sprint={sprint}
        tasks={sprintTasks as Task[]}
        projectBacklog={projectBacklog as Task[]}
        projectId={projectId}
        username={username}
        readOnly={isClient}
      />
    </>
  )
}
