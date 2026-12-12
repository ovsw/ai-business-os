/*
 * A task follows its issues out of Triage and Planning too (OS-29, Ovi
 * 2026-12-02).
 *
 * Magoris worked out a task's stage from its issues only once the task was
 * in Planned or Work Started. GitHub builds an issue whatever stage its task
 * is in: twelve issues filed on GitHub on 2026-12-01 each made a request in
 * Triage, were built and merged within hours, and their requests stayed in
 * Triage with every issue Built. `taskStageFromIssues` (`issues.ts`) now
 * moves a task from Triage and Planning as well.
 *
 * This is for the tasks already left behind, by the same rule: Internal
 * Review when all its issues are Built and no external blocker holds it,
 * Work Started when one has started. Each goes to the top of its new column,
 * its subtasks with it, and its history says so.
 */
create temp table caught_up on commit drop as
with seen as (
  select t.id, t.workspace_id, t.project_id, t.author_id, t.list_id as from_list, l.stage as from_stage,
         bool_and(i.stage = 'built') as built,
         bool_or(i.stage in ('building', 'built')) as started,
         exists (
           select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
           where h.task_id = t.id and b.closed_at is null and not b.client_review
         ) as held
  from task t
  join project p on p.id = t.project_id and p.work_model
  join task_list l on l.id = t.list_id
  join task_issue i on i.task_id = t.id
  where t.parent_id is null and t.deleted_at is null
    and l.stage in ('triage', 'planning', 'planned', 'work_started')
  group by t.id, l.stage
), aimed as (
  select s.*,
         case
           when s.built and not s.held then 'internal_review'
           when s.started and s.from_stage <> 'work_started' then 'work_started'
         end as to_stage
  from seen s
)
select a.id, a.workspace_id, a.project_id, a.author_id, a.from_list, d.id as to_list
from aimed a
join task_list d on d.project_id = a.project_id and d.stage = a.to_stage and d.deleted_at is null;

update task t set list_id = c.to_list, decided_at = now(), updated_at = now()
from caught_up c where t.id = c.id;

update task s set list_id = c.to_list
from caught_up c where s.parent_id = c.id and s.deleted_at is null;

/* The keys of the columns they arrived in, written again in the library's
   own run (as migration 068 did): the arrivals first, then what was there,
   in the order it was drawn. */
create or replace function pg_temp.order_key(n bigint) returns text as $$
  select case
    when n < 62 then 'a' || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (n % 62)::int + 1, 1)
    else 'b'
      || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (((n - 62) / 62) % 62)::int + 1, 1)
      || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', ((n - 62) % 62)::int + 1, 1)
  end
$$ language sql immutable;

with ordered as (
  select t.id,
         row_number() over (
           partition by t.list_id
           order by (t.id in (select id from caught_up)) desc, t.sort_key, t.created_at, t.id
         ) - 1 as n
  from task t
  where t.deleted_at is null and t.parent_id is null
    and t.list_id in (select to_list from caught_up)
)
update task t set sort_key = pg_temp.order_key(ordered.n)
from ordered where t.id = ordered.id;

insert into activity_event (id, workspace_id, project_id, actor_id, action, object_type, object_id, origin, meta)
select gen_random_uuid(), c.workspace_id, c.project_id, c.author_id, 'task.update', 'task', c.id, 'system',
       jsonb_build_object('moved_to', d.name, 'moved_from', f.name, 'from_issues', true)
from caught_up c
join task_list d on d.id = c.to_list
join task_list f on f.id = c.from_list;
