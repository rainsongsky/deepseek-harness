/** Stop all running Agent work after whole-client sign-out. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-uouowork-account'

/**
 * Cancel all running Agents on whole-client sign-out, retaining their inboxes.
 * @param ctx - context whose optional Agent registry is read at sign-out.
 */
export function cancelUouoTasks(ctx: Context): void {
  for (const agent of ctx.get('agents')?.list() ?? []) {
    if (agent.status === 'running') {
      agent.cancel({ kind: 'hook', reason: 'uouo-account/signed-out' }, { keepInbox: true })
    }
  }
}

/**
 * Observe whole-account logout when the Agent service is present or mounts later.
 * @param ctx - provider lifetime.
 */
export function installUouoTaskCancellation(ctx: Context): void {
  ctx.inject(['agents'], (scope) => {
    scope.on('uouo-account/signed-out', () => { cancelUouoTasks(scope) })
  })
}
