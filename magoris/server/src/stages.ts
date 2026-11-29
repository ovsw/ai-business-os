import type { TaskSize, TaskStage } from '@tracker/shared-schema'
import type { Tx } from './db.js'
import { clientReviewOf, heldBy, taskHolder } from './blockers.js'

/*
 * The stage rules of the work model (ovsw/ai-business-os#179, #181): which
 * moves a task of a switched project may make between its stage lists.
 * Magoris's own, apart from Tuff's code, which calls it from the one door
 * every move goes through (`PATCH /api/tasks/:id`).
 *
 * A request leaves Triage only accepted into Planning, with a size, or
 * rejected, with a reason. Nothing enters Planning without a size. Rejected
 * is the "no" given in Triage and nothing else; Canceled stops a task at
 * any stage after Triage, with a reason. A task leaves Planning to be built
 * only with its issues specced (#183), and goes to Internal Review only when
 * nothing holds it (#184). Internal Review and Client Review are left, and
 * Done and Client Review entered, only through the reviews (#186), apart
 * from a tiny task its owner did, which may skip Internal Review. A task
 * with issues is moved into Work Started and Internal Review by Magoris,
 * worked out from its issues (`issues.ts`), never by hand; a task with none
 * is moved by whoever does it, to Internal Review once its latest comment
 * links the result (#200).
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
  leaveInternalReview: 'A task leaves Internal Review when its owner approves it or sends it back.',
  leaveClientReview: 'A task leaves Client Review with the client’s answer, recorded on its client review blocker.',
  toDone: 'A task is Done once it is approved. Only a tiny task its owner did can skip Internal Review.',
  notStarted: 'This task is still in Planning, so it hasn’t been started. Move it to Planned or Work Started first.',
  issueNotBuilt: 'An issue of this task isn’t Built yet. Magoris moves the task to Internal Review once all its issues are Built.',
  fromIssues:
    'This task has issues, so Magoris moves it from them: to Work Started once one is Building, and to Internal Review once all are Built.',
  toClientReview: 'A task goes to Client Review when its owner approves it in Internal Review.',
  needsClientReview: 'A task needs a client review blocker to go to Client Review. Add one first.',
  needsResult:
    'Before it goes to Internal Review, write a comment that says what was done and links to the result: a web address, a Magoris doc or task, or an uploaded file. For something that goes out to a client, link the draft. The latest comment on this task has no link.',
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

/**
 * Whether a comment's body links to a result: a web address, a Magoris doc
 * or task, or an uploaded file (#200). A bare address written as text
 * counts as one, as it reads.
 */
export function linksResult(body: unknown, depth = 0): boolean {
  if (!body || typeof body !== 'object' || depth > 200) return false
  const n = body as { type?: unknown; text?: unknown; attrs?: { fileId?: unknown }; marks?: unknown; content?: unknown }
  if (n.type === 'taskref' || n.type === 'docref') return true
  if (typeof n.attrs?.fileId === 'string' && n.attrs.fileId) return true
  if (typeof n.text === 'string' && /https?:\/\/\S/i.test(n.text)) return true
  const linked = (m: unknown) => {
    const mark = m as { type?: unknown; attrs?: { href?: unknown } } | null
    return mark?.type === 'link' && typeof mark.attrs?.href === 'string' && /^(https?:\/\/\S|\/(?!\/))/i.test(mark.attrs.href)
  }
  if (Array.isArray(n.marks) && n.marks.some(linked)) return true
  return Array.isArray(n.content) && n.content.some((k) => linksResult(k, depth + 1))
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
    /** Who is moving it, for a tiny task its owner did, which may skip Internal Review. */
    actorId?: string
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
    if (to.stage === 'canceled' && (from.stage === 'rejected' || from.stage === 'canceled' || from.stage === 'done'))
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
  /* The reviews (#186). Out of Internal Review only by the owner's verdict,
     out of Client Review only by the client's answer — both their own
     doors (`http/reviews.ts`, `http/blockers.ts`) — or canceled, above. Into
     Done or Client Review the same way, but for a tiny task its owner did,
     which may skip Internal Review; Client Review still needs its blocker. */
  if (from.stage === 'internal_review') throw new StageRefused(STAGE_WORDS.leaveInternalReview)
  if (from.stage === 'client_review') throw new StageRefused(STAGE_WORDS.leaveClientReview)
  /* From any list, a list kept from before the switch among them. */
  if (to.stage === 'done' || to.stage === 'client_review') {
    const [p] = await tx<{ owner_id: string | null }[]>`select owner_id from project where id = ${move.projectId}`
    const skips =
      move.size === 'tiny' &&
      move.actorId !== undefined &&
      p?.owner_id === move.actorId &&
      (from.stage === 'planned' || from.stage === 'work_started')
    if (!skips) {
      /* A tiny task its owner did, but one not started yet: said as that,
         not as though only who did it stood in the way. */
      const unstarted = move.size === 'tiny' && move.actorId !== undefined && p?.owner_id === move.actorId && from.stage === 'planning'
      if (unstarted) throw new StageRefused(STAGE_WORDS.notStarted)
      throw new StageRefused(to.stage === 'done' ? STAGE_WORDS.toDone : STAGE_WORDS.toClientReview)
    }
    /* Skipping Internal Review skips no issue: one not Built yet is work
       still to do. */
    const [n] = await tx<{ unbuilt: number }[]>`
      select count(*)::int as unbuilt from task_issue where task_id = ${move.taskId} and stage <> 'built'`
    if ((n?.unbuilt ?? 0) > 0) throw new StageRefused(STAGE_WORDS.issueNotBuilt)
    if (to.stage === 'client_review' && !(await clientReviewOf(tx, move.taskId))) throw new StageRefused(STAGE_WORDS.needsClientReview)
  }
  /* Not to Internal Review while an external blocker holds it (#184). */
  if (to.stage === 'internal_review') {
    const holder = await taskHolder(tx, move.taskId)
    if (holder) throw new StageRefused(heldBy(holder))
  }
  /* Into Work Started and Internal Review, a task with issues is Magoris's
     to move, worked out from them (`taskStageFromIssues`); by hand only a
     task with none — a tiny one, moved by whoever does it (#179, story 22).
     The derivation, the owner's send-back and the client's changes move it
     themselves, not through here. */
  if (to.stage === 'work_started' || to.stage === 'internal_review') {
    const [n] = await tx<{ issues: number }[]>`select count(*)::int as issues from task_issue where task_id = ${move.taskId}`
    if ((n?.issues ?? 0) > 0) throw new StageRefused(STAGE_WORDS.fromIssues)
  }
  /* A task with no issues — a tiny one — has no pull request to review:
     what is reviewed is its result, linked in the comment that says what
     was done, its latest (#200). */
  if (to.stage === 'internal_review') {
    const [c] = await tx<{ body: unknown }[]>`
      select body from comment
      where object_type = 'task' and object_id = ${move.taskId} and deleted_at is null
      order by created_at desc, id desc limit 1`
    if (!c || !linksResult(c.body)) throw new StageRefused(STAGE_WORDS.needsResult)
  }
  if (move.reason !== undefined) throw new StageRefused(STAGE_WORDS.reasonWithoutEnd)
  return null
}
