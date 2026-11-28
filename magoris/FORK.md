# What Magoris changed from Tuff

Magoris starts from [Tuff](https://github.com/usetuff/tuff) 1.1.0, commit `4153110`.
This file lists every change of ours on top of it.

Since 2026-11-26 Magoris lives in the folder `magoris/` of
[ovsw/ai-business-os](https://github.com/ovsw/ai-business-os). Before that it had
a repo of its own, ovsw/magoris. The commits in the table below are commits of that
old repo; they came along with the code and are in this repo's history. The issues
in the table are that old repo's issues, written `ovsw/magoris#N`.

## Changes of ours

| Change | Issue | Commits | How it sits on Tuff's code |
|---|---|---|---|
| Tuff's workflows that close pull requests and publish Tuff's releases are removed | ovsw/magoris#1 | `88a19e5` | Keep both removed. |
| The name, the icons, and what the app says about itself are Magoris's. Tuff's issue templates, contributing guide, security policy, code of conduct and one support address are removed | ovsw/magoris#2 | `9f8859c`, `2ca8b2e` | The widest change (166 files). Code taken from Tuff that touches its own name or icons needs the same rename. New text of Tuff's that says "Tuff" to a person gets the same rename. |
| The agent hand-over limit is a server setting: `AGENT_CHAIN_MOST` (default 3) and `AGENT_HANDOFFS_PER_HOUR` (default 60). Our servers run with `AGENT_CHAIN_MOST=20` | ovsw/magoris#3 | `a26059e` | Keep. If Tuff makes the limit a setting itself, we may take their way and drop ours. |
| A typed `@Name` or `@id` is stored as a mention, in what agents write through the agent tools and in what people save over HTTP | ovsw/magoris#4 | `a26059e`, `fa48072` | Keep. It touches the save paths under `server/src/http` and `server/src/mcp/tools.ts`; the matching itself is in `server/src/naming.ts`, a file of ours. |
| CI runs from this repo's root workflow, `.github/workflows/magoris-ci.yml`: the `check` job only, on pull requests and pushes to main that change something under `magoris/`, and not for Markdown alone. Tuff's two Docker jobs are dropped, since we do not use the Docker install. Tuff runs all three on pushes to main only | ovsw/magoris#7, ovsw/ai-business-os#102 | `3764f59`, and the pull request of ovsw/ai-business-os#102 | Ours now. Tuff's `.github/` folder is not kept. |
| A project's GitHub link can stop new tasks from creating issues. Tuff's issue sync is called "Full two-way sync" in the project's settings, and a checkbox under it, "Don't create GitHub issues for new Magoris tasks", leaves a task made in Magoris off GitHub while an issue made on GitHub still gets its task and every pair still syncs both ways. Off by default | ovsw/ai-business-os#151 | the pull request of ovsw/ai-business-os#151 | Keep. Migration `318a_a_link_can_leave_new_tasks_off_github.sql` adds `github_link.no_new_issues` and redefines `github_target`; the worker's one change is in `fieldsOut` (`server/src/githubIssues.ts`), where an unpaired task makes no issue; the setting is `PATCH /api/projects/:id/github` and a checkbox in `web/src/ui/Github.tsx`. |
| The work model, part one: a project can be switched to work by stages. A switched project has one list per task stage (Triage, Planning, Planned, Work Started, Internal Review, Client Review, Done, Rejected, Canceled), which can't be deleted, change their stage or start or stop finishing tasks. Every new task in it arrives in Triage, however it was made. A task has a size (large, medium, small, tiny); it needs one to enter Planning. A request leaves Triage only accepted into Planning or rejected with a reason; a task is canceled with a reason from any stage after Triage; one request can be split into several tasks in Planning. A project that is not switched works as before. A copy of a switched project is not switched | ovsw/ai-business-os#181 (part of #179) | the pull request of ovsw/ai-business-os#181 | Keep. Migration `318b_a_project_can_work_by_stages.sql` adds `project.work_model`, `task_list.stage`, `task.size`, `task.rejected_reason` and `task.canceled_reason`, and two triggers: one holds a stage list, one puts a new task of a switched project in Triage. Our files: `server/src/stages.ts` (the stage rules), `server/src/http/workModel.ts` (`POST /api/projects/:id/work-model`, `POST /api/tasks/:id/split`), `web/src/ui/workModel.tsx`, `web/src/ui/projectSettings/workModel.tsx`, `web/src/words/workModel.ts`. In Tuff's code: `PATCH /api/tasks/:id` takes `size` and `reason` and asks `stageMove`; making a task, the lists' read, deleting or changing a list and turning Triage off know the stages (`server/src/http/tasks.ts`); the project reads answer `work_model` (`projects.ts`); the task screen, the board's cards, the list's rows and the project's settings draw them. |
| The work model, part two: in a switched project a task has one assignee, whoever owns its next step. A switched project has an owner, whoever switched it; a task entering Triage, Planning or Internal Review is given to the owner, whoever was on it before. More than one assignee is refused through the API, MCP and the web app, whose assignee picker takes one person or agent there. Subtasks have one assignee too and go where their task goes. A project that is not switched works as before | ovsw/ai-business-os#182 (part of #179) | the pull request of ovsw/ai-business-os#182 | Keep. Migration `318c_a_task_has_one_assignee.sql` adds `project.owner_id` and a trigger on `task` that gives a task entering an owner's stage to the owner and keeps the first assignee of several, for whatever writes the row. Our files: `server/src/stages.ts` (`assigneesFit`, the refusal), `server/src/http/workModel.ts` (switching sets the owner). In Tuff's code: making a task, a subtask and `PATCH /api/tasks/:id` refuse a second assignee and report who the trigger put on (`server/src/http/tasks.ts`); `WhoPick` is `single` in a switched project on the board's cards, the list's rows, the task screen and the new task and subtask forms. |
| The work model, part three: in a switched project an issue is a record of its own, always a task's, with its GitHub issue number, a stage (To Spec, To Build, Building, Built) and one assignee; it replaces Tuff's "a GitHub issue is a task" sync there. An issue made under a task in Magoris is made on GitHub; an issue made on GitHub arrives under the task its words name, or as a request in Triage. A task can't leave Planning while an issue is To Spec, nor without an issue unless it is tiny. An issue is Building when a branch or pull request names it (`34-fix`, `#34`) and Built when that pull request is merged into the task's branch, named for its handle, or when GitHub closes it as done. The task moves to Work Started when its first issue starts building and to Internal Review when all are Built; a merged pull request or a closed issue never moves a task to Done. The PM agent is woken when an issue in To Build is given to it. The task screen lists its issues. A project that is not switched works as before | ovsw/ai-business-os#183 (part of #179) | the pull request of ovsw/ai-business-os#183 | Keep. Migration `318d_a_task_is_built_by_its_issues.sql` adds `task_issue` and the `issue` kind of `github_out`. Our files: `server/src/issues.ts` (the task's stage worked out from its issues, and how a branch or pull request names an issue), `server/src/http/issues.ts` (`POST /api/tasks/:id/issues`, `PATCH /api/issues/:id`), `IssuesOnTask` in `web/src/ui/workModel.tsx`. In Tuff's code: `stageMove` (`server/src/stages.ts`, ours) asks about issues when a task leaves Planning; `GET /api/tasks/:id` answers `issues`; `record` (`server/src/http/activity.ts`) queues nothing to GitHub for a task of a switched project; the worker sends it to the switched path at the end of `server/src/githubIssues.ts` (`fromIssueOfTask`, `issueOut`, an import of its own) and, in `server/src/githubWork.ts`, moves issues instead of tasks for pull requests and pushes and ignores sub-issue events; the task's history words an issue added or changed (`web/src/data/said.ts`, `web/src/words/said.ts`). |
| The work model, part four: in a switched project an external blocker is a record of its own: what is needed, who from, call or async, a stage (To Spec, Ready to send, Scheduled for a call or Sent for an async ask, then Solved, or Dropped with a reason), the day it was asked and the days it was chased, and the tasks it holds, each wholly or by the issues it names. It is the project owner's. One blocker can hold several tasks of its project. An issue it holds can't start building, nor can any issue of a task it holds wholly; a task it holds can't go to Internal Review, by a move or by the stage worked out from its issues; the refusal names the blocker. Sending an async ask past the project's Sent limit (three unless set) warns and still sends it. The project has one list of what it waits on, by stage with Ready to send ordered by the work each holds, or by how overdue. Raising, solving and dropping write an entry in the thread of each task held; chasing doesn't. A task in Planned or Work Started that a blocker holds with nothing left that can move is "Waiting on client", worked out and never stored, and sits folded at the foot of its board column. Closing the last blocker that holds work wakes the agent on it. Canceling a task drops the blockers that held only it, with the reason "task canceled". A project that is not switched works as before; its task-to-task "Blocked by" is untouched | ovsw/ai-business-os#184 (part of #179) | the pull request of ovsw/ai-business-os#184 | Keep. Migration `318e_a_blocker_holds_work.sql` adds `external_blocker`, `external_blocker_hold`, `project.sent_limit` and `task_waits_on_client`. Our files: `server/src/blockers.ts` (holding, the reads, the wake-up, dropping with a canceled task), `server/src/http/blockers.ts` (`POST /api/tasks/:id/blockers`, `POST /api/blockers/:id/holds`, `PATCH /api/blockers/:id`, `POST /api/blockers/:id/chases`, `GET /api/projects/:id/blockers`), `PATCH /api/projects/:id/work-model` in `server/src/http/workModel.ts`, `web/src/ui/blockers.tsx`, `web/src/words/blockers.ts`. In Tuff's code: `PATCH /api/issues/:id` and `stageMove` and `taskStageFromIssues` (ours) refuse held work; `PATCH /api/tasks/:id` drops the blockers of a canceled task; `GET /api/tasks/:id` answers `blockers` and `waits_on_client` and the board's rows `waits_on_client` (`server/src/http/tasks.ts`); the project reads answer `sent_limit` (`projects.ts`); the board folds waiting tasks in `web/src/ui/tasks/boardView.tsx`; the task screen and the project's settings draw the blockers; the task's history words them (`web/src/data/said.ts`, `web/src/words/said.ts`). |

## Left as Tuff's on purpose

- The Docker install: the scripts, the compose files, the `Dockerfile` and `docs/self-hosting.md`, apart from its section "What leaves your server", which is ours and held true by `server/test/what-leaves.test.ts` (#124). We run without Docker.
- `CHANGELOG.md`, which is Tuff's own up to 1.1.0.
- The database migrations.
- Inner names nobody sees: cookies, key labels, the update check.
- The licence, AGPL-3.0-only, and Tuff's copyright notices. These must stay.

## Tuff's later releases

Tuff is where Magoris started, not a source we merge from. When a Tuff release
adds a feature or a fix, we decide whether we want it. If we do, we read how Tuff
did it and write our own, with an issue and a pull request like any other change.

Below are the Tuff releases we have looked at, newest first (ovsw/ai-business-os#103).
Each item is "proposed" until Ovi decides; then it becomes "taken (#issue)" or
"skipped". A Tuff migration we take keeps Tuff's number; a number we skip stays
unused. A migration of our own takes the number of the Tuff file it follows and a
letter (`317a_signing_out_waits_for_the_account.sql`, #119), so it runs after what
it builds on and uses no number Tuff has or will.

`magoris/scripts/tuff-releases-check.sh` lists Tuff releases newer than the
newest one here and exits 1 when there is one. Add a release here once it has
been looked at.

### 1.2.0 (looked at 2026-11-26)

Tuff's [release notes](https://github.com/usetuff/tuff/releases/tag/v1.2.0).
At this release our code at every place below was still Tuff's 1.1.0, apart from
the rename and the changes in the table above.

| Item | Tuff's change | State |
|---|---|---|
| Security: a new email address is confirmed only from the account that asked | [bdc6c43](https://github.com/usetuff/tuff/commit/bdc6c43), [a8c32db](https://github.com/usetuff/tuff/commit/a8c32db), [2a12d29](https://github.com/usetuff/tuff/commit/2a12d29), [ec7db5d](https://github.com/usetuff/tuff/commit/ec7db5d) | taken (#114) |
| Security: whoever held an account before its owner took it back keeps nothing | [a6ac99e](https://github.com/usetuff/tuff/commit/a6ac99e), [bc5376b](https://github.com/usetuff/tuff/commit/bc5376b), [a7d9110](https://github.com/usetuff/tuff/commit/a7d9110), [b141fbb](https://github.com/usetuff/tuff/commit/b141fbb) | taken (#115) |
| Security: an invitation proves an address only if the server mailed it there | [61ad3da](https://github.com/usetuff/tuff/commit/61ad3da) | taken (#116) |
| Security: a workspace joined before the address was proved is asked about, not kept | [0584ebb](https://github.com/usetuff/tuff/commit/0584ebb) | taken (#117) |
| Security: an announcement is changed only by its author, the owner, the project's lead, or an agent's connector | [018e6ec](https://github.com/usetuff/tuff/commit/018e6ec) | taken (#118) |
| Security: an account a sign-in provider made on an unverified email can be taken back | part of [d59e912](https://github.com/usetuff/tuff/commit/d59e912) | skipped |
| A refresh token asked twice at once gives one session, and a sign-out is not undone | [1da9f4b](https://github.com/usetuff/tuff/commit/1da9f4b), [3ed7dce](https://github.com/usetuff/tuff/commit/3ed7dce) | taken (#119) |
| The session is renewed a minute before it ends | [dea52e5](https://github.com/usetuff/tuff/commit/dea52e5) | taken (#120) |
| A notification switch pressed while loading no longer flips back | [36ca778](https://github.com/usetuff/tuff/commit/36ca778) | taken (#121) |
| A project that had a GitHub repository is deleted fully; a sample project can't link one | [63e6ae2](https://github.com/usetuff/tuff/commit/63e6ae2), [624ca3f](https://github.com/usetuff/tuff/commit/624ca3f), [5e4a161](https://github.com/usetuff/tuff/commit/5e4a161) | taken (#122) |
| Code blocks show and highlight their language, wrap or number lines, copy in one press | [c20dcbc](https://github.com/usetuff/tuff/commit/c20dcbc) | taken (#123) |
| A test fails when the code reaches an outside address the guide doesn't name | [1d29102](https://github.com/usetuff/tuff/commit/1d29102), [7e9f647](https://github.com/usetuff/tuff/commit/7e9f647) | taken (#124) |
| `scripts/check.sh` uses the Postgres already at `DATABASE_URL`; browser tests pass with no mail | [125610c](https://github.com/usetuff/tuff/commit/125610c) | taken (#125) |
| Documents and announcements as wide as a task; an announcement's title wraps | [06aaa78](https://github.com/usetuff/tuff/commit/06aaa78), [45ae5b9](https://github.com/usetuff/tuff/commit/45ae5b9), [cbb520a](https://github.com/usetuff/tuff/commit/cbb520a) | taken (#126) |
| A click into a document just opened keeps its caret | [f1b2ba9](https://github.com/usetuff/tuff/commit/f1b2ba9) | taken (#127) |
| The open project and room are never cut from the sidebar's capped lists | [5559eb9](https://github.com/usetuff/tuff/commit/5559eb9) | taken (#128) |
| Small looks: segmented control centred, wrapped chip gap, thread dragged to any width | [c919e63](https://github.com/usetuff/tuff/commit/c919e63), [2172bc5](https://github.com/usetuff/tuff/commit/2172bc5), [c4a82b3](https://github.com/usetuff/tuff/commit/c4a82b3), [6a55cc8](https://github.com/usetuff/tuff/commit/6a55cc8) | taken (#129) |
| Announcement drafts only their author sees | [0b10e43](https://github.com/usetuff/tuff/commit/0b10e43) | skipped |
| Sign in through your own OpenID Connect provider | [d59e912](https://github.com/usetuff/tuff/commit/d59e912) | skipped |
| Small UI changes: Subscribe as a switch, task person from a list, new workspace asks for its mark first | [f12f227](https://github.com/usetuff/tuff/commit/f12f227), [63302eb](https://github.com/usetuff/tuff/commit/63302eb), [108430d](https://github.com/usetuff/tuff/commit/108430d), [0a0cd56](https://github.com/usetuff/tuff/commit/0a0cd56) | skipped |
| The operator's admin gets a Plans tab: who signed up and who pays | [d9192fc](https://github.com/usetuff/tuff/commit/d9192fc) | skipped |
| Tuff's public site answers agents: Markdown pages, Link headers, an API catalog | [f07c943](https://github.com/usetuff/tuff/commit/f07c943) | skipped |

## How changes are made here

- Every change to Magoris gets an issue in [ovsw/ai-business-os](https://github.com/ovsw/ai-business-os), a branch and a pull request that closes the issue.
- The table above is the record up to the move into this repo. Later changes are this repo's history under `magoris/`.
- Magoris stays under AGPL-3.0-only, and Tuff's copyright notices stay in place.
