/*
 * A GitHub link can stop new tasks from creating issues, Magoris's own
 * (ovsw/ai-business-os#151). Its name follows Tuff's 318, so the numbers
 * stay Tuff's (`FORK.md`).
 *
 * With issues on, every top-level task made here became an issue on
 * GitHub (148). Not everything here should be one. `no_new_issues` keeps
 * the rest of the sync as it is — an issue made on GitHub still gets its
 * task, and every pair is kept the same both ways — and leaves a task made
 * here, or a subtask added here under a paired task, off GitHub. Off by
 * default: a link made before this keeps doing what it did.
 *
 * `github_target` is how the worker finds a project's link; it answers
 * the new column too. Its columns change, so it is dropped and made again,
 * with the rights 153 gave it.
 *
 * Rows: none. Locks: `github_link`, for adding a column with a constant
 * default (no rewrite).
 */

alter table github_link add column no_new_issues boolean not null default false;

drop function github_target(uuid);
create function github_target(p_project uuid) returns table (
  link_id uuid, repo_name text, installation_id bigint, linked_by uuid, issues boolean, no_new_issues boolean,
  workspace_id uuid, project_key text
)
language sql stable security definer set search_path = public, pg_temp as $$
  select l.id, l.repo_name, i.installation_id, l.linked_by, l.issues, l.no_new_issues, l.workspace_id, p.key::text
  from github_link l
  join github_install i on i.id = l.install_id and i.deleted_at is null
  join project p on p.id = l.project_id
  where l.project_id = p_project and l.deleted_at is null and l.stopped_at is null
$$;
revoke execute on function github_target(uuid) from public, tracker_app;
grant execute on function github_target(uuid) to tracker_worker;
