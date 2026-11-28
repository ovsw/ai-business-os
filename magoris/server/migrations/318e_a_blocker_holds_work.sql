/*
 * In a project switched to the work model, an external blocker is a record
 * of its own: something we wait for from a client or another contractor.
 * Magoris's own (ovsw/ai-business-os#184, the fourth part of #179). Its
 * name follows 318d, so the numbers stay Tuff's (`FORK.md`).
 *
 * A blocker says what is needed, who from, whether it is a call or async,
 * and where it stands: To Spec, Ready to send, Scheduled (a call) or Sent
 * (async), then Solved or Dropped, with the reason when Dropped. It keeps
 * the day it was asked and the days it was chased. It is the project
 * owner's, as every ask to a client goes through them for now.
 *
 * It holds work (`external_blocker_hold`): a task wholly, a row with no
 * issue, or the issues it names within one. One blocker can hold several
 * tasks of its project, so "send the brand photos" is asked once. What
 * holding means — an issue that cannot start building, a task that cannot
 * go to Internal Review — is `server/src/blockers.ts`.
 *
 * "Waiting on client" is worked out, never stored:
 * `task_waits_on_client` says it for a task — in Planned or Work Started,
 * held by an open blocker, and nothing left in it that can move.
 *
 * A project gets the number of asks it may have in Sent before sending one
 * more warns: three unless said.
 *
 * A project that has not been switched has nothing here that changes what
 * it does: it has no blockers, and its tasks never wait on a client.
 *
 * Rows: none. Locks: `project`, for adding a column with a constant
 * default (no rewrite).
 */

alter table project add column sent_limit int not null default 3 check (sent_limit between 1 and 99);

create table external_blocker (
  id uuid primary key,
  workspace_id uuid not null references workspace(id),
  project_id uuid not null references project(id) on delete cascade,
  author_id uuid not null references actor(id),
  needed text not null check (char_length(needed) between 1 and 500),
  from_whom text not null check (char_length(from_whom) between 1 and 200),
  reach text not null check (reach in ('call', 'async')),
  stage text not null default 'to_spec'
    check (stage in ('to_spec', 'ready_to_send', 'scheduled', 'sent', 'solved', 'dropped')),
  /* A call is scheduled, an async ask is sent. */
  check (not (reach = 'call' and stage = 'sent') and not (reach = 'async' and stage = 'scheduled')),
  assignee_id uuid references actor(id),
  asked_on date,
  chased_on date[] not null default '{}' check (cardinality(chased_on) <= 200),
  dropped_reason text check (char_length(dropped_reason) <= 2000),
  check ((stage = 'dropped') = (dropped_reason is not null)),
  closed_at timestamptz,
  check ((stage in ('solved', 'dropped')) = (closed_at is not null)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index external_blocker_open on external_blocker (project_id) where closed_at is null;

create trigger touch before update on external_blocker
  for each row execute function touch_updated_at();

alter table external_blocker enable row level security;
create policy xb_read on external_blocker for select using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
create policy xb_write on external_blocker for insert with check (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
create policy xb_update on external_blocker for update using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
grant select, insert, update on external_blocker to tracker_app;

create table external_blocker_hold (
  blocker_id uuid not null references external_blocker(id) on delete cascade,
  workspace_id uuid not null references workspace(id),
  project_id uuid not null references project(id) on delete cascade,
  task_id uuid not null references task(id) on delete cascade,
  /* The issue it names within the task, or null for the whole task. */
  issue_id uuid references task_issue(id) on delete cascade,
  created_at timestamptz not null default now()
);

create unique index external_blocker_hold_once on external_blocker_hold (blocker_id, task_id, issue_id) nulls not distinct;
create index external_blocker_hold_of_task on external_blocker_hold (task_id);
create index external_blocker_hold_of_issue on external_blocker_hold (issue_id) where issue_id is not null;

alter table external_blocker_hold enable row level security;
create policy xbh_read on external_blocker_hold for select using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
create policy xbh_write on external_blocker_hold for insert with check (
  workspace_id = current_workspace() and project_id in (select visible_projects())
  /* A task of the blocker's own project, and an issue of that task. */
  and exists (select 1 from external_blocker b where b.id = blocker_id and b.project_id = external_blocker_hold.project_id)
  and exists (select 1 from task t where t.id = task_id and t.project_id = external_blocker_hold.project_id)
  and (issue_id is null or exists (
    select 1 from task_issue i where i.id = issue_id and i.task_id = external_blocker_hold.task_id)));
create policy xbh_delete on external_blocker_hold for delete using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
grant select, insert, delete on external_blocker_hold to tracker_app;

/*
 * Whether a task is waiting on the client: in Planned or Work Started, held
 * by an open external blocker, and every issue of it not yet Built held —
 * or the blocker names no issues, and holds the whole task. Asked as the
 * reader, under the tables' own policies.
 */
create function task_waits_on_client(t_id uuid) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select coalesce((
    select l.stage in ('planned', 'work_started')
    from task t join task_list l on l.id = t.list_id
    where t.id = t_id and t.parent_id is null), false)
  and exists (
    select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
    where h.task_id = t_id and b.closed_at is null)
  and (
    exists (
      select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
      where h.task_id = t_id and h.issue_id is null and b.closed_at is null)
    or not exists (
      select 1 from task_issue i
      where i.task_id = t_id and i.stage <> 'built'
        and not exists (
          select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
          where h.issue_id = i.id and b.closed_at is null)))
$$;
grant execute on function task_waits_on_client(uuid) to tracker_app;
