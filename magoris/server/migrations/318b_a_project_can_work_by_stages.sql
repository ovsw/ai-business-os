/*
 * A project can be switched to the work model, Magoris's own
 * (ovsw/ai-business-os#181, the first part of #179). Its name follows
 * Tuff's 318, so the numbers stay Tuff's (`FORK.md`).
 *
 * A switched project has one list per task stage — Triage, Planning,
 * Planned, Work Started, Internal Review, Client Review, Done, Rejected,
 * Canceled — each marked with the stage it stands for. The stage is still
 * the list a task sits in. Those lists cannot be deleted, and their stage
 * cannot change: a trigger holds it, so it holds for whatever writes the
 * row, not only for the endpoints that refuse it first.
 *
 * Every new task of a switched project arrives in Triage, however it was
 * made: a person, an agent, GitHub, a feedback page, an import, a copy, a
 * repeat. A trigger again, before the one that stamps a finished task
 * (triggers of one kind run in name order, and `task_arrives_in_triage`
 * comes before `task_finished_follows_list`). Subtasks are left where
 * their parent is, as they always were.
 *
 * A task gets a size — large, medium, small or tiny — and keeps the reason
 * it was rejected or canceled.
 *
 * A project that has not been switched has nothing here that changes what
 * it does: `work_model` is false, its lists have no stage, the triggers
 * return at once.
 *
 * Rows: none. Locks: `project`, `task_list` and `task`, for adding
 * nullable columns and one with a constant default (no rewrite).
 */

alter table project add column work_model boolean not null default false;

alter table task_list add column stage text
  check (stage in ('triage', 'planning', 'planned', 'work_started', 'internal_review',
                   'client_review', 'done', 'rejected', 'canceled'));

/* One list a stage, in a project. */
create unique index task_list_one_per_stage on task_list (project_id, stage)
  where stage is not null and deleted_at is null;

alter table task add column size text check (size in ('large', 'medium', 'small', 'tiny'));
alter table task add column rejected_reason text check (char_length(rejected_reason) <= 2000);
alter table task add column canceled_reason text check (char_length(canceled_reason) <= 2000);

/*
 * A stage list stays what it is. Its name, its colour, its mark, its place
 * and its agent are the person's; whether it is there, which stage it is,
 * whether it finishes work and whether it is the Triage are not.
 */
create function task_list_stage_holds() returns trigger
language plpgsql as $$
begin
  if old.stage is null then
    return new;
  end if;
  if new.stage is distinct from old.stage
     or (new.deleted_at is not null and old.deleted_at is null)
     or new.finishes is distinct from old.finishes
     or new.intake is distinct from old.intake
     or new.project_id is distinct from old.project_id then
    raise exception 'a stage list cannot be removed or changed' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger task_list_stage_holds
  before update on task_list
  for each row execute function task_list_stage_holds();

/*
 * Into the project's Triage, when the project is switched. A definer, so
 * the worker's role — which has no table of its own — finds the list as
 * the application's does.
 */
create function task_arrives_in_triage() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare triage uuid;
begin
  if new.parent_id is not null then
    return new;
  end if;
  if not exists (select 1 from project where id = new.project_id and work_model) then
    return new;
  end if;
  select id into triage from task_list
  where project_id = new.project_id and stage = 'triage' and deleted_at is null;
  if triage is not null then
    new.list_id := triage;
  end if;
  return new;
end $$;
revoke execute on function task_arrives_in_triage() from public;

create trigger task_arrives_in_triage
  before insert on task
  for each row execute function task_arrives_in_triage();
