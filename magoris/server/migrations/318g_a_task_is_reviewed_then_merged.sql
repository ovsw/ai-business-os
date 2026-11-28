/*
 * In a project switched to the work model, a task is reviewed once, on the
 * task: Internal Review by the project's owner, then Client Review unless
 * the owner skips it. Magoris's own (ovsw/ai-business-os#186, the sixth
 * part of #179). Its name follows 318f, so the numbers stay Tuff's
 * (`FORK.md`).
 *
 * A project says whether its site is launched. Not launched: approval in
 * Internal Review means the task's pull request merges to main before
 * Client Review. Launched: it stays open until the client approves, and
 * the PM agent merges it to Production.
 *
 * A task keeps the merge it waits for once approved (`merge_due`: to main
 * or to Production), and when its own pull request was merged
 * (`merged_at`), which a task sent back forgets. When it was last reopened
 * (`reopened_at`): a merge GitHub says happened before it is of the pull
 * request the fix replaces, and is not the task's merge.
 *
 * An external blocker can be a task's client review: the ask to the client
 * to look at the work, with their answer, approved or changes wanted, once
 * it is solved. It holds no work — the task is already built — so it never
 * keeps an issue from building or a task from Internal Review, and never
 * makes a task wait on the client. `task_waits_on_client` is made again
 * without it.
 *
 * A project that has not been switched has nothing here that changes what
 * it does: it is not launched, its tasks wait for no merge, it has no
 * blockers.
 *
 * Rows: none. Locks: `project`, `task` and `external_blocker`, for adding
 * nullable columns and ones with a constant default (no rewrite).
 */

alter table project add column launched boolean not null default false;

alter table task add column merge_due text check (merge_due in ('main', 'production'));
alter table task add column merged_at timestamptz;
alter table task add column reopened_at timestamptz;

alter table external_blocker add column client_review boolean not null default false;
alter table external_blocker add column outcome text check (outcome in ('approved', 'changes'));
alter table external_blocker add constraint external_blocker_outcome_of_review
  check (outcome is null or (client_review and stage = 'solved'));

create or replace function task_waits_on_client(t_id uuid) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select coalesce((
    select l.stage in ('planned', 'work_started')
    from task t join task_list l on l.id = t.list_id
    where t.id = t_id and t.parent_id is null), false)
  and exists (
    select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
    where h.task_id = t_id and b.closed_at is null and not b.client_review)
  and (
    exists (
      select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
      where h.task_id = t_id and h.issue_id is null and b.closed_at is null and not b.client_review)
    or not exists (
      select 1 from task_issue i
      where i.task_id = t_id and i.stage <> 'built'
        and not exists (
          select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
          where h.issue_id = i.id and b.closed_at is null and not b.client_review)))
$$;
