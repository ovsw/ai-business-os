# Hook relay

Takes events from Ovi's channels, keeps the ones that matter, and forwards each to Lois's routine for that source in Grok Bot. Spec: [#19](https://github.com/ovsw/ai-business-os/issues/19), section "Hook relay: decisions every relay ticket follows". This folder has the skeleton (#29): the generic test endpoint, forwarding, the log and the health endpoint; the Basecamp source (#30); and the signed sources GitHub, Vercel and Stripe (#32). Each source is one module.

Listens on `127.0.0.1:8767`. Later it is reached from the internet under a path of the Tailscale Funnel on forge, which strips the path prefix, so the app serves from `/`.

## What it does

- **`POST /generic/<segment>`** takes a JSON event that already has the nine fields of the outbound contract and forwards it to the routine `TEST`. A wrong segment answers 404; a body that is not JSON, lacks a field, or has an `occurred_at` that is not an ISO 8601 UTC time answers 400; both are logged as dropped with the reason, and nothing is forwarded. Extra fields are dropped before the forward.
- **`POST /basecamp/<project_id>/<segment>`** (`src/hook_relay/sources/basecamp.py`) takes Basecamp webhook deliveries, one webhook per client project, and forwards them to the routine `BASECAMP`. Basecamp signs nothing, so the path is the protection: the segment of a project is the first 32 hex characters of HMAC-SHA256 over the project id with the key `HOOK_RELAY_BASECAMP_SECRET`. A wrong segment answers 404. With the right segment the answer is always 200, dropped or queued, and the forward happens later from the queue, because Basecamp retries anything but 2xx up to 10 times and then deactivates the webhook. Dropped, each logged with its reason: a project not in `projects` (`project not listed`), a delivery whose `recording.bucket.id` is not the path's project (`other project`), a body that is not a delivery (`invalid body`), a delivery whose top-level `creator.id` is `clark_person_id` (`loop guard`: Lois writes as Clark), and a kind that ends in one of `dropped_endings`. The rest becomes the event `source` "basecamp", `kind` Basecamp's own, `occurred_at` its `created_at` in UTC, `project_hint` the project id, `title` the recording's title, `summary` "<creator name>: <kind> on <recording type>", `url` the recording's `app_url`, `actor` the creator's name, `event_id` "basecamp-<delivery id>". Basecamp's retries carry the same delivery id, so forwarding drops them as duplicates.
- **`./basecamp-urls.sh`** prints the webhook URLs, one line per project in `projects`: id, name and public payload URL, tab-separated (from `public_base_url`). Use it when creating the webhooks in Basecamp; the URLs are secrets. It reads only `HOOK_RELAY_BASECAMP_SECRET`.
- **Signed sources** (`src/hook_relay/sources/github.py`, `vercel.py`, `stripe.py`): each route checks the source's signature over the raw body first. A missing or wrong signature, or a source whose secret is not set, answers 401, is logged as dropped, and nothing is forwarded. A verified delivery answers 200 at once, `{"status": "queued"}` or `{"status": "dropped", "reason": …}`; a filtered event is logged as dropped with the reason.
  - **`POST /github`**, routine `GITHUB`. Signature: `X-Hub-Signature-256`, HMAC-SHA256 with `HOOK_RELAY_GITHUB_SECRET`. Forwards only a pull request closed and merged into its repository's default branch (`pull_request.base.ref` = `repository.default_branch`), on a repository in `[github] repositories`, as kind `pull_request_merged`: `project_hint` the repository's full name, `title` the pull request's title, `summary` "#<number> merged into <branch>", `url` its `html_url`, `actor` the sender's login, `occurred_at` its `merged_at`, `event_id` `github-<owner/repo>#<number>-merged` (lower case). The id comes from the signed body, not from the unsigned `X-GitHub-Delivery` header, so a second webhook on the same repository, GitHub's "Redeliver" and a replayed body under a new delivery id all forward once (changed from the issue's `github-<X-GitHub-Delivery>` on 2026-11-11, after review). Drops everything else: merges into other branches (a sub-issue run's integration branch), closed unmerged pull requests, issues, pushes, checks, comments, pings, other repositories.
  - **`POST /vercel`**, routine `VERCEL`. Signature: `x-vercel-signature`, HMAC-SHA1 of the body with `HOOK_RELAY_VERCEL_SECRET` or `HOOK_RELAY_VERCEL_SECRET_2` (one per Vercel team; either may match, an unset one is skipped, with neither set the source is not configured). Forwards only `deployment.succeeded` and `deployment.error` with `payload.target` "production" of a project id in `[vercel] projects`, as `deployment_succeeded` and `deployment_error`: `project_hint` the deployment's name, `title` "Production deployment succeeded" or "failed", `summary` the deployment's URL, `url` the dashboard link `payload.links.deployment`, `event_id` `vercel-<payload.deployment.id>-<event type>`.
  - **`POST /stripe`**, routine `STRIPE`. Signature: `Stripe-Signature` (`t=…,v1=…`), HMAC-SHA256 of `<t>.<body>` with `HOOK_RELAY_STRIPE_SECRET`; a timestamp older than 300 seconds (Stripe's tolerance) is refused. Forwards only `invoice.paid`, `invoice.sent` and `invoice.payment_failed`, kind unchanged: `project_hint` the customer's name or id, `title` the invoice number, `summary` the amount (paid for `invoice.paid`, due otherwise) and currency, `url` the `hosted_invoice_url`, `event_id` `stripe-<event id>`.
- **Forwarding** (`src/hook_relay/forward.py`), the one path every source uses: drops an `event_id` seen in the last 24 hours (also across restarts), sends `POST <routine URL>` with `Authorization: Bearer <routine key>` and exactly the nine fields `source`, `kind`, `occurred_at`, `project_hint`, `title`, `summary`, `url`, `actor`, `event_id`. On a failure it retries with growing delay for one hour, counted from the first send (time waiting in the queue does not count), then puts the event on the lost list. An unexpected error while sending also puts the event on the lost list. A lost event is not marked as seen, so a later copy of it gets a fresh try.
- **One at a time:** every forward, and every retry, leaves through one queue in the order received, with `forward_gap_seconds` between two forwards. Each forward starts a Lois run that edits a gauge note, and two runs at once can erase each other's line (Ovi, 2026-11-10). Events waiting in the queue or for a retry are lost on a restart; the Daily catch-up covers that gap. Seen event ids, the lost list and the last times survive a restart.
- **Log** (stderr, so journald): one line per step, `received`, `dropped … reason=…`, `retry …`, `lost …`, or `forwarded … runUuid=…`. Never a payload, a title, a summary, a key or a request path (uvicorn's access log is off because paths carry secret segments).
- **`GET /health`** with `Authorization: Bearer <HOOK_RELAY_HEALTH_TOKEN>` returns JSON: per source its routine, whether it is configured, `last_received` and `last_forwarded`; `waiting`, the events not yet forwarded or lost; and `lost`, the lost list. Without the right token it answers 401. Lois's Daily catch-up reads it.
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
| `HOOK_RELAY_GITHUB_SECRET` | Secret of the GitHub webhook(s); signs `POST /github`. |
| `HOOK_RELAY_GITHUB_ROUTINE_URL`, `HOOK_RELAY_GITHUB_ROUTINE_KEY` | Lois's routine `GITHUB`. |
| `HOOK_RELAY_VERCEL_SECRET` | Secret of the first Vercel team's webhook; signs `POST /vercel`. |
| `HOOK_RELAY_VERCEL_SECRET_2` | Secret of the second team's webhook (DelGrossos), collected by `scripts/lois-vercel-second-team-wizard.sh`. |
| `HOOK_RELAY_VERCEL_ROUTINE_URL`, `HOOK_RELAY_VERCEL_ROUTINE_KEY` | Lois's routine `VERCEL`. |
| `HOOK_RELAY_STRIPE_SECRET` | Signing secret (`whsec_…`) of the Stripe webhook endpoint; signs `POST /stripe`. |
| `HOOK_RELAY_STRIPE_ROUTINE_URL`, `HOOK_RELAY_STRIPE_ROUTINE_KEY` | Lois's routine `STRIPE`. |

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

| Setting (`[basecamp]`) | Default | What |
| --- | --- | --- |
| `projects` | none | The client projects that may send, each `{ id, name }` (`[[basecamp.projects]]`). Any other project is dropped. |
| `clark_person_id` | none | Basecamp person id of Clark; his deliveries are dropped (loop guard). |
| `dropped_endings` | `["_subscribers_changed", "_copied"]` | Kinds that end in one of these are dropped. |

The Basecamp source counts as configured with `HOOK_RELAY_BASECAMP_SECRET`, at least one project and `clark_person_id`; without Clark's id every delivery is dropped as `not configured`, so the loop guard can never be missing.

| Setting | Default | What |
| --- | --- | --- |
| `[github] repositories` | empty | Client site repositories, `owner/name` (any case). Only their merges into the default branch are forwarded. |
| `[vercel] projects` | empty | Vercel project ids of launched sites, from both teams. Only their production deployments are forwarded. |

Ovi fills both lists when the sources go live. A list that is not a list of strings stops the relay from starting.

Environment, set by `run.sh`: `HOOK_RELAY_CONFIG` (path of the settings file), `HOOK_RELAY_PORT` (8767).

## Adding a source

One module in `src/hook_relay/sources/`, added to `SOURCES` in `sources/__init__.py`. It defines `NAME`, `ROUTINE`, `configured(settings)` and `routes(relay)`; its routes verify the source, build the nine-field event and call `relay.forwarder.submit(NAME, event)`. Its settings go in its own table of the TOML file (`settings.sources["<name>"]`), its public URL from `settings.public_url(path)`. See `sources/generic.py`.

## Run and check

```sh
cd services/hook-relay && uv sync
.venv/bin/python -I check.py      # every acceptance check, in-process: no network, no keys, no running service
./run.sh                          # the service itself, with the keys from secrets.env
```

`check.py` starts the app and a fake Lois endpoint on free local ports, with made-up secrets and settings in a temporary folder, prints one line per check and exits 0 when all pass.

`hook-relay.service` is the systemd user unit. It is not installed or enabled yet; that happens with Ovi in #28 (symlink into `~/.config/systemd/user/`, then `systemctl --user enable --now hook-relay`).
