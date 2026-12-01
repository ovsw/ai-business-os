/*
 * A task in a project working by stages starts medium (ovsw/ai-business-os,
 * Ovi 2026-12-01).
 *
 * Most requests are medium, and a task with no size showed "No size" until
 * somebody picked one, with Accept greyed out beside it. Now a task made in
 * a switched project arrives medium, and whoever triages it changes the size
 * only when it is something else. A project not switched keeps no size, and
 * a subtask has none: neither is sized.
 *
 * The trigger that already places a new task in Triage gives it the size,
 * so every way a task is made — the screen, chat, an import, an agent —
 * gets it. The tasks already in switched projects with no size become
 * medium too; switching a project does the same (`http/workModel.ts`).
 */
create or replace function task_arrives_in_triage() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare triage uuid;
begin
  if new.parent_id is not null then
    return new;
  end if;
  if not exists (select 1 from project where id = new.project_id and work_model) then
    return new;
  end if;
  new.size := coalesce(new.size, 'medium');
  select id into triage from task_list
  where project_id = new.project_id and stage = 'triage' and deleted_at is null;
  if triage is not null then
    new.list_id := triage;
  end if;
  return new;
end $$;
revoke execute on function task_arrives_in_triage() from public;

update task t set size = 'medium'
from project p
where p.id = t.project_id and p.work_model
  and t.parent_id is null and t.size is null and t.deleted_at is null;
