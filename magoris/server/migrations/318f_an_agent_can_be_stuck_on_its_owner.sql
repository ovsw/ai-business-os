/*
 * In a project switched to the work model, an internal blocker: an agent
 * stuck in the middle of its work because it needs something from a
 * person — a decision, a file, a login. Magoris's own
 * (ovsw/ai-business-os#185, the fifth part of #179). Its name follows
 * 318d, and leaves 318e to the part before it, so the numbers stay Tuff's
 * (`FORK.md`).
 *
 * It is a marker on a task, or on one issue of a task: who raised it and
 * when, the comment saying what is missing (pinned to the top of the task
 * while the marker is on), and who it is handed back to — the agent that
 * raised it. Once cleared: who cleared it, when, and the closing comment
 * saying what planning missed. The endpoints (`server/src/http/internalBlockers.ts`)
 * do the rest: raising gives the task or issue to the project's owner,
 * clearing hands it back and wakes the agent.
 *
 * One marker open at a time on one thing: on the task itself, or on each
 * of its issues. Two issues of one task can each have their own, and
 * clearing one leaves the other.
 *
 * Kept once cleared: a project's count of them over time is read from
 * these rows. They go with their task, their issue and their project by
 * cascade, so deleting a project for good (`purge_project_rows`) needs
 * nothing more; the comments go first there, so a comment gone leaves the
 * marker without it.
 *
 * A project that has not been switched has nothing here that changes what
 * it does: it has no internal blockers.
 *
 * Rows: none. Locks: none on existing tables beyond the references.
 */

create table internal_blocker (
  id uuid primary key,
  workspace_id uuid not null references workspace(id),
  project_id uuid not null references project(id) on delete cascade,
  task_id uuid not null references task(id) on delete cascade,
  /* The issue it is on, or none when it is on the task itself. */
  issue_id uuid references task_issue(id) on delete cascade,
  raised_by uuid not null references actor(id),
  raised_at timestamptz not null default now(),
  /* What is missing, pinned to the top of the task while the marker is on. */
  comment_id uuid references comment(id) on delete set null,
  hand_back_to uuid not null references actor(id),
  cleared_by uuid references actor(id),
  cleared_at timestamptz,
  /* What planning missed, said on clearing it. */
  closing_comment_id uuid references comment(id) on delete set null,
  check ((cleared_at is null) = (cleared_by is null))
);

/* One open marker a thing: the task, or one of its issues. */
create unique index internal_blocker_open_on_task on internal_blocker (task_id)
  where cleared_at is null and issue_id is null;
create unique index internal_blocker_open_on_issue on internal_blocker (issue_id)
  where cleared_at is null and issue_id is not null;
/* A project's count over time. */
create index internal_blocker_of_project on internal_blocker (project_id, raised_at);

alter table internal_blocker enable row level security;
create policy ib_read on internal_blocker for select using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
create policy ib_write on internal_blocker for insert with check (
  workspace_id = current_workspace() and project_id in (select visible_projects())
  /* And on a task of that project, so a marker cannot name one place and sit in another. */
  and exists (select 1 from task t where t.id = task_id and t.project_id = internal_blocker.project_id)
  and (issue_id is null or exists (select 1 from task_issue i where i.id = issue_id and i.task_id = internal_blocker.task_id)));
create policy ib_update on internal_blocker for update using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
grant select, insert, update on internal_blocker to tracker_app;
