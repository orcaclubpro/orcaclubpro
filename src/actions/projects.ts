'use server'

import { getCurrentUser } from '@/actions/auth'
import { getPayload } from 'payload'
import config from '@payload-config'
import { publicErrorMessage } from '@/lib/mcp/publicError'
import { updateIfUnchanged } from '@/lib/payload/updateIfUnchanged'
import { revalidatePath } from 'next/cache'
import type { Project } from '@/types/payload-types'

export async function createProject({
  name,
  description,
  clientId,
  startDate,
  projectedEndDate,
  budget,
  currency,
}: {
  name: string
  description?: string
  clientId?: string
  startDate?: string
  projectedEndDate?: string
  budget?: number
  currency?: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) {
      return { success: false, error: 'Unauthorized' }
    }

    // Only admin and user roles can create projects
    if (user.role === 'client') {
      return { success: false, error: 'Clients cannot create projects' }
    }

    const payload = await getPayload({ config })

    const projectData: any = {
      name,
      status: 'pending',
      assignedTo: [user.id],
    }

    if (description) projectData.description = description
    if (clientId) projectData.client = clientId
    if (startDate) projectData.startDate = startDate
    if (projectedEndDate) projectData.projectedEndDate = projectedEndDate
    if (budget && budget > 0) {
      projectData.budgetAmount = budget
      if (currency) projectData.budgetCurrency = currency
    }

    const project = await payload.create({
      collection: 'projects',
      data: projectData,
    })

    // Revalidate the projects page
    revalidatePath(`/u/${user.username}/projects`)

    return { success: true, project }
  } catch (error) {
    console.error('[createProject]', error)
    return {
      success: false,
      error: publicErrorMessage(error, 'Failed to create project'),
    }
  }
}

export async function createMilestone({
  projectId,
  title,
  date,
  description,
}: {
  projectId: string
  title: string
  date: string
  description?: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) {
      return { success: false, error: 'Unauthorized' }
    }

    const payload = await getPayload({ config })

    // Get project and verify access
    const project = await payload.findByID({
      collection: 'projects',
      id: projectId,
      depth: 0,
    })

    // Check if user has access (admin or assigned to project)
    if (user.role !== 'admin') {
      const assignedUserIds = Array.isArray(project.assignedTo)
        ? project.assignedTo.map((u) => (typeof u === 'string' ? u : u.id))
        : []
      if (!assignedUserIds.includes(user.id)) {
        return { success: false, error: 'Access denied' }
      }
    }

    // Append to the array as it is at write time (#10: a concurrent edit is re-read, not overwritten).
    const res = await updateIfUnchanged(payload, {
      collection: 'projects',
      id: projectId,
      build: (doc) => ({
        data: {
          milestones: [
            ...(doc.milestones || []),
            { title, date, description: description || null, completed: false },
          ],
        },
      }),
    })
    if (!res.ok) return { success: false, error: res.error }

    return { success: true }
  } catch (error) {
    console.error('[createMilestone]', error)
    return {
      success: false,
      error: publicErrorMessage(error, 'Failed to create milestone'),
    }
  }
}

/**
 * Resolve a milestone to its array index, by row id (preferred: it survives other
 * writers inserting or removing rows) or by index (legacy). Done on the same read
 * the caller then writes from.
 */
function milestoneIndexOf(
  milestones: ReadonlyArray<{ id?: string | null }>,
  ref: { milestoneId?: string; milestoneIndex?: number },
): number {
  if (ref.milestoneId) return milestones.findIndex((m) => m.id === ref.milestoneId)
  const i = ref.milestoneIndex ?? -1
  return Number.isInteger(i) && i >= 0 && i < milestones.length ? i : -1
}

export async function toggleMilestoneCompletion({
  projectId,
  milestoneIndex: indexRef,
  milestoneId,
}: {
  projectId: string
  milestoneIndex?: number
  milestoneId?: string
}) {
  try {
    const user = await getCurrentUser()
    if (!user) {
      return { success: false, error: 'Unauthorized' }
    }

    const payload = await getPayload({ config })

    // Get project and verify access
    const project = await payload.findByID({
      collection: 'projects',
      id: projectId,
      depth: 0,
    })

    // Check if user has access (admin or assigned to project)
    if (user.role !== 'admin') {
      const assignedUserIds = Array.isArray(project.assignedTo)
        ? project.assignedTo.map((u) => (typeof u === 'string' ? u : u.id))
        : []
      if (!assignedUserIds.includes(user.id)) {
        return { success: false, error: 'Access denied' }
      }
    }

    // Resolve and flip on the array as it is at write time (#10), so a concurrent edit is never overwritten.
    let row: { id?: string | null; title: string; completed?: boolean | null } | null = null
    const res = await updateIfUnchanged(payload, {
      collection: 'projects',
      id: projectId,
      build: (doc) => {
        const milestones: any[] = doc.milestones || []
        const i = milestoneIndexOf(milestones, { milestoneId, milestoneIndex: indexRef })
        if (i === -1) return { stop: 'Milestone not found' }
        const next = milestones.map((m, index) => (index === i ? { ...m, completed: !m.completed } : m))
        row = next[i]
        return { data: { milestones: next } }
      },
    })
    if (!res.ok || !row) return { success: false, error: res.ok ? 'Milestone not found' : res.error }
    const done = row as { id?: string | null; title: string; completed?: boolean | null }
    return { success: true, milestone: { id: done.id ?? null, title: done.title, completed: Boolean(done.completed) } }
  } catch (error) {
    console.error('[toggleMilestoneCompletion]', error)
    return {
      success: false,
      error: publicErrorMessage(error, 'Failed to toggle milestone'),
    }
  }
}

