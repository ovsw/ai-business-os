# What the Basecamp API lets the chief read and write

Research for issue #3. Written 2026-11-07. Nothing here is a decision.

## Sources and how they were checked

- **Official API docs**: [basecamp/bc3-api](https://github.com/basecamp/bc3-api), master at commit `ad0b2d5` (2026-11-07). The docs now call the product "Basecamp 5" and the API has grown a lot since the Basecamp 4 era: flat routes, an account event feed, "Everything" cross-project endpoints, My assignments, hill charts, and first-class AI "Agent" principals. Each claim below names its section file.
- **Installed CLI**: `basecamp` 0.11.0 (`basecamp --version`). Its help (`basecamp commands --json`, `basecamp <cmd> --help`) is the source for every CLI claim. The latest release is v0.24.2 (2026-11-07, GitHub releases). The [CLI README](https://github.com/basecamp/basecamp-cli) is cited where the help text is silent.
- **Live checks**, read-only GETs on account 6230954 with the `claude` profile (Clark, person 52809522) and the `ovi` profile (Ovi, person 52614802). No writes were made. Each live claim is marked "observed".
- **Ovi's practice**: `/work/dev/ovs/ops/wiki/topics/basecamp.md` for the real projects, client mode, and the Clark identity rule.

"Unverified" marks a claim that could not be checked against a primary source or a live call.

## Summary

- Everything the first loop needs is readable: account, project and person activity timelines; to-dos, lists, cards, messages, comments, documents, schedule, check-ins, Campfire lines; plus cross-project lists and search. Live checks confirm Clark can read all of it in the projects he is in.
- Everything the first loop needs is writable as Clark: to-dos (create, assign, due dates, complete), cards (create, move, assign), messages (draft or publish, category, client visibility), comments, documents, schedule entries, check-in answers, Campfire lines, subscriptions, client visibility toggles, hill chart dots, lineup markers.
- "Posting as Clark" is a CLI profile (`--profile claude`), not an API parameter: the API posts as whoever owns the token. There is no "post as X" parameter.
- Two activity sources exist: the **timeline** (what the UI shows as activity; account, project, person) and the **event feed** (`/events.json`, resumable, with a WebSocket push lane). The feed includes edits and chat lines; the timeline does not. Webhooks are per project and do not cover chat.
- Account-wide timeline (`/reports/progress.json`) returned 6 events for Clark and 0 for Ovi (observed). The per-project and per-person timelines work for both. The reason for the empty account view for Ovi is unverified.
- Rate limit: about 50 requests per 10 seconds per IP, with `Retry-After` on 429. Pagination is by `Link` header with 15, 30, 50, then 100 items per page.
- Main gaps: the installed CLI (0.11.0) is far behind (v0.24.2); the CLI's `webhooks --types` help lists only a subset of the API's types; hill chart progress updates and gauge needles have API endpoints but the CLI covers only part of them; the agent-only inbox (`/inbox.json`) refuses Clark because he is a User, not an Agent; Ovi's "My assignments" (Up Next) is reachable only with Ovi's own token.

## 1. Identity: who the chief acts as

- Every API request runs as the person behind the token. There is no parameter to post on behalf of someone else. The CLI README says: "Actions are posted as the authenticated user for the selected profile." (CLI README, "Multiple Identities").
- The CLI has named profiles. `basecamp profile list` shows two: `claude` (Clark) and `ovi` (default). Select one per command with `--profile <name>` or `BASECAMP_PROFILE=<name>` (CLI README; `basecamp profile --help`). The `--profile` flag is a global flag that `--help` does not list under "INHERITED FLAGS", but it works (observed: `basecamp api get /my/profile.json --profile claude`).
- Clark is a **User**, outside collaborator: `personable_type: User`, `employee: false`, `client: false`, `admin: false`, `owner: false`, `can_manage_projects: false`, `can_manage_people: false`, `can_access_hill_charts: true` (observed, `/my/profile.json`). Ovi is `employee: true, admin: true, owner: true` (observed).
- Basecamp 5 has a separate principal type, **Agent** (`personable_type: Agent`), that "authenticates with its own client-credentials token and acts as itself" (README, "Agents calling the API as themselves"). Agents cannot do account administration, cannot read or change webhooks "for now", and hold no personal state (bookmarks, drafts, pins, notification and timeline settings). Agents get two extra things Users do not: the inbox (`/inbox.json`, "Agents only for now") and `performed_by` attribution on delegated events. Clark is not an Agent today, so none of the agent-only surfaces apply to him (observed: `/inbox.json` returns 403 "Access denied" for Clark). Whether to make the chief an Agent is a decision, not covered here.
- Collaborators see everything in their projects; clients see only items shared with clients (wiki `basecamp.md`; README "Person types"). Clark is a collaborator in the projects he was added to. In the live check he could read CPC (48637124), which has `clients_enabled: true` (observed).
- OAuth access tokens expire after two weeks and are refreshed with a refresh token (`authentication.md`). The CLI refreshes automatically (`basecamp auth refresh`, `basecamp auth status` shows `expires_in`). Personal access tokens and the `client_credentials` grant for agents exist for machines that never sign in interactively (CLI README, "Personal access tokens", "Agents").

## 2. Reads

### 2.1 Activity: timeline, events, event feed

**Timeline** (`timeline.md`). "The timeline shows recent activity across your Basecamp account or within a specific project."

- `GET /reports/progress.json`: account-wide, paginated, all projects the user can access.
- `GET /projects/{id}/timeline.json`: one project, paginated.
- `GET /reports/users/progress/{person_id}.json`: one person's events, paginated under `events`.
- Fields: `id`, `created_at`, `kind`, `parent_recording_id`, `url`, `app_url`, `creator`, `performed_by` (agents only), `action`, `target`, `title`, `summary_excerpt`, `bucket`, `data`, `attachments`.
- Kinds the docs list as "common": `message_created`, `comment_created`, `todo_created`, `todo_completed`, `upload_created`, `document_created`, `schedule_entry_created`, `schedule_entry_rescheduled`, `question_created`, `question_answer_created`, `chat_transcript_rollup`, `kanban_card_created`, `kanban_card_completed`, `inbox_forward_created`, `client_correspondence_created`. The list is not exhaustive: observed kinds also include `google_document_created`, `document_moved_in`, `upload_active`; `hill_charts.md` adds `hill_version_created`.
- Edits are not in the timeline: "an edit has never appeared in a project's timeline or activity" (`event_feed.md`).
- CLI: `basecamp timeline` (account), `basecamp timeline --in <project>`, `basecamp timeline me` or `--person <id>`; `--all`, `-n`, `--page` for paging.
- Observed, 2026-11-07: `/projects/48637124/timeline.json` returned 15 events for both Clark and Ovi; `/reports/users/progress/52614802.json` (Ovi's person timeline) returned 15 events for both; `/reports/progress.json` returned 6 events for Clark and 0 for Ovi (`basecamp timeline --profile ovi` also says "0 recent events"). The wiki recorded the same empty account view on 2026-09-29. Reason unverified; the README says users have "timeline settings" that agents do not, which may be related but is not confirmed.

**Events on one recording** (`events.md`). `GET /recordings/{id}/events.json`: paginated history of one item ("An event is created any time a recording changes"). CLI: `basecamp events <id|url>`.

**Event feed** (`event_feed.md`, last changed 2026-10-30). An account-wide, resumable feed, "not an audit log, and not guaranteed delivery", with two lanes:

- Poll `GET /events.json`. Parameters: `since=<event id>`, `since=0` (replay all served history back to the feed's epoch), `since=now`, `position=<token>` to resume; filters `types`, `buckets`, `creators`, `performers`, `exclude_performers` (`self` is the loop guard for an agent that acts on what it hears), `actor_types`. Up to 100 events per page, oldest first, each a thin pointer (`id`, `kind`, `action`, `event_type`, `bucket_id`, `creator_id`, `performed_by_id`, `recording_id`, `created_at`, sometimes `details`). Envelope: `events`, `position`, `next`. The docs say to refetch the recording before acting.
- Live stream: `POST /events/stream_ticket.json` mints a two-minute ticket; connect an Action Cable WebSocket to the returned URL and subscribe to `EventsChannel` with the same filters. Live events "may be delayed, duplicated, or dropped"; polling repairs them within about 30 seconds. A stock Action Cable client cannot reconnect a ticket stream on its own.
- Catalog of types: `comment.created`, `comment.content_changed`, `message.created`, `message.content_changed`, `message.subject_changed`, `todo.created`, `todo.completed`, `todo.moved`, `todo.content_changed`, `todo.description_changed`, `todo.scheduled`, `todo.rescheduled`, `todo.unscheduled`, `todo.assignment_changed`, `card.created`, `card.completed`, `card.moved`, `card.content_changed`, `card.title_changed`, `card.due_on_changed`, `card.assignment_changed`, `chat.line.created`, `boost.created`, `question.created`, `question.answer.created`. Not in the catalog: documents, uploads, schedule entries, Google docs, forwards. An unfiltered subscription gets new types as they are added.
- The feed does not include template application, recurring to-do generation, or copies. Moves within a project are served as `todo.moved` / `card.moved`.
- Observed, 2026-11-07: `/events.json?since=now` works for Clark and for Ovi (returns a `position`). `/events.json?since=0` for Clark returned 100 events with `next`, the first dated 2026-09-16 (`todo.completed`), which is where this account's served history starts. The wiki already uses `basecamp api get "/events.json?since=0"`.
- CLI: no dedicated command in 0.11.0. Use `basecamp api get '/events.json?...'`. The 0.24 CLI README describes `basecamp connect`, a watcher for Agent principals (needs CLI 0.13.0 or later, and an Agent); not available with the installed version.

**Agent inbox** (`event_feed.md`, "Poll the inbox"). `GET /inbox.json` returns items addressed to the principal (mentioned, assigned, subscribed, watched, pinged, boosted), kept 30 days. "Agents only for now: any other principal receives 403 Forbidden." Observed: 403 for Clark.

**Notifications** (`my_notifications.md`). `GET /my/readings.json` returns the token owner's notification inbox (`unreads`, `reads`, `bubble_ups`, `scheduled_bubble_ups`); `PUT /my/unreads.json` marks read. This is the "Hey!" menu of the signed-in person only. CLI: `basecamp notifications`.

### 2.2 To-dos and lists

- Containers: project `dock` → `todoset` → to-do lists → to-dos (README "To-do hierarchy"; `todosets.md`, `todolists.md`, `todos.md`).
- `GET /todosets/{id}/todolists.json` (`status=archived|trashed` optional); `GET /todolists/{id}.json`; `GET /todolists/{id}/todos.json` (default active and not completed; `completed=true`; `status=archived|trashed`); `GET /todos/{id}.json` (first 100 subtasks in `steps`, `subtasks_count` is the true total).
- Cross-project (`everything.md`): `GET /todos/open.json`, `/todos/completed.json`, `/todos/unassigned.json`, `/todos/no_due_date.json`, `/todos/overdue.json`, each grouped by bucket and paginated by bucket; filters `assignee_ids[]` and `due=with|without|overdue`. There is no plain `/todos.json`. Observed: `/todos/open.json` for Clark returned 5 buckets, the first (Business Admin) with 38 open to-dos.
- Reports (`reports.md`): `GET /reports/todos/assigned.json` (people who can be assigned), `GET /reports/todos/assigned/{person_id}.json` (that person's active pending to-dos, `group_by=bucket|date`), `GET /reports/todos/overdue.json` (grouped by lateness). Observed: `/reports/todos/assigned/52614802.json` as Clark returns `grouped_by`, `person`, `todos` for Ovi. Cards are not in these reports.
- Generic (`recordings.md`): `GET /projects/recordings.json?type=Todo` (also `Todolist`), filters `bucket`, `status`, `sort`, `direction`.
- CLI: `basecamp todos list` (account-wide when no project; `--assignee`, `--due`, `--overdue`, `--unassigned`, `--no-due-date`, `--status`, `--todoset`), `basecamp todos show`, `basecamp todolists list|show`, `basecamp todosets list|show`, `basecamp reports assigned [person]`, `basecamp reports overdue`.

### 2.3 Card tables

- `GET /card_tables/{id}.json` (columns and wormholes), `GET /card_tables/columns/{id}.json`, `GET /card_tables/lists/{column_id}/cards.json` (paginated), `GET /card_tables/cards/{id}.json` (`card_tables.md`, `card_table_columns.md`, `card_table_cards.md`). Subtasks (steps) via `GET /recordings/{id}/subtasks.json` (`subtasks.md`).
- Cross-project: `GET /cards/open.json`, `/cards/completed.json`, `/cards/unassigned.json`, `/cards/no_due_date.json`, `/cards/not_now.json`, `/cards/overdue.json` with the same `assignee_ids[]` and `due` filters (`everything.md`).
- CLI: `basecamp cards list` (project or `--all-projects`), `cards show`, `cards columns`, `cards steps`. The project needs `--card-table` when it has more than one.

### 2.4 Messages and comments

- `GET /message_boards/{id}/messages.json` (active only; `sort`, `direction`), `GET /messages/{id}.json` (`messages.md`). Message types per project: `GET /buckets/{project}/categories.json` (`message_types.md`; project-scoped form required).
- Comments on any commentable recording: `GET /recordings/{id}/comments.json`, `GET /comments/{id}.json` (`comments.md`). A recording is commentable when it has `comments_count` and `comments_url`.
- Cross-project: `GET /messages.json`, `GET /comments.json`, newest first (`everything.md`). Observed: `/messages.json` for Clark returned 15 messages on page 1, newest "Status after M2 (6 Nov 2026)" in CAC.
- Drafts: `GET /my/drafts.json` lists the token owner's own unpublished messages, documents, uploads and client approvals or correspondences (`drafts.md`). Other people's drafts are not visible.
- CLI: `basecamp messages list|show`, `basecamp comments list [id]` (account-wide without an id), `basecamp comments thread`, `basecamp messagetypes list`, `basecamp drafts list`, `basecamp show <url> --comments`.

### 2.5 Documents, uploads, Google Docs links, folders

- Vault (Docs & Files) tree: `GET /vaults/{id}.json`, `GET /vaults/{id}/vaults.json`, `GET /vaults/{id}/documents.json`, `GET /vaults/{id}/uploads.json` (`vaults.md`, `documents.md`, `uploads.md`). Google Docs links: `GET /google_documents/{id}.json` (`google_documents.md`). Upload versions: `GET /uploads/{id}/versions.json`.
- Cross-project: `GET /files.json` (uploads, rich text attachments and documents side by side; `kind=images|pdfs|documents|videos`, `people_ids[]`) (`everything.md`).
- Generic: `GET /projects/recordings.json?type=Document|Upload|Vault`. The wiki notes (2026-09-29) that this never includes Google Doc links; `GoogleDocument` is indeed not in the allowed `type` list (`recordings.md`). Search finds them (`search.md`, observed in the wiki).
- CLI: `basecamp docs list` (one folder, unpaginated, or `--all-projects`), `docs show`, `docs documents`, `docs uploads`, `docs folders`, `docs download`, `docs versions`, `basecamp attachments list|download`.

### 2.6 Schedule

- `GET /schedules/{id}.json`, `GET /schedules/{id}/entries.json` (`status` filter), `GET /schedule_entries/{id}.json` (recurring entries redirect to the first occurrence; `.../occurrences/YYYYMMDD.json`) (`schedules.md`, `schedule_entries.md`).
- Cross-project: `GET /reports/schedules/upcoming.json?window_starts_on=&window_ends_on=` returns `schedule_entries`, `recurring_schedule_entry_occurrences`, and `assignables` (to-dos, cards, steps with due dates in the window). "The BC5 `/calendar` web view is HTML-only" (`reports.md`).
- CLI: `basecamp schedule info|entries|show`, `basecamp reports schedule`.

### 2.7 Automatic check-ins

- `GET /questionnaires/{id}.json`, `GET /questionnaires/{id}/questions.json`, `GET /questions/{id}.json`, `GET /questions/{id}/answers.json` (`date`, `creator_id` filters), `GET /questions/{id}/answers/by.json`, `GET /questions/{id}/answers/by/{person}.json`, `GET /question_answers/{id}.json` (`questionnaires.md`, `questions.md`, `question_answers.md`).
- Cross-project: `GET /checkins.json`, every answer newest first (`everything.md`).
- CLI: `basecamp checkins questions|question|answers|answer|reminders`.

### 2.8 Campfire chat and Pings

- `GET /chats.json` (active Campfires on the user's projects), `GET /chats/{id}.json`, `GET /chats/{id}/lines.json` (paginated), `GET /chats/{id}/lines/{line}.json`, `GET /chats/{id}/uploads.json` (`campfires.md`).
- Pings (direct messages) are Circles: `GET /circles.json`, `GET /circles/{id}.json`; lines are read through `links.lines` with the Campfire endpoints (`pings.md`). Agents see only the Pings they are in.
- Chat in activity: the timeline shows only `chat_transcript_rollup`; the event feed serves every line as `chat.line.created` (including Pings); webhooks do not cover chat (`webhooks.md`: "chat isn't amongst the options").
- CLI: `basecamp chat list|messages|line`. `basecamp pings` appears in the CLI README but not in the installed 0.11.0 command list.

### 2.9 Projects, people, tools, progress views

- Projects: `GET /projects.json` (`status` filter; paginated), `GET /projects/{id}.json` with `dock` (tools and `enabled` flag), `clients_enabled`, `admissions`, `bookmarked`, `starred`; `GET /my/recent_projects.json` (`projects.md`). Observed: CPC dock has message_board, todoset, vault, schedule, chat enabled; kanban_board, questionnaire, inbox disabled.
- People: `GET /people.json`, `GET /projects/{id}/people.json`, `GET /people/{id}.json`, `GET /my/profile.json`, `GET /circles/people.json` (pingable, not paginated) (`people.md`). Email addresses are redacted unless the caller is an admin or owner (observed in Clark's timeline output: `a•••••••••••@•••••.•••`).
- Hill charts: `GET /todosets/{id}/hill.json`, `GET /todosets/{id}/hills/versions.json` (progress updates with notes), `GET /todosets/{id}/hills/versions/{id}.json` (`hill_charts.md`). CLI: `basecamp hillcharts show`.
- Gauges (project progress needle, 0 to 100, green, yellow, red): `GET /reports/gauges.json` (all projects, sorted by risk), `GET /projects/{id}/gauge/needles.json`, `GET /gauge_needles/{id}.json`; `last_needle_color` and `last_needle_position` are on the project JSON (`gauges.md`). CLI: `basecamp gauges list|needles|needle`.
- Lineup markers: `GET /lineup/markers.json` (account-wide; `lineup_markers.md`). CLI: `basecamp lineup list`. The Lineup's project bars come from each project's `schedule_attributes` start and end dates (`projects.md`, Update a project).
- My assignments: `GET /my/assignments.json` (`priorities` = Up Next, `non_priorities`), `/my/assignments/completed.json`, `/my/assignments/due.json?scope=overdue|due_today|due_tomorrow|due_later_this_week|due_next_week|due_later`; not paginated (`my_assignments.md`). Always the token owner's own. Observed: Clark has 0 and 0. To see Ovi's Up Next the call must run with Ovi's profile; a to-do-only approximation is `/reports/todos/assigned/52614802.json`.
- Search: `GET /search.json?q=` with `type_names[]`, `bucket_ids[]`, `creator_ids[]`, `since`, `sort=best_match|recency`, `exclude_chat`; `GET /searches/metadata.json` for valid types (`search.md`). Observed types on this account: Kanban::Card, Chat::Transcript, Question, Client::Correspondence, Comment, Document, Schedule::Entry, Attachment, Vault, Inbox::Forward, Message, Circle, Todo. CLI: `basecamp search`.
- Email forwards: `GET /inboxes/{id}/inbox_forwards.json`, `GET /inbox_forwards/{id}.json`, cross-project `GET /forwards.json` (`forwards.md`, `everything.md`). CLI: `basecamp forwards list|show`.
- Timesheets: `GET /reports/timesheet.json`, `GET /projects/{id}/timesheet.json`, `GET /recordings/{id}/timesheet.json` (`timesheets.md`). Clark has `can_access_timesheet: false` (observed), so these are likely refused for him (unverified).
- Account: `GET /account.json` returned 403 "Access denied" for Clark (observed). The docs do not state the permission; unverified whether an admin token is required.

## 3. Writes

All writes run as the token owner (Clark with `--profile claude`). Where the CLI has a command it is named; otherwise `basecamp api post|put|delete` reaches the endpoint.

### 3.1 To-dos and lists

- Create a list: `POST /todosets/{id}/todolists.json` (`name`, `description`, top-level `visible_to_clients`) (`todolists.md`). CLI: `basecamp todolists create`.
- Create a to-do: `POST /todolists/{id}/todos.json` with `content`, optional `description` (HTML), `assignee_ids`, `completion_subscriber_ids`, `notify`, `due_on`, `starts_on`; or `POST /buckets/{project}/todosets/{id}/todos.json` for a loose to-do outside any list (project-scoped only) (`todos.md`). CLI: `basecamp todos create` (`--assignee`, `--due`, `--description`, `--notify-on-completion`, `--loose`, `--attach`).
- Update: `PUT /todos/{id}.json` replaces: "Pass all existing parameters ... Omitting a parameter will clear its value" (`todos.md`). The CLI `basecamp todos update` handles this with `--title`, `--due`, `--starts-on`, `--assignee`, `--notify`, `--no-due`, `--no-description`.
- Complete and reopen: `POST` / `DELETE /todos/{id}/completion.json`. CLI: `basecamp todos complete|uncomplete`. The wiki warns (2026-10-01) that `basecamp api post .../completion.json` without `--data` returned `ok: false` but exit code 0; read the to-do back after a completion.
- Reposition or move within a project: `PUT /todos/{id}/position.json` with `position` and optional `parent_id` (another list or the to-do set in the same project). Move to another project: `POST /recordings/{id}/moves.json` (new ID, background filing) (`recordings.md`). CLI: `basecamp todos position`.
- Subtasks: `POST /recordings/{id}/subtasks.json`, `PUT /subtasks/{id}.json` (partial update), `POST`/`DELETE /subtasks/{id}/completion.json` (`subtasks.md`). CLI: `basecamp cards step` for card steps; to-do subtasks need `basecamp api`.
- Assign and unassign: `assignee_ids` on the update (to-dos, cards, steps). CLI shortcut: `basecamp assign <id> --to <person|me>` and `basecamp unassign` (to-do by default, `--card`, `--step`). Assigning a client person emails them (wiki rule: ask Ovi first).
- Archive, trash, restore any recording: `PUT /recordings/{id}/status/archived|trashed|active.json` (`recordings.md`). CLI: `basecamp todos archive|trash|restore`, `basecamp recordings archive|trash|restore`.

### 3.2 Card tables

- Create: `POST /card_tables/lists/{column}/cards.json` (`title`, `content`, `due_on`, `notify`) (`card_table_cards.md`). CLI: `basecamp cards create` (`--column`, `--assignee`).
- Update: `PUT /card_tables/cards/{id}.json`, a partial update (`title`, `content`, `due_on`, `assignee_ids`). CLI: `basecamp cards update`.
- Move: `POST /card_tables/cards/{id}/moves.json` with `column_id` (any column in the project) and `position`. A card is completed by moving it into a done column; there is no completion endpoint for cards (`my_assignments.md`, "Act on assignments"). CLI: `basecamp cards move --to <column> [--position] [--on-hold]`, `basecamp cards done`. Cross-project moves go through a wormhole or the recordings move endpoint.
- Columns: create, update, move, color, on-hold section, watch (`card_table_columns.md`). CLI: `basecamp cards column`.

### 3.3 Messages and comments

- Create a message: `POST /message_boards/{id}/messages.json` with `subject`; `status: active` publishes at once, otherwise it is created as a **draft** (`messages.md`). Optional `content` (HTML), `category_id` (message type), `subscriptions` (people to notify; if absent, everyone on the project is notified and subscribed), top-level `visible_to_clients` (default false). Publish a draft with `PUT /messages/{id}.json` and `status: active`. CLI: `basecamp messages create` (`--draft`, `--subscribe`, `--no-subscribe`, `--visible-to-clients`, `--attach`), `basecamp messages publish|update|pin|unpin|archive|trash`. The CLI help for `messages create` has no `--category` flag in 0.11.0; set the type with `basecamp api put` or check a newer CLI (unverified).
- Comment: `POST /recordings/{id}/comments.json` with `content`; "All people who are subscribed to the recording will be notified" (`comments.md`). CLI: `basecamp comments create <id|url> <content>` with Markdown and `@Name` mentions resolved to `<bc-attachment>` tags, `--attach`.
- Mentions in any rich text: a `<bc-attachment sgid="...">` pointing at the person's `attachable_sgid` (`rich_text.md`). Files: `POST /attachments.json` first, then embed the `attachable_sgid` (`attachments.md`). CLI: `basecamp attach <file>` returns the tag.
- Pin a message: `POST`/`DELETE /recordings/{id}/pin.json`. Spotlight a recording on the project home: `POST`/`DELETE /recordings/{id}/spotlight.json`, needs edit permission on the project (`spotlights.md`). Boosts: `POST /recordings/{id}/boosts.json`, 16 characters (`boosts.md`). CLI: `basecamp boost create`.

### 3.4 Documents, uploads, Google Docs links

- Document: `POST /vaults/{id}/documents.json` with `title` and `content`; drafted unless `status: active`; top-level `visible_to_clients` applies only at the root vault, items in a folder inherit the folder's visibility (`documents.md`). Update replaces title and content (`PUT /documents/{id}.json`). CLI: `basecamp docs documents create` (`--draft`, `--visible-to-clients`, `--subscribe`, `--no-subscribe`), `docs update`.
- Upload: `POST /attachments.json` then `POST /vaults/{id}/uploads.json` with `attachable_sgid`, `description`, `base_name`, `visible_to_clients`, `notify=default|everyone|custom`, `subscriptions` (`uploads.md`). New version: `POST /uploads/{id}/versions.json`. CLI: `basecamp upload <file>` (`--visible-to-clients`, `--description`), `basecamp docs replace`.
- Google Docs link: `POST /buckets/{project}/vaults/{vault}/google_documents.json` with `url` (must be a Google Workspace URL; the wiki records that non-Google URLs are rejected), `document_type=doc|sheet|slide|other`, `title`, `description`, `status` (defaults to `drafted`), `subscriptions`, top-level `visible_to_clients` (`google_documents.md`). No dedicated CLI command in 0.11.0; use `basecamp api post`.
- Folder: `POST /vaults/{id}/vaults.json` with `title` (`vaults.md`). Move within a project: `POST /recordings/{id}/filing.json` with `parent_id`. CLI: `basecamp docs folders`.

### 3.5 Schedule entries

- `POST /schedules/{id}/entries.json` with `summary`, `starts_at`, `ends_at`; optional `description`, `participant_ids`, `all_day`, `url` (join link), `notify`, `recurrence_schedule`, `visible_to_clients`; published at once unless `status: drafted` (`schedule_entries.md`). Update replaces most fields; participants, `url` and `highlighted` are kept when omitted. CLI: `basecamp schedule create|update` (`--participants`, `--notify`, `--all-day`, `--visible-to-clients`).

### 3.6 Check-ins

- Create a question: `POST /questionnaires/{id}/questions.json` with `question[title]`, `question[schedule]` (`frequency`, `time_of_day`, `days`), top-level `respondents`, `visible_to_clients`; pause and resume (`questions.md`). Answer: `POST /questions/{id}/answers.json` with `content` and `group_on` (`question_answers.md`). CLI: `basecamp checkins question`, `basecamp checkins answer create|update`.

### 3.7 Campfire lines

- `POST /chats/{id}/lines.json` with `content`, `content_type=text/html` for rich text; update and delete own lines (`campfires.md`). Uploads: `POST /chats/{id}/uploads.json`. CLI: `basecamp chat post` (mentions promote to HTML), `chat update|delete|upload`.
- Chatbots (`chatbots.md`) are a separate, key-based way to post into a Campfire as an "Integration" person, write-only, admin-managed. Not needed if the chief posts as Clark; mentioned because it is the only non-OAuth posting path.

### 3.8 Client visibility

- Toggle: `PUT /recordings/{id}/client_visibility.json` with `visible_to_clients: true|false`. Returns 403 for recordings that inherit visibility: "individual to-dos inherit the visibility of the to-do list they belong to, and individual cards inherit the visibility of their card table" (`client_visibility.md`). Items in a folder follow the folder (`documents.md`, `uploads.md`; also the wiki).
- Set at creation with top-level `visible_to_clients` on lists, messages, documents, uploads, Google docs, schedule entries, questions, tools. Default is `false` for team callers; a client caller always creates client-visible records.
- Project level: `POST`/`DELETE /projects/{id}/client_enablement.json` turns client access on or off (enabling makes the timeline and most tools visible; card table, Campfire and Doors stay private); `PUT /projects/{id}/people/client_users.json` grants, revokes or invites clients (`people.md`). CLI: `basecamp recordings visibility <id> --visible|--hidden`, `basecamp people clients enable|disable|add|remove|invite|list`. Clark has `can_manage_people: false` (observed), so client and people changes likely fail for him (unverified); the wiki says adding a person emails them, so these are Ovi's calls anyway.

### 3.9 Subscriptions (who gets notified)

- `GET /recordings/{id}/subscription.json`; `POST` subscribes the caller; `DELETE` unsubscribes the caller; `PUT` with `subscriptions` and `unsubscriptions` arrays changes other people (`subscriptions.md`). Only recordings with `subscription_url` support it. A Ping's Campfire refuses `PUT` (403). CLI: `basecamp subscriptions show|subscribe|unsubscribe|add|remove`.
- Watch a card table column: `POST`/`DELETE /card_tables/lists/{id}/subscription.json` (`card_table_columns.md`). Check-in notification settings: `PUT /questions/{id}/notification_settings.json` (`responding`, `subscribed`) (`questions.md`).

### 3.10 Progress views and account-wide items

- Hill chart: track or untrack lists with `PUT /todosets/{id}/hills/settings.json` (`tracked`, `untracked`); move dots and save a note with `POST /todosets/{id}/hills/versions.json` (`dots: [{id, position 0..100}]`, `description`, `subscriptions`) (`hill_charts.md`). CLI 0.11.0 has `hillcharts show|track|untrack` only; the progress update needs `basecamp api post`. Clark has `can_access_hill_charts: true` (observed).
- Gauge: `POST /projects/{id}/gauge/needles.json` with `gauge_needle[position]`, `color`, `description`, `notify`; only the description can be edited later; `PUT /projects/{id}/gauge.json` toggles, "Only project admins can toggle gauges" (`gauges.md`). CLI: `basecamp gauges create|update|delete|enable|disable`.
- Lineup markers: `POST /lineup/markers.json` with `name` and `date`; update and delete (`lineup_markers.md`). CLI: `basecamp lineup create|update|delete`.
- Project dates for the Lineup: `PUT /projects/{id}.json` with `schedule_attributes[start_date]` and `[end_date]` (both required together) (`projects.md`). CLI: `basecamp projects update`.
- Up Next: `POST /my/priorities.json`, `DELETE /my/priorities/{id}.json`, `POST /my/priority_moves.json` act on the token owner's own list (`my_assignments.md`). To change Ovi's Up Next the call must run as Ovi; the wiki records a standing exception for exactly this (Ovi, 2026-10-08). CLI: `basecamp assignments prioritize|deprioritize|reorder`.
- Timesheet entries: `POST /recordings/{id}/timesheet/entries.json` (`date`, `hours`, `description`, `person_id`), only for non-client project members (`timesheets.md`). CLI: `basecamp timesheet` (read-only in the help; writes need `basecamp api`).
- Projects: `POST /projects.json`, `PUT /projects/{id}.json`, archive, trash; templates and project constructions (`projects.md`, `templates.md`). Clark has `can_manage_projects: false` (observed), so project creation is Ovi's.

## 4. Webhooks

Source: `webhooks.md`.

- Scope: **per project**. `POST /buckets/{project}/webhooks.json` with `payload_url` (HTTPS) and optional `types`. One webhook per project is needed to cover an account; there is no account-wide webhook. The README notes webhooks index and create still require the project-scoped form.
- Types: Comment, Client::Approval::Response, Client::Forward, Client::Reply, CloudFile, Document, GoogleDocument, Inbox::Forward, Kanban::Card, Kanban::Step, Message, Question, Question::Answer, Schedule::Entry, Todo, Todolist, Upload, Vault. Default: all. **Chat is not included.** The CLI help for `basecamp webhooks create --types` lists only eleven of these (no GoogleDocument, CloudFile, Inbox::Forward, Kanban::Step, Client::*); the API accepts the full list.
- Events per type: `_created`, `_active`, `_title_updated`, `_content_updated`, `_copied`, `_inserted`, `_archived`, `_unarchived`, `_trashed`, `_untrashed`, `_deleted`, `_subscribers_changed`, `_publicized`; plus `comment_created` on any recording, `todo_completed`, `todo_uncompleted`, `question_paused`, `question_resumed`, and `todo_assignment_changed`, `kanban_card_assignment_changed`, `kanban_step_assignment_changed` with `details` listing people added and removed. Since 2024-07-01 status changes propagated to children (archiving a list) notify only the parent.
- Payload: a generic recording (with `content`) plus `kind`, `creator`, optional `performed_by`, `details`; "won't include as many details ... for a todo, this won't include fields such as `description`, `completed` or `assignees`". Refetch the recording.
- Delivery: up to 10 attempts with growing delay, then the webhook is deactivated; only 2xx counts; no redirects followed. `GET /webhooks/{id}.json` shows the last 25 deliveries with request and response. There is no signature or shared secret on the payload (the chatbots doc says so for chatbot URLs; the webhooks doc does not mention any signing; unverified whether a secret can be set).
- Permissions: clients get 403 on all webhook endpoints; only the creator and account admins can get, update or destroy a webhook; any project member who can use webhooks can list and create. Agents cannot read or change webhooks "for now" (README). `507` when the account's webhook limit is reached (the limit itself is not stated).
- Observed: `GET /buckets/48637124/webhooks.json` as Clark works and returns an empty list; no webhooks exist on CPC today.
- Webhooks vs event feed: webhooks push per project and cover documents, uploads, schedule entries and Google docs, but not chat, boosts or edits of to-do dates as separate kinds. The feed is account-wide, covers chat and edits, excludes documents, uploads and schedule entries, and needs a client that polls or holds a WebSocket. Both need the recording refetched.

## 5. Rate limits, pagination, caching, errors

Source: README unless noted.

- Rate limit: 429 with `Retry-After` (seconds). "Multiple rate limits are in effect, e.g. for GET vs POST requests and per-second/hour/day limits, and they're adjusted dynamically." "The first rate limit you'll commonly encounter is currently 50 requests per 10 second period per IP address."
- Pagination: geared, 15 results on page 1, 30 on page 2, 50 on page 3, 100 from page 4; follow the `Link: <...>; rel="next"` header, never build page URLs; `X-Total-Count` gives the total. Exceptions: My assignments, Get Pings, pingable people and the timesheet report are not paginated. The event feed uses `position` and `next` in the body (and echoes them in `X-Feed-Position` and `Link`). Search uses `page` and `per_page` (default 50).
- The CLI pages for you: `--all` fetches everything, `-n` caps the count (default 100 for most lists), `--page` fetches one page. Project folder listings are single unpaginated responses (`docs list --help`).
- Caching: `ETag` and `Last-Modified` with `If-None-Match` and `If-Modified-Since` give `304 Not Modified`; the docs say "You must use HTTP freshness headers".
- Errors: 5xx retry with exponential backoff; 404 for deleted items, missing permission or inactive account (do not retry); 415 without `Content-Type: application/json`; 400 without a `User-Agent` header. Agents get 403 with `reason: agent_not_permitted` for agent-specific refusals.
- CLI envelope: `{ok, data, summary, breadcrumbs}`; on error `{ok: false, code, retryable, hint}`. `retryable` is true for network, timeout, rate limit, circuit open and most 5xx (CLI README). The wiki notes one case where a failed write returned `ok: false` with exit code 0.
- Tokens: OAuth access tokens live two weeks and refresh by rotation; a copied `credentials.json` used from two places signs the login out (CLI README, "Containers, CI and scheduled jobs"). Personal access tokens or an Agent's client credentials are the documented shapes for unattended machines.

## 6. What the UI shows that the API cannot reach, or reaches differently

- **Latest activity** (project home and account "Activity" pages): reachable as the timeline endpoints (section 2.1). Caveats: account-wide `/reports/progress.json` returned nothing for Ovi's token (observed, reason unverified); edits never appear in any timeline; chat appears only as rollups.
- **My Assignments / Up Next**: reachable (`/my/assignments.json`) but only for the token's own person. Ovi's view needs Ovi's token. Cards and steps are included there; the cross-user `/reports/todos/assigned/{id}.json` covers to-dos only.
- **Hill charts**: fully reachable, read and write (`hill_charts.md`). The CLI covers only show, track and untrack.
- **Lineup**: markers reachable; project bars come from project `schedule_attributes`. There is no Lineup endpoint that returns the composed view; compose it from `/projects.json` dates plus `/lineup/markers.json`.
- **Calendar** (`/calendar` web view): "HTML-only"; use `/reports/schedules/upcoming.json` instead (`reports.md`).
- **Everything** pages and the combined **/tasks** report: served by the `everything.md` endpoints; the `/<resource>/recent.json` Turbo-frame feeds are internal and not to be depended on.
- **Hey! notifications, bubble-ups, bookmarks, drafts, personal note, out of office**: reachable for the token's own person only; an Agent has none of them (README).
- **Doors** (external links to other tools): a recording type `Door` exists in `recordings.md`; `external_links.md` documents them; not examined here.
- **Adminland**: people management, invitations, account name and logo need admin or owner tokens; `GET /account.json` returned 403 for Clark (observed). Agents never do account administration (README).
- **Client approvals, correspondences and replies** (legacy Clientside): read-only over the API (`drafts.md`).
- **Message read state of other people, "seen by"**: no endpoint found in the sections list (unverified that none exists elsewhere).
- **Timeline settings and notification settings** of a user: named in the README as things only a user holds; no endpoint to read them was found.
- **Project "Needle" / gauge**: reachable (section 3.10).

## 7. CLI coverage summary (installed 0.11.0)

| Area | CLI command | Gap versus the API |
| --- | --- | --- |
| Timeline | `timeline`, `timeline --in`, `timeline me` | none for reads |
| Event feed | none; `api get /events.json` | no polling or WebSocket client in 0.11.0 |
| Events per item | `events <id>` | none |
| To-dos, lists | `todos`, `todolists`, `todosets`, `assign`, `unassign`, `reports` | subtasks of to-dos only via `api` |
| Cards | `cards` (list, create, update, move, done, column, step, wormholes) | none found |
| Messages, comments | `messages`, `comments`, `messagetypes`, `drafts` | `messages create` has no category flag in this version |
| Docs & Files | `docs`/`files`/`vaults`, `upload`, `attach`, `attachments` | Google Docs links only via `api` |
| Schedule | `schedule`, `reports schedule` | none found |
| Check-ins | `checkins` | none found |
| Chat | `chat` | `pings` missing in 0.11.0 (present in README) |
| Client visibility | `recordings visibility`, `--visible-to-clients` on create | none |
| Subscriptions | `subscriptions` | none |
| Webhooks | `webhooks` | help lists 11 of 18 types; API accepts all |
| Hill charts | `hillcharts show, track, untrack` | progress update (`hills/versions`) only via `api` |
| Gauges, lineup | `gauges`, `lineup` | none found |
| My assignments | `assignments` | token owner only (API limit, not CLI) |
| Search | `search`, `search metadata` | none |
| Raw access | `api get, post, put, delete` | covers everything above |

The installed 0.11.0 is thirteen minor versions behind v0.24.2 (released 2026-11-07). The README's agent features (`basecamp connect`, `auth login --with-client-credentials`, `pings`) are not in the installed binary.

## 8. Gaps and unverified items

- Why `/reports/progress.json` is empty for Ovi's token and not for Clark's. Unverified.
- Whether webhook payloads can carry a signing secret. The docs do not mention one. Unverified.
- The account's webhook limit (507 on reaching it). Not stated in the docs.
- Whether Clark can read timesheets (`can_access_timesheet: false`) and `/account.json` (403 observed). Unverified beyond the observed refusals.
- Whether a newer CLI adds `--category` for messages, `pings`, or a feed watcher usable by a User token. Unverified; only the README for the newest version was read.
- Timeline `kind` values: the docs list "common values", not a full catalog.
- The event feed epoch for this account: the earliest served event is dated 2026-09-16 (observed); the docs say history before the feed shipped is never backfilled.
- The Agent principal (client-credentials token, inbox, `performed_by`, `basecamp connect`) is documented and live in the API, but Clark is a User. Switching the chief to an Agent is a decision outside this ticket.

## Source list

- README: https://github.com/basecamp/bc3-api/blob/master/README.md
- Sections read in full (prose): timeline, events, event_feed, recordings, everything, my_notifications, search, reports, todos, todolists, todosets, card_table_cards, card_tables, card_table_columns, card_table_steps, messages, comments, documents, schedule_entries, questions, question_answers, campfires, client_visibility, subscriptions, people, projects, vaults, uploads, google_documents, webhooks, hill_charts, lineup_markers, my_assignments, authentication, chatbots, boosts, pings, drafts, spotlights, subtasks, message_types, tools, account, rich_text, attachments, forwards, gauges, message_boards, schedules, questionnaires, timesheets, templates, all under https://github.com/basecamp/bc3-api/tree/master/sections
- CLI: `basecamp --version`, `basecamp commands --json`, `basecamp <cmd> --help` for every command, run 2026-11-07; CLI README https://github.com/basecamp/basecamp-cli/blob/main/README.md; releases https://github.com/basecamp/basecamp-cli/releases
- Live, read-only calls on account 6230954, 2026-11-07, listed inline as "observed"
- Ovi's practice: `/work/dev/ovs/ops/wiki/topics/basecamp.md`
