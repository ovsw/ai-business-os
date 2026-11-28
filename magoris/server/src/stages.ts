import type { TaskSize, TaskStage } from '@tracker/shared-schema'
import type { Tx } from './db.js'
import { heldBy, taskHolder } from './blockers.js'

/*
 * The stage rules of the work model (ovsw/ai-business-os#179, #181): which
 * moves a task of a switched project may make between its stage lists.
 * Magoris's own, apart from Tuff's code, which calls it from the one door
 * every move goes through (`PATCH /api/tasks/:id`).
 *
 * A request leaves Triage only accepted into Planning, with a size, or
 * rejected, with a reason. Nothing enters Planning without a size. Rejected
 * is the "no" given in Triage and nothing else; Canceled stops a task at
 * any stage after Triage, with a reason. Every other move between stages is
 * left as it was: the later parts of #179 add their own rules.
 */

/** A move the rules refuse, said as the person reads it. Thrown, so whatever
    was written before it in the same transaction is undone with it. */
export class StageRefused extends Error {
  constructor(readonly said: string) {
    super(said)
  }
}

export const STAGE_WORDS = {
  leaveTriage: 'A request leaves Triage only by being accepted into Planning or rejected.',
  needsSize: 'Give it a size — large, medium, small or tiny — to move it to Planning.',
  rejectOnlyTriage: 'Only a request in Triage can be rejected. Cancel the task instead.',
  cancelNotTriage: 'A request in Triage is rejected, not canceled.',
  alreadyEnded: 'This task has already ended.',
  needsReason: (stage: 'rejected' | 'canceled') => (stage === 'rejected' ? 'Say why it is rejected.' : 'Say why it is canceled.'),
  reasonWithoutEnd: 'A reason goes with rejecting or canceling a task.',
  stageList: 'This list is a stage of the work model, so it can’t be deleted or stop or start finishing tasks.',
  triageStays: 'This project works by stages, so its Triage stays.',
  oneAssignee: 'A task in this project has one assignee: whoever owns its next step.',
  issueToSpec: 'An issue of this task is still To Spec. Move it to To Build before the task leaves Planning.',
  needsIssue: 'A large, medium or small task needs an issue to leave Planning. Add one, or make the task tiny.',
  blockedByNotUsed:
    'This project works by stages, so a task there isn’t blocked by another task. If it waits on a client or another contractor, raise an external blocker.',
} as const

/**
 * Whether these people may all be on one task of this project. A task of a
 * switched project has one assignee at most (#182); the trigger of
 * migration 318c keeps the first for whatever writes the row, and this is
 * what makes it an answer instead, for the endpoints a person or an agent
 * asks. Who is on a task entering Triage, Planning or Internal Review is
 * the project's owner, which that trigger sets.
 */
export async function assigneesFit(tx: Tx, projectId: string, assignees: readonly string[] | undefined): Promise<boolean> {
  if (!assignees || assignees.length <= 1) return true
  const [p] = await tx<{ work_model: boolean }[]>`select work_model from project where id = ${projectId}`
  return p?.work_model !== true
}

type Placed = { stage: TaskStage | null; work_model: boolean }

async function placed(tx: Tx, projectId: string, listId: string | null): Promise<Placed> {
  const [row] = await tx<Placed[]>`
    select p.work_model, l.stage
    from project p left join task_list l on l.id = ${listId} and l.project_id = p.id
    where p.id = ${projectId}`
  return { work_model: row?.work_model === true, stage: row?.stage ?? null }
}

/**
 * Asked before a task is moved or its reason is written. Answers which of
 * its two reasons the move writes, or nothing; throws `StageRefused` for a
 * move the rules refuse. A project that has not been switched, a subtask
 * (which goes where its task goes), and a move that stays in its list are
 * never refused, apart from a reason sent with nothing to give it to.
 */
export async function stageMove(
  tx: Tx,
  move: {
    taskId: string
    projectId: string
    parentId: string | null
    from: string | null
    /** Where it is going: absent or the same list is not a move. */
    to: string | null | undefined
    /** The size it will have after this change. */
    size: TaskSize | null
    reason: string | undefined
  },
): Promise<'rejected' | 'canceled' | null> {
  const moving = move.to !== undefined && move.to !== null && move.to !== move.from
  if (!moving || move.parentId) {
    if (move.reason !== undefined) throw new StageRefused(STAGE_WORDS.reasonWithoutEnd)
    return null
  }
  const to = await placed(tx, move.projectId, move.to ?? null)
  if (!to.work_model) {
    if (move.reason !== undefined) throw new StageRefused(STAGE_WORDS.reasonWithoutEnd)
    return null
  }
  const from = await placed(tx, move.projectId, move.from)
  if (from.stage === 'triage' && to.stage === 'canceled') throw new StageRefused(STAGE_WORDS.cancelNotTriage)
  if (from.stage === 'triage' && to.stage !== 'planning' && to.stage !== 'rejected') throw new StageRefused(STAGE_WORDS.leaveTriage)
  if (to.stage === 'planning' && !move.size) throw new StageRefused(STAGE_WORDS.needsSize)
  if (to.stage === 'rejected' || to.stage === 'canceled') {
    if (to.stage === 'rejected' && from.stage !== 'triage') throw new StageRefused(STAGE_WORDS.rejectOnlyTriage)
    if (to.stage === 'canceled' && (from.stage === 'rejected' || from.stage === 'canceled'))
      throw new StageRefused(STAGE_WORDS.alreadyEnded)
    if (!move.reason?.trim()) throw new StageRefused(STAGE_WORDS.needsReason(to.stage))
    return to.stage
  }
  /* Out of Planning to be built (#183): not while an issue is still To
     Spec, and not without an issue unless the task is tiny. Canceling,
     above, and going back to Triage build nothing. */
  if (from.stage === 'planning' && to.stage && to.stage !== 'triage') {
    const [n] = await tx<{ issues: number; to_spec: number }[]>`
      select count(*)::int as issues, count(*) filter (where stage = 'to_spec')::int as to_spec
      from task_issue where task_id = ${move.taskId}`
    if ((n?.to_spec ?? 0) > 0) throw new StageRefused(STAGE_WORDS.issueToSpec)
    if (!n?.issues && move.size !== 'tiny') throw new StageRefused(STAGE_WORDS.needsIssue)
  }
  /* Not to Internal Review while an external blocker holds it (#184). */
  if (to.stage === 'internal_review') {
    const holder = await taskHolder(tx, move.taskId)
    if (holder) throw new StageRefused(heldBy(holder))
  }
  if (move.reason !== undefined) throw new StageRefused(STAGE_WORDS.reasonWithoutEnd)
  return null
}
