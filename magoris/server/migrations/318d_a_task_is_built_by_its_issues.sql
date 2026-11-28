/*
 * In a project switched to the work model, an issue is a record of its
 * own: one piece of how a task gets built. Magoris's own
 * (ovsw/ai-business-os#183, the third part of #179). Its name follows 318c,
 * so the numbers stay Tuff's (`FORK.md`).
 *
 * An issue belongs to exactly one task, carries its GitHub issue number
 * once GitHub has made it, a stage (To Spec, To Build, Building, Built)
 * and one assignee. To Spec and To Build are set in Magoris; Building and
 * Built are set by what GitHub says (`server/src/issues.ts`). It replaces,
 * for a switched project, Tuff's "a GitHub issue is a task" pairing
 * (`github_issue`), which a project that has not been switched keeps.
 *
 * `seen` is what GitHub last said of the fields this side sends (its
 * title, its assignee's login), so a change is told from an echo, as
 * `github_issue.seen` does for a task.
 *
 * It goes with its task and its project by cascade, so deleting a project
 * for good (`purge_project_rows`) needs nothing more; with its link
 * unlinked it stays, without the link.
 *
 * `github_out` takes a new kind, `issue`: an issue made or changed here,
 * owed to GitHub.
 *
 * A project that has not been switched has nothing here that changes what
 * it does: it has no issues.
 *
 * Rows: none. Locks: `github_out`, for its check.
 */

create table task_issue (
  id uuid primary key,
  workspace_id uuid not null references workspace(id),
  project_id uuid not null references project(id) on delete cascade,
  task_id uuid not null references task(id) on delete cascade,
  author_id uuid not null references actor(id),
  title text not null check (char_length(title) between 1 and 300),
  stage text not null default 'to_spec' check (stage in ('to_spec', 'to_build', 'building', 'built')),
  assignee_id uuid references actor(id),
  /* GitHub's, once it has made the issue: its number in the repository of
     the link it was made under, and its own id. */
  link_id uuid references github_link(id) on delete set null,
  number int check (number > 0),
  github_id bigint,
  seen jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index task_issue_of_task on task_issue (task_id, created_at);
/* One issue a number, in one repository's link. */
create unique index task_issue_once on task_issue (link_id, number) where link_id is not null and number is not null;

create trigger touch before update on task_issue
  for each row execute function touch_updated_at();

alter table task_issue enable row level security;
create policy tis_read on task_issue for select using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
create policy tis_write on task_issue for insert with check (
  workspace_id = current_workspace() and project_id in (select visible_projects())
  /* And on a task of that project, so an issue cannot name one place and sit in another. */
  and exists (select 1 from task t where t.id = task_id and t.project_id = task_issue.project_id));
create policy tis_update on task_issue for update using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
create policy tis_delete on task_issue for delete using (
  workspace_id = current_workspace() and project_id in (select visible_projects()));
grant select, insert, update, delete on task_issue to tracker_app;

alter table github_out drop constraint github_out_kind_check;
alter table github_out add constraint github_out_kind_check check (kind in ('task', 'comment', 'gone', 'import', 'issue'));
