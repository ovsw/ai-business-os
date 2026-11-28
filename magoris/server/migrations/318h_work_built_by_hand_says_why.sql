/*
 * In a project switched to the work model, work somebody built themselves
 * can say why: it had to be them, or it was only not set up yet for the
 * PM agent. Magoris's own (ovsw/ai-business-os#187, the seventh part of
 * #179). Its name follows 318f and leaves 318g to the part before it, so
 * the numbers stay Tuff's (`FORK.md`).
 *
 * The owner's worklist (`server/src/http/worklist.ts`) shows the work
 * marked "not set up yet", which is what to automate next. Nothing else
 * reads it: it moves nothing and refuses nothing.
 *
 * On a task (a tiny task, which is built without issues) and on an issue.
 * Null is not said yet. The endpoints say it only in a switched project.
 *
 * A project that has not been switched has nothing here that changes what
 * it does: its tasks never say it.
 *
 * Rows: none. Locks: `task` and `task_issue`, for adding a nullable column
 * (no rewrite).
 */

alter table task add column why_me text check (why_me in ('had_to_be_me', 'not_set_up_yet'));
alter table task_issue add column why_me text check (why_me in ('had_to_be_me', 'not_set_up_yet'));
