import type { UouoAgentTaskSummary, UouoTaskPlanStatus } from '@deepseek-ai/dsh-uouowork-account/types'

/** Result fields safe to display after Uouo Work creates or reads an owned Task. */
export interface UouoTaskHandoffResult {
  readonly taskId: string
  readonly domain?: NonNullable<UouoAgentTaskSummary['domain']>
  readonly title: string
  readonly status: UouoAgentTaskSummary['status']
  readonly createdAt: string
  readonly updatedAt: string
  readonly taskUrl: string
  readonly plan?: UouoTaskPlanStatus | null
  readonly runStatus?: Exclude<UouoAgentTaskSummary['runStatus'], undefined>
  readonly approval?: { readonly status: 'pending'; readonly scope: 'plan' | 'action' } | null
  readonly activity: {
    outcomes: Array<Exclude<UouoAgentTaskSummary['activity'], undefined>['outcomes'][number]>
    receipts: Array<Exclude<UouoAgentTaskSummary['activity'], undefined>['receipts'][number]>
  } | null
  readonly nextStep: string
}

/** Project a server-owned Task summary without exposing its goal or internal events.
 * @param task - Task summary returned by Uouo Work.
 * @param serviceOrigin - validated Uouo Work origin used for the Task link.
 * @returns safe status fields and the next user action.
 */
export function toTaskHandoffResult(task: UouoAgentTaskSummary, serviceOrigin: string): UouoTaskHandoffResult {
  const taskUrl = new URL('/agent', serviceOrigin)
  taskUrl.searchParams.set('taskId', task.taskId)
  taskUrl.searchParams.set('source', 'harness')
  const nextStep = task.status === 'draft'
    ? 'Open this draft in Uouo Work and start it through the existing Agent task flow.'
    : task.status === 'waiting_approval'
      ? task.approval?.scope === 'plan'
        ? 'Review and approve or reject the plan in Uouo Work. Harness reports approval state but cannot approve it.'
        : 'Review and confirm the pending action in Uouo Work. Harness reports approval state but cannot approve it.'
      : task.status === 'waiting_user'
        ? 'Answer the pending question in Uouo Work, then check this Task again.'
        : task.status === 'waiting_event'
          ? 'Wait for the referenced business event in Uouo Work, then check this Task again.'
          : 'Continue checking this Task in Uouo Work; its server status is authoritative.'
  return {
    taskId: task.taskId, ...(task.domain === undefined ? {} : { domain: task.domain }),
    title: task.title, status: task.status,
    createdAt: task.createdAt, updatedAt: task.updatedAt,
    taskUrl: taskUrl.toString(),
    ...(task.plan === undefined ? {} : { plan: task.plan }),
    ...(task.runStatus === undefined ? {} : { runStatus: task.runStatus }),
    ...(task.approval === undefined ? {} : { approval: task.approval === null ? null : { ...task.approval } }),
    activity: task.activity === undefined ? null : {
      outcomes: task.activity.outcomes.map(outcome => ({ ...outcome })),
      receipts: task.activity.receipts.map(receipt => ({ ...receipt })),
    },
    nextStep,
  }
}