export async function updateMilestone({
  projectId,
  milestoneIndex: indexRef,
  milestoneId,
  title,
  date,
  description,
  completed,
}: {
  projectId: string
  milestoneIndex?: number
  milestoneId?: string
  title: string
  date: string
  description?: string
  completed?: boolean
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot edit milestones' }

    const payload = await getPayload({ config })
    const project = await payload.findByID({ collection: 'projects', id: projectId, depth: 0 })

    if (user.role !== 'admin') {
      const assignedUserIds = Array.isArray(project.assignedTo)
        ? project.assignedTo.map((u) => (typeof u === 'string' ? u : u.id))
        : []
      if (!assignedUserIds.includes(user.id)) return { success: false, error: 'Access denied' }
    }

    // Replace the row on the array as it is at write time (#10).
    let written: { id: string | null; index: number } | null = null
    const res = await updateIfUnchanged(payload, {
      collection: 'projects',
      id: projectId,
      build: (doc) => {
        const milestones: any[] = [...(doc.milestones || [])]
        const i = milestoneIndexOf(milestones, { milestoneId, milestoneIndex: indexRef })
        if (i === -1) return { stop: 'Milestone not found' }
        milestones[i] = {
          ...milestones[i],
          title,
          date,
          description: description || null,
          completed: completed ?? milestones[i].completed ?? false,
        }
        written = { id: milestones[i].id ?? null, index: i }
        return { data: { milestones } }
      },
    })
    if (!res.ok || !written) return { success: false, error: res.ok ? 'Milestone not found' : res.error }
    return { success: true, milestone: written as { id: string | null; index: number } }
  } catch (error) {
    console.error('[updateMilestone]', error)
    return { success: false, error: publicErrorMessage(error, 'Failed to update milestone') }
  }
}

export async function deleteMilestone({
  projectId,
  milestoneIndex,
}: {
  projectId: string
  milestoneIndex: number
}) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Clients cannot delete milestones' }

    const payload = await getPayload({ config })
    const project = await payload.findByID({ collection: 'projects', id: projectId, depth: 0 })

    if (user.role !== 'admin') {
      const assignedUserIds = Array.isArray(project.assignedTo)
        ? project.assignedTo.map((u) => (typeof u === 'string' ? u : u.id))
        : []
      if (!assignedUserIds.includes(user.id)) return { success: false, error: 'Access denied' }
    }

    const res = await updateIfUnchanged(payload, {
      collection: 'projects',
      id: projectId,
      build: (doc) => {
        const milestones: any[] = [...(doc.milestones || [])]
        if (milestoneIndex < 0 || milestoneIndex >= milestones.length) return { stop: 'Milestone not found' }
        milestones.splice(milestoneIndex, 1)
        return { data: { milestones } }
      },
    })
    if (!res.ok) return { success: false, error: res.error }
    return { success: true }
  } catch (error) {
    console.error('[deleteMilestone]', error)
    return { success: false, error: publicErrorMessage(error, 'Failed to delete milestone') }
  }
}

export async function deleteProject({ projectId }: { projectId: string }) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role !== 'admin') return { success: false, error: 'Only admins can delete projects' }

    const payload = await getPayload({ config })
    await payload.delete({ collection: 'projects', id: projectId })

    if (user.username) revalidatePath(`/u/${user.username}/projects`)
    return { success: true }
  } catch (error) {
    console.error('[deleteProject]', error)
    return {
      success: false,
      error: publicErrorMessage(error, 'Failed to delete project'),
    }
  }
}

export async function updateProject({
  projectId,
  data,
}: {
  projectId: string
  data: Partial<Project>
}) {
  try {
    const user = await getCurrentUser()
    if (!user) {
      return { success: false, error: 'Unauthorized' }
    }

    const payload = await getPayload({ config })

    // Get project and verify access
    const project = await payload.findByID({
      collection: 'projects',
      id: projectId,
      depth: 0,
    })

    // Check if user has access (admin or assigned to project)
    if (user.role !== 'admin') {
      const assignedUserIds = Array.isArray(project.assignedTo)
        ? project.assignedTo.map((u) => (typeof u === 'string' ? u : u.id))
        : []
      if (!assignedUserIds.includes(user.id)) {
        return { success: false, error: 'Access denied' }
      }
    }

    // Update project
    await payload.update({
      collection: 'projects',
      id: projectId,
      data,
    })

    return { success: true }
  } catch (error) {
    console.error('[updateProject]', error)
    return {
      success: false,
      error: publicErrorMessage(error, 'Failed to update project'),
    }
  }
}
