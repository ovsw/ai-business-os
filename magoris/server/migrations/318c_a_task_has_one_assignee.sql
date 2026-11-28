/*
 * In a project switched to the work model, a task has one assignee: whoever
 * owns its next step. Magoris's own (ovsw/ai-business-os#182, the second
 * part of #179). Its name follows 318b, so the numbers stay Tuff's
 * (`FORK.md`).
 *
 * A switched project has an owner: whoever switched it. Triage, Planning
 * and Internal Review are always the owner's steps, so a task entering one
 * of them is given to the owner, whoever was on it before. The endpoints
 * refuse more than one assignee with words a person can act on; this
 * trigger makes it true for whatever writes the row — a copy, an import,
 * GitHub — by keeping the first one.
 *
 * Subtasks keep the one-assignee rule and are not given to the owner: they
 * go where their task goes, and are a step of it, not a step of their own.
 *
 * A project that has not been switched has nothing here that changes what
 * it does: the trigger returns at once.
 *
 * Rows: `project.owner_id` for the projects already switched — whoever
 * switched each, or the workspace's first owner when that cannot be read;
 * and `task.assignee_ids` cut to the first for a task of those projects
 * with more than one.
 * Locks: `project`, for adding a nullable column (no rewrite).
 */

alter table project add column owner_id uuid references actor(id);

update project p set owner_id = coalesce(
  (select e.actor_id from activity_event e
   where e.project_id = p.id and e.action = 'project.update' and e.meta->>'work_model' = 'true'
   order by e.at desc limit 1),
  (select m.actor_id from membership m
   where m.workspace_id = p.workspace_id and m.role = 'owner' and m.deleted_at is null
   order by m.created_at limit 1))
where p.work_model and p.owner_id is null;

/*
 * The owner on a task entering an owner's stage, and one assignee at most.
 * A definer, as `task_arrives_in_triage` is, so the worker's role finds the
 * project and its people as the application's does. Named after it, so on
 * a new task it runs once the task is in Triage.
 */
create function task_one_assignee() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  owner uuid;
  switched boolean;
  stage text;
begin
  select p.work_model, p.owner_id into switched, owner from project p where p.id = new.project_id;
  if not coalesce(switched, false) then
    return new;
  end if;
  if new.parent_id is null and new.list_id is not null
     and (tg_op = 'INSERT' or new.list_id is distinct from old.list_id) then
    select l.stage into stage from task_list l where l.id = new.list_id;
    /* Given only while the owner can still be given work there, as the
       endpoints ask of anybody given a task (`assigneesBelong`). */
    if stage in ('triage', 'planning', 'internal_review') and owner is not null and exists (
      select 1 from membership m
      where m.workspace_id = new.workspace_id and m.actor_id = owner
        and m.deleted_at is null and m.joined_at is not null
        and (m.role = 'owner' or exists (
          select 1 from project_member pm
          where pm.project_id = new.project_id and pm.actor_id = owner and pm.deleted_at is null))) then
      new.assignee_ids := array[owner];
    end if;
  end if;
  if cardinality(new.assignee_ids) > 1 then
    new.assignee_ids := new.assignee_ids[1:1];
  end if;
  return new;
end $$;
revoke execute on function task_one_assignee() from public;

create trigger task_one_assignee
  before insert or update of list_id, assignee_ids, parent_id, project_id on task
  for each row execute function task_one_assignee();

/* The tasks of the projects already switched keep their first assignee, as
   the trigger keeps it for a task written from now on. */
update task t set assignee_ids = t.assignee_ids[1:1]
from project p
where p.id = t.project_id and p.work_model and cardinality(t.assignee_ids) > 1;
