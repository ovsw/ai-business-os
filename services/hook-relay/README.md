# Hook relay

Takes events from Ovi's channels, keeps the ones that matter, and forwards each to Lois's routine for that source in Grok Bot. Spec: [#19](https://github.com/ovsw/ai-business-os/issues/19), section "Hook relay: decisions every relay ticket follows". This folder has the skeleton (#29): the generic test endpoint, forwarding, the log and the health endpoint; the Basecamp source (#30); the Gmail and Telegram sources (#31); the signed sources GitHub, Vercel and Stripe (#32); and the Calendar source (#33). Each source is one module.

Listens on `127.0.0.1:8767`. Later it is reached from the internet under a path of the Tailscale Funnel on forge, which strips the path prefix, so the app serves from `/`.

## What it does

- **`POST /generic/<segment>`** takes a JSON event that already has the nine fields of the outbound contract and forwards it to the routine `TEST`. A wrong segment answers 404; a body that is not JSON, lacks a field, or has an `occurred_at` that is not an ISO 8601 UTC time answers 400; both are logged as dropped with the reason, and nothing is forwarded. Extra fields are dropped before the forward.
- **`POST /basecamp/<project_id>/<segment>`** (`src/hook_relay/sources/basecamp.py`) takes Basecamp webhook deliveries, one webhook per client project, and forwards them to the routine `BASECAMP`. Basecamp signs nothing, so the path is the protection: the segment of a project is the first 32 hex characters of HMAC-SHA256 over the project id with the key `HOOK_RELAY_BASECAMP_SECRET`. A wrong segment answers 404. With the right segment the answer is always 200, dropped or queued, and the forward happens later from the queue, because Basecamp retries anything but 2xx up to 10 times and then deactivates the webhook. Dropped, each logged with its reason: a project not in `projects` (`project not listed`), a delivery whose `recording.bucket.id` is not the path's project (`other project`), a body that is not a delivery (`invalid body`), a delivery whose top-level `creator.id` is `lois_person_id` (`loop guard`: her own writes; Clark is Claude Code's account since 2026-11-13, so Clark's deliveries pass like anyone else's), and a kind that ends in one of `dropped_endings`. The rest becomes the event `source` "basecamp", `kind` Basecamp's own, `occurred_at` its `created_at` in UTC, `project_hint` the project id, `title` the recording's title, `summary` "<creator name>: <kind> on <recording type>", `url` the recording's `app_url`, `actor` the creator's name, `event_id` "basecamp-<delivery id>". Basecamp's retries carry the same delivery id, so forwarding drops them as duplicates.
- **`./basecamp-urls.sh`** prints the webhook URLs, one line per project in `projects`: id, name and public payload URL, tab-separated (from `public_base_url`). Use it when creating the webhooks in Basecamp; the URLs are secrets. It reads only `HOOK_RELAY_BASECAMP_SECRET`.
- **`./basecamp-add-project.sh <project id or link>`** hands a Basecamp project to the relay in one go: reads its name with the `basecamp` command (your own sign-in), adds it to `[basecamp] projects` in the settings file, restarts the relay if it is not running or started before the settings last changed (first waiting until its health reports an empty queue, since a restart drops waiting events; a health check that does not answer is never taken for an empty queue), checks that the running relay reports Basecamp as configured, creates the project's webhook in Basecamp with all event types (or brings an existing one with the right URL to active with every type), and copies the handover message for Lois to the clipboard. Each step already done is skipped, so it is safe to run again. The webhook URL is never printed. It reads only `HOOK_RELAY_BASECAMP_SECRET` and `HOOK_RELAY_HEALTH_TOKEN`. On forge it is also the command `basecamp-add-project` (a link in `~/.local/bin`).
- **Signed sources** (`src/hook_relay/sources/github.py`, `vercel.py`, `stripe.py`): each route checks the source's signature over the raw body first. A missing or wrong signature, or a source whose secret is not set, answers 401, is logged as dropped, and nothing is forwarded. A verified delivery answers 200 at once, `{"status": "queued"}` or `{"status": "dropped", "reason": …}`; a filtered event is logged as dropped with the reason.
  - **`POST /github`**, routine `GITHUB`. Signature: `X-Hub-Signature-256`, HMAC-SHA256 with `HOOK_RELAY_GITHUB_SECRET`. Forwards only a pull request closed and merged into its repository's default branch (`pull_request.base.ref` = `repository.default_branch`), on a repository in `[github] repositories`, as kind `pull_request_merged`: `project_hint` the repository's full name, `title` the pull request's title, `summary` "#<number> merged into <branch>", `url` its `html_url`, `actor` the sender's login, `occurred_at` its `merged_at`, `event_id` `github-<owner/repo>#<number>-merged` (lower case). The id comes from the signed body, not from the unsigned `X-GitHub-Delivery` header, so a second webhook on the same repository, GitHub's "Redeliver" and a replayed body under a new delivery id all forward once (changed from the issue's `github-<X-GitHub-Delivery>` on 2026-11-11, after review). Drops everything else: merges into other branches (a sub-issue run's integration branch), closed unmerged pull requests, issues, pushes, checks, comments, pings, other repositories.
  - **`POST /vercel`**, routine `VERCEL`. Signature: `x-vercel-signature`, HMAC-SHA1 of the body with `HOOK_RELAY_VERCEL_SECRET` or `HOOK_RELAY_VERCEL_SECRET_2` (one per Vercel team; either may match, an unset one is skipped, with neither set the source is not configured). Forwards only `deployment.succeeded` and `deployment.error` with `payload.target` "production" of a project id in `[vercel] projects`, as `deployment_succeeded` and `deployment_error`: `project_hint` the deployment's name, `title` "Production deployment succeeded" or "failed", `summary` the deployment's URL, `url` the dashboard link `payload.links.deployment`, `event_id` `vercel-<payload.deployment.id>-<event type>`.
  - **`POST /stripe`**, routine `STRIPE`. Signature: `Stripe-Signature` (`t=…,v1=…`), HMAC-SHA256 of `<t>.<body>` with `HOOK_RELAY_STRIPE_SECRET`; a timestamp older than 300 seconds (Stripe's tolerance) is refused. Forwards only `invoice.paid`, `invoice.sent` and `invoice.payment_failed`, kind unchanged: `project_hint` the customer's name or id, `title` the invoice number, `summary` the amount (paid for `invoice.paid`, due otherwise) and currency, `url` the `hosted_invoice_url`, `event_id` `stripe-<event id>`.
- **Forwarding** (`src/hook_relay/forward.py`), the one path every source uses: drops an `event_id` seen in the last 24 hours (also across restarts), sends `POST <routine URL>` with `Authorization: Bearer <routine key>` and exactly the nine fields `source`, `kind`, `occurred_at`, `project_hint`, `title`, `summary`, `url`, `actor`, `event_id`. On a failure it retries with growing delay for one hour, counted from the first send (time waiting in the queue does not count), then puts the event on the lost list. An unexpected error while sending also puts the event on the lost list. A lost event is not marked as seen, so a later copy of it gets a fresh try.
- **One at a time:** every forward, and every retry, leaves through one queue in the order received, with `forward_gap_seconds` between two forwards. Each forward starts a Lois run that edits a gauge note, and two runs at once can erase each other's line (Ovi, 2026-11-10). Events waiting in the queue or for a retry are lost on a restart; the Daily catch-up covers that gap. Seen event ids, the lost list and the last times survive a restart.
- **Bursts:** a bulk change must not become one Lois run per event (a backfill of 84 to-dos on 2026-11-11 trickled to her for hours and read like changes happening now). When the next event to leave belongs to a source that merges, and at least `burst_min` mergeable events of the same project wait (that one included), they leave as one event made by the source. Basecamp merges to-do, to-do list, card and moved-in events into one event of kind `many_changes` (title: the count; summary: who, from when to when, each kind with its count; url: the project; occurred_at: the last change). New comments, messages, files and schedule entries are never merged (a comment moved in came along with a moved to-do or list and is merged), nor is an event being retried. If a source's merge fails, the events leave one by one. The first event of a burst still leaves alone, at once; the rest merge while the gap runs.
- **Log** (stderr, so journald): one line per step, `received`, `dropped … reason=…`, `retry …`, `lost …`, or `forwarded … runUuid=…`. Never a payload, a title, a summary, a key or a request path (uvicorn's access log is off because paths carry secret segments).
- **`GET /health`** with `Authorization: Bearer <HOOK_RELAY_HEALTH_TOKEN>` returns JSON: per source its routine, whether it is configured, `last_received` and `last_forwarded`; `waiting`, the events not yet forwarded or lost; and `lost`, the lost list. Without the right token it answers 401. Lois's Daily catch-up reads it.
- **Gmail** (`sources/gmail.py`, routine `GMAIL`): see [Gmail](#gmail).
- **Telegram** (`sources/telegram.py`, routine `TELEGRAM`): see [Telegram](#telegram).
- **Tuff** (`sources/tuff.py`): see [Tuff](#tuff). The one source that does not use the forwarder.
- **Not configured:** a source whose routine URL or key, or its own secret, is missing still starts; its events are dropped with the reason `not configured` and health shows `configured: false`.

## Secrets

In `~/.config/ovs/secrets.env`; `run.sh` passes only these to the process.

| Name | What |
| --- | --- |
| `HOOK_RELAY_HEALTH_TOKEN` | Bearer token for `GET /health`. Empty means health always answers 401. |
| `HOOK_RELAY_GENERIC_SEGMENT` | The unguessable path segment of `POST /generic/<segment>`. Empty means every request answers 404. |
| `HOOK_RELAY_TEST_ROUTINE_URL` | Webhook URL of Lois's routine `TEST`. |
| `HOOK_RELAY_TEST_ROUTINE_KEY` | Its bearer key. |
| `HOOK_RELAY_BASECAMP_SECRET` | Key from which each Basecamp project's path segment is derived. Empty means every Basecamp request answers 404. Changing it changes every Basecamp webhook URL. |
| `HOOK_RELAY_BASECAMP_ROUTINE_URL` | Webhook URL of Lois's routine `BASECAMP`. |
| `HOOK_RELAY_BASECAMP_ROUTINE_KEY` | Its bearer key. |
| `HOOK_RELAY_GMAIL_SEGMENT` | The unguessable path segment of `POST /gmail/<segment>` (the Pub/Sub push endpoint). Empty means every request answers 404. |
| `HOOK_RELAY_GMAIL_TOPIC` | Full name of the Pub/Sub topic of the Gmail watch (`projects/…/topics/…`). Empty means no watch is renewed and health says "watch not configured". |
| `HOOK_RELAY_GMAIL_ROUTINE_URL` | Webhook URL of Lois's routine `GMAIL`. |
| `HOOK_RELAY_GMAIL_ROUTINE_KEY` | Its bearer key. |
| `HOOK_RELAY_TELEGRAM_ROUTINE_URL` | Webhook URL of Lois's routine `TELEGRAM`. |
| `HOOK_RELAY_TELEGRAM_ROUTINE_KEY` | Its bearer key. |
| `HOOK_RELAY_CALENDAR_SEGMENT` | The unguessable path segment of `POST /calendar/<segment>`, the address of the notification channel. |
| `HOOK_RELAY_CALENDAR_CHANNEL_TOKEN` | The channel's token: Google sends it in `X-Goog-Channel-Token` with every notification. |
| `HOOK_RELAY_CALENDAR_ROUTINE_URL`, `HOOK_RELAY_CALENDAR_ROUTINE_KEY` | Lois's routine `CALENDAR`. |
| `TELEGRAM_GATEWAY_TOKEN` | Bearer key of the read-only Telegram gateway (the gateway's own key, so no `HOOK_RELAY_` prefix). Empty means the poller does nothing. |
| `HOOK_RELAY_GITHUB_SECRET` | Secret of the GitHub webhook(s); signs `POST /github`. |
| `HOOK_RELAY_GITHUB_ROUTINE_URL`, `HOOK_RELAY_GITHUB_ROUTINE_KEY` | Lois's routine `GITHUB`. |
| `HOOK_RELAY_VERCEL_SECRET` | Secret of the first Vercel team's webhook; signs `POST /vercel`. |
| `HOOK_RELAY_VERCEL_SECRET_2` | Secret of the second team's webhook (DelGrossos), collected by `scripts/lois-vercel-second-team-wizard.sh`. |
| `HOOK_RELAY_VERCEL_ROUTINE_URL`, `HOOK_RELAY_VERCEL_ROUTINE_KEY` | Lois's routine `VERCEL`. |
| `HOOK_RELAY_STRIPE_SECRET` | Signing secret (`whsec_…`) of the Stripe webhook endpoint; signs `POST /stripe`. |
| `HOOK_RELAY_STRIPE_ROUTINE_URL`, `HOOK_RELAY_STRIPE_ROUTINE_KEY` | Lois's routine `STRIPE`. |
| `HOOK_RELAY_TUFF_SECRET` | The key Tuff sends on `POST /tuff/<agent>`: each agent's "Authorization header" in Tuff is `Bearer ` and this value. |
| `HOOK_RELAY_TUFF_ROUTINE_URL`, `HOOK_RELAY_TUFF_ROUTINE_KEY` | Not a Lois routine: the address of Botons' API (since #83 Botons runs on the Magoris server: `https://magoris.skate-themis.ts.net:4443`, over the tailnet; see `services/botons-server/README.md`) and the token of a device paired with Botons. The token can do everything the owner can, so it lives only here. |
| `HOOK_RELAY_TUFF_TOKEN_<NAME>` | Optional, one per agent: that agent's own Tuff token, with the agent's name in capitals and dashes as underscores (`HOOK_RELAY_TUFF_TOKEN_STB_R_PM`). With it, the relay turns the `@<id>` the agent writes in task comments into a mention by name. `run.sh` passes every line with this prefix. |

Each later source adds `HOOK_RELAY_<SOURCE>_ROUTINE_URL` and `HOOK_RELAY_<SOURCE>_ROUTINE_KEY`, plus its own verification secret, to this table and to `run.sh`.

## Settings

In `~/.config/ovs/hook-relay.toml` (outside git: later sources name clients there). All optional; see `config.example.toml`. A timing that is not a finite number above 0 (the gap may be 0) stops the relay from starting.

| Setting (`[relay]`) | Default | What |
| --- | --- | --- |
| `public_base_url` | empty | Public address under the Funnel path, for parts that print or register a URL. |
| `state_dir` | `~/.local/state/hook-relay` | Holds `relay.sqlite`: seen ids, lost list, last times. Folder `0700`, file `0600`. |
| `forward_gap_seconds` | 120 | Wait after a forward before the next one. |
| `retry_first_delay_seconds` | 60 | First retry delay; doubles each time. |
| `retry_max_delay_seconds` | 900 | Longest retry delay. |
| `retry_window_seconds` | 3600 | After this long, a failing event goes on the lost list. |
| `dedupe_window_seconds` | 86400 | How long an `event_id` counts as seen. |
| `burst_min` | 3 | A source that merges bursts sends one event for this many (or more) waiting events of one project. A whole number, 2 or more. |

| Setting (`[basecamp]`) | Default | What |
| --- | --- | --- |
| `projects` | none | The client projects that may send, each `{ id, name }` (`[[basecamp.projects]]`). Any other project is dropped. |
| `lois_person_id` | none | Basecamp person id of Lois; her deliveries are dropped (loop guard). |
| `dropped_endings` | `["_subscribers_changed", "_copied"]` | Kinds that end in one of these are dropped. |

The Basecamp source counts as configured with `HOOK_RELAY_BASECAMP_SECRET`, at least one project and `lois_person_id`; without Lois's id every delivery is dropped as `not configured`, so the loop guard can never be missing.

| Setting | Default | What |
| --- | --- | --- |
| `[github] repositories` | empty | Client site repositories, `owner/name` (any case). Only their merges into the default branch are forwarded. |
| `[vercel] projects` | empty | Vercel project ids of launched sites, from both teams. Only their production deployments are forwarded. |

Ovi fills both lists when the sources go live. A list that is not a list of strings stops the relay from starting.

| Setting (`[gmail]`) | Default | What |
| --- | --- | --- |
| `gws_path` | `gws` | The gws binary. Give an absolute path: `run.sh` passes only `PATH=/usr/bin:/bin`. The native binary under `@googleworkspace/cli/bin/gws` needs no node. |
| `watch_renew_seconds` | 86400 | How often `users.watch` is renewed while the topic is set: above 0 and at most 6 days (a watch ends after 7). |

| Setting (`[telegram]`) | Default | What |
| --- | --- | --- |
| `folders` | none | Telegram folder ids to poll. Empty means the poller does nothing. Each must be one the gateway allows (2, 3, 6, 7, 8, 9 on 2026-11-10). |
| `gateway_url` | `http://127.0.0.1:8766/mcp` | The read-only Telegram gateway. |
| `poll_seconds` | 60 | How often the chats are polled (above 0). |

A Gmail or Telegram setting that cannot work (an interval that is not a number above 0, or past 6 days for the watch; folders that are not whole numbers) stops the relay from starting.

| Setting (`[calendar]`) | Default | What |
| --- | --- | --- |
| `enabled` | `false` | Switches the source on. While off nothing calls Google (no sync, no timer, no channel) and notifications answer 404. |
| `gws_path` | `gws` | The gws binary, as for `[gmail]`. Its sign-in needs the Calendar scope. |
| `clients` | none | Client people (full addresses) and client domains. |
| `projects` | none | Project names, matched inside meeting titles (any case). |
| `delay_minutes` | 5 | Minutes after a meeting's end before `meeting_ended` leaves (0 or more). |
| `tick_seconds` | 30 | How often the timer looks for ended meetings. |
| `renew_seconds` | 86400 | How often the notification channel is renewed (at most 6 days; a channel is asked to live 7). |

A Calendar setting of the wrong kind stops the relay from starting (`create_app` checks every source's settings first).

Environment, set by `run.sh`: `HOOK_RELAY_CONFIG` (path of the settings file), `HOOK_RELAY_PORT` (8767), and `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS` so gws reaches the keyring that holds its key.

## Gmail

Both kinds tell Lois something: `message_received` (a client wrote) and `ovi_replied` (Ovi answered, so Lois can record his real reply in the Calibration table).

- **`POST /gmail/<segment>`** takes the push of the Pub/Sub subscription of Ovi's Gmail watch: a JSON envelope whose `message.data` is Base64URL JSON with `emailAddress` and `historyId`. A wrong segment answers 404, a body over 64 KB 413 (nothing more is read), a body that is not such a push 400; a valid push answers 200 at once and is read afterwards, one push at a time. A sync that fails on a passing error is tried again after 1, 5 and 15 minutes without a new push, since Pub/Sub will not resend a push it got a 200 for.
- **Reading:** the history since the stored `historyId` (only added messages), then each new message with metadata only: labels, thread id, From, Subject, Date. Every Google call goes through `call_gws()`, which runs gws with `--params` and `--json`. A push at or below the cursor reads nothing. With no cursor yet, the push sets it and forwards nothing (old mail never floods Lois); the watch renewal also sets it. If Google says the cursor is too old (404), it restarts from the push and health shows `history_gap` for the Daily catch-up. A message deleted since (404) is skipped; any other read failure keeps the cursor, so the next push reads those messages again.
- **Filter:** labels `INBOX` and `CATEGORY_PERSONAL` without `SENT` is `message_received`, and its thread is remembered with the sender's domain. `SENT` in a remembered thread is `ovi_replied`. Everything else is dropped, with its labels as the reason in the log (Promotions, Updates, Social and Forums never reach Lois; nor does a sent message in a thread no client started).
- **Event:** `source` gmail, `title` the subject, `summary` "From <sender name>", `url` the Gmail link to the thread, `actor` the sender, `project_hint` the sender's domain (for `ovi_replied`, the client's domain remembered with the thread, since the sender is Ovi), `occurred_at` Gmail's received time, `event_id` `gmail-<message id>`.
- **Stored:** the cursor, the account's address (for the link), remembered thread ids with a domain, the watch expiry. Never a body or a snippet.
- **Watch renewal:** at start and every `watch_renew_seconds`, while `HOOK_RELAY_GMAIL_TOPIC` is set, `users.watch` for that topic on the labels `INBOX` and `SENT`, and the expiry is stored; a failed renewal is tried again every minute rather than a full `watch_renew_seconds` later. Health shows `watch` ("active", "expired" once the stored expiry has passed, "renewal failed", or "watch not configured" with the topic empty, when nothing is called) and `watch_expires`.

## Telegram

- **Poller:** every `poll_seconds`, for each folder in `folders`, the chats from the gateway's `get_folder`, then for each chat `get_messages_after` the last message id seen. The first time a chat is seen its newest id is stored and nothing is forwarded, so history never floods Lois. A folder not in the settings is never read. The gateway is the relay's only Telegram access (never the server on 8765); every call goes through `call_gateway()`.
- **Events:** a message from someone else is `message_received`, a message Ovi sent is `ovi_replied`; service lines (joins, pins) are skipped. `source` telegram, `title` and `project_hint` the chat's name, `summary` "From <sender name>", `url` from `get_message_link` (empty for private chats and basic groups, which have no links), `actor` the sender, `event_id` `telegram-<chat id>-<message id>`. No message text.
- **Stored:** the last message id per chat and the time of the last poll. Health shows `last_poll`.

## Calendar

Google's push only says the calendar changed, never that time passed, so the relay keeps its own list of upcoming client meetings and fires one `meeting_ended` a few minutes after each ends.

- **`POST /calendar/<segment>`** takes a channel notification (headers, no body). A wrong segment answers 404; a missing or wrong `X-Goog-Channel-Token` answers 401; neither changes anything. A good one answers 200 at once and syncs.
- **Sync** (at start and on each notification): the primary calendar's events from now to 14 days ahead. A client meeting has an attendee whose address or domain is in `clients`, or a title containing one of `projects`; all-day and cancelled events never are. Each is stored with only its id, title, end time and link. A stored meeting still ahead that the list no longer has is read again (`events.get`): kept with its new end if it moved (also earlier, even if that end has passed, so a meeting moved earlier while the relay was down still fires), removed if cancelled or no longer a client's. One that has ended waits for the timer. A failed sync is retried every minute until it works, without waiting for another notification.
- **Timer:** every `tick_seconds`, a meeting whose end plus `delay_minutes` has passed is read again (`events.get`), so a move or cancel no notification told is seen: moved means it waits for its new end, cancelled means it never fires. Otherwise it forwards once and is removed. After a restart, meetings that ended up to 24 hours back fire once; older ones are dropped. A passing read failure is retried at the next tick.
- **Event:** `source` calendar, `kind` meeting_ended, `occurred_at` the end time, `title` the event's title, `summary` "Ended HH:MM UTC, <n> attendees", `url` the event's link, `actor` the organiser's name, `project_hint` the matched project name, else the client domain, `event_id` `calendar-<event id>-<end time>`.
- **Channel renewal:** at start and every `renew_seconds`, a new channel (`events.watch` to `public_base_url` + `/calendar/<segment>`, with the token), then the old one is stopped. A failed renewal is retried every minute instead of waiting a full `renew_seconds`. Without `public_base_url` nothing is renewed and health says why. Health shows `watch` ("active", "expired", "renewal failed", "not renewed yet", or "not switched on"), `watch_expires`, `upcoming` (client meetings still ahead) and `last_sync`.
- Every Google call goes through `call_google()` and the time through `now()`; `check.py` replaces both (canned answers, a clock it moves).

## Tuff

`POST /tuff/<agent>` is the address Tuff calls to wake an agent connected as a webhook, the moment it is given a task or mentioned. The relay starts that agent's routine in Botons (`POST <HOOK_RELAY_TUFF_ROUTINE_URL>/api/routines/<id>/run`, a manual run) and answers Tuff at once: no queue, no gap, no nine-field event.

- **Why not Botons' own webhook:** a run Botons starts from a webhook gets no connectors, so the agent could not reach Tuff. A manual run keeps them.
- **Nothing is passed on:** the run gets no payload. The agent reads its mentions and tasks from Tuff itself, so a replayed delivery can at most start one more look.
- **Proof of the caller:** the `Authorization` header holds `HOOK_RELAY_TUFF_SECRET`, with or without `Bearer ` in front (Tuff sends the field as typed). A wrong key is logged with its shape (`wrong key (without Bearer, other length)`), never its value. Tuff's own signature is not checked.
- **Bursts:** before starting a run the relay reads the routine's runs from Botons. One still queued: the wake-up is skipped, since that run will read everything that arrived. One running: one more is queued behind it. So an agent has at most one run going and one waiting. If the runs cannot be read, the run is started anyway.
- **Our workspace only:** since the move to Magoris (2026-11-24, #79) Tuff and Magoris call the same route with the same key. A delivery names the agent it wakes (`data.agent_id`), and that id differs between the two. For an agent in `[tuff.ids]`, a delivery naming any other id (or none) is logged as `dropped source=tuff … reason=other workspace agent=<name>`, answered 200 so it is not sent again, and wakes nobody.
- **Answers:** 202 when Botons took the run or one was already waiting, 200 for a delivery from another workspace, 401 for a missing or wrong key, 404 for an agent not listed, 502 when Botons refused or could not be reached (Tuff then tries again).
- **Log:** `woke source=tuff agent=…`, `skipped … reason=a run is already waiting` or `wake failed … status=…`; never a key.
- **Mentions by name:** Tuff's tools for agents take text only, so an agent mentions someone as `@<id>`, and Tuff shows people that bare id. For each agent whose Tuff token is in `HOOK_RELAY_TUFF_TOKEN_<NAME>`, the relay rewrites that agent's task comments through Tuff's API: same words, the id replaced by a real mention with the name. It does so on each delivery about a task, again when the woken agent's run ends, and once a minute for every task Tuff's activity shows a new comment on (Tuff sends no delivery when it holds a wake-up back or when the one mentioned is a person). Tuff wakes nobody again for the edit and marks the comment as edited. Not touched: comments of agents with no token here (Tuff lets nobody edit another's comment), ids inside code, questions with choices, and anything outside task comments. Log: `names fixed source=tuff task=… comments=…`. `[tuff] api` sets Tuff's address (`https://usetuff.com` unless set).
- **Wake-ups Tuff holds back:** Tuff stops waking agents after a few hand-overs between agents in a row, until a person does something. The relay reads the same activity, and for each task an agent gave another agent, or comment in which one mentions another, it waits a few seconds for Tuff's delivery and, if none came, wakes that agent itself (`wake-up made source=tuff agent=… task=…`). Tuff makes no notification for such a wake-up, so the agent finds nothing in `my_mentions`: a Botons agent must look at its open tasks' new comments (the project's document for agents says so), and an agent the relay runs is told the task's handle. The relay's own limit is `[tuff] handovers` (20 unless set) hand-overs between agents on one task with no person's activity in between; then it stops, says so once in a comment on the task, and starts counting again after any activity by a person. Only for agents whose `HOOK_RELAY_TUFF_TOKEN_<NAME>` is set.

| Setting | What |
| --- | --- |
| `[tuff.agents]` | One line per agent: the name in the URL and the Botons routine's id, `stb-r-pm = "rt_…"`. A name is lower-case letters, digits and dashes. Anything else stops the relay from starting. |
| `[tuff.ids]` | Optional, one line per agent (Botons or Claude): the name in the URL and the agent's id in our workspace, `stb-r-pm = "01a2…"` (a lower-case uuid, from `/api/people`). Deliveries for that agent naming another id are dropped (see "Our workspace only"). An agent not listed is not checked. |
| `[tuff] api` | The address of the workspace's API that the relay reads and writes for names and wake-ups (`https://usetuff.com` unless set; `https://app.magoris.com` since #79). |

Adding an agent: a routine in Botons for it, one line in `[tuff.agents]`, a restart, and in Tuff the agent's Webhook URL `<public_base_url>/tuff/<name>` with the same Authorization header.

### Claude as a Tuff agent

A second kind of agent on the same route, `POST /tuff/<agent>`: one that has no Boton and that the relay runs itself (`sources/tuff_claude.py`). It lets Ovi work with Claude straight from Tuff, without a PM in between.

| What Tuff says | What the relay does |
| --- | --- |
| The agent was **mentioned** (a question, an opinion) | One Claude Code run in the background: it reads its mentions, answers each in a comment, and ends. No T3 Code thread. It has Tuff's tools and `Read`, `Grep`, `Glob`, `WebSearch`, `WebFetch`: it can change nothing on forge. |
| The agent was **assigned** a task whose project has a folder | A T3 Code worker thread in a new git worktree of that folder, told to read the task and do it. |
| Anything on a task that already has a worker | A message to that worker, so it keeps its context. |
| It was assigned a task whose project has no folder | A background run that says so on the task. |

- **Nothing people wrote is passed on.** A run or a worker gets fixed words and, for a worker, the task's handle (checked: capitals, digits, one dash). They read the rest from Tuff themselves.
- **A background run that fails** is tried once more after a minute.
- **One background run at a time.** A run reads every open mention, so mentions that arrive during one cost one more run after it, however many they are.
- **No second worker after a lost answer:** before starting one, the relay asks T3 Code for a thread already titled with the task's handle and under 15 minutes old, and takes that one.
- **A delivery is handled once:** Tuff's `x-delivery-id` is remembered. When T3 Code fails the answer is 502 and the delivery is not remembered, so Tuff's next try starts the worker.
- **Started programs get none of the relay's keys** in their environment.
- **State:** `<state_dir>/tuff-<agent>.json`, the worker thread of each task and the last deliveries seen.

| Setting (`[tuff.claude.<agent>]`) | What |
| --- | --- |
| `claude` | The Claude Code program, full path. |
| `mcp_config` | An MCP settings file holding only Tuff's server, with the agent's token. Mode `0600`. |
| `answer_dir` | Where a background answer runs. |
| `t3`, `t3_home` | The T3 Code program, and `T3CODE_HOME` (optional). |
| `model` | Model for background answers (optional). |
| `projects` | Tuff project key = the project's folder, or `{ folder = "…", base = "…" }` for a base branch other than `main`. |

A name may be in `[tuff.agents]` or in `[tuff.claude]`, not both. In Tuff the agent is of type Webhook, with the URL `<public_base_url>/tuff/<agent>` and the same Authorization header as the others.

## Adding a source

One module in `src/hook_relay/sources/`, added to `SOURCES` in `sources/__init__.py`. It defines `NAME`, `ROUTINE`, `configured(settings)` and `routes(relay)`, and may define `tasks(relay)` (background work started and stopped with the relay, like a poller) and `health(relay)` (extra fields for its health entry); a source keeps its cursors with `relay.state.get` / `put`; its routes verify the source, build the nine-field event and call `relay.forwarder.submit(NAME, event)`. Its settings go in its own table of the TOML file (`settings.sources["<name>"]`), its public URL from `settings.public_url(path)`. See `sources/generic.py`.

## Run and check

```sh
cd services/hook-relay && uv sync
.venv/bin/python -I check.py      # every acceptance check, in-process: no network, no keys, no running service
./run.sh                          # the service itself, with the keys from secrets.env
```

`check.py` starts the app and a fake Lois endpoint on free local ports, with made-up secrets and settings in a temporary folder, prints one line per check and exits 0 when all pass. For Gmail and Telegram it replaces `call_gws()` and `call_gateway()` with canned answers over a made-up mailbox and made-up chats.

`hook-relay.service` is the systemd user unit. It is not installed or enabled yet; that happens with Ovi in #28 (symlink into `~/.config/systemd/user/`, then `systemctl --user enable --now hook-relay`).
