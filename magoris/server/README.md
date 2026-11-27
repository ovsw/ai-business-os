# server

The API server and the worker, on Node.js and [Hono](https://hono.dev).

- `src/main.ts` starts the server: it migrates the database, serves the
  REST API, the websockets, the MCP endpoint and the built web app.
- `src/worker.ts` is the same code started as the background worker: mail,
  push, webhooks, imports and the clear-out of deleted things.
- `src/http/` holds the routes, one file per area; `routes.ts` puts them
  together.
- `src/auth/` is sign-in, sessions, tokens and the second factor;
  `context.ts` builds who is asking and `allow()`, the one place access is
  decided (through `can()` in `@tracker/shared-schema`).
- `src/db.ts` holds the connections and `withActor()`, the transaction every
  query on workspace data runs in, which row-level security reads.
- `src/mcp/` is the MCP server: over HTTP at `/mcp`, or over stdio with
  `pnpm --filter @tracker/server mcp`.
- `migrations/` are plain SQL, applied in order on start. They only go
  forward.
- `test/` runs against a real Postgres (`pnpm db:up` at the root).

[`docs/architecture.md`](../docs/architecture.md) explains how a request
goes through these, and [`docs/api.md`](../docs/api.md) is the contract.

```bash
pnpm --filter @tracker/server dev       # the server, restarted on change
pnpm --filter @tracker/server worker    # the worker
pnpm --filter @tracker/server test      # the tests
```

Both read their settings from the environment (`.env.example` lists them):
load `.env` into the shell first, with `set -a; . ./.env; set +a`.

## Copying a Basecamp project in

`scripts/basecampCopy.ts` (with `scripts/basecamp/`, kept out of what the server ships) copies one Basecamp project into one Magoris
project, through the REST API with a person's token. Run it on forge, where
the Basecamp CLI is signed in (or set `BASECAMP_TOKEN`); it only reads
Basecamp.

```bash
export MAGORIS_URL=https://app.magoris.com MAGORIS_TOKEN=tok_...
pnpm --filter @tracker/server basecamp-copy https://app.basecamp.com/6230954/projects/49045472 --dry-run
pnpm --filter @tracker/server basecamp-copy https://app.basecamp.com/6230954/projects/49045472
```

- **Copied:** open to-dos (each to-do list a label) and open cards (each
  column a list of that name, each card table a label, steps as subtasks),
  each with its comments; message board posts as documents in a folder named
  after the board; every document, and every uploaded file in its folder;
  files inside any of their text.
- **Left behind:** completed to-dos and cards, Campfire chat, the schedule.
- Every copy starts with a "From Basecamp" link to its original, who wrote
  it and when — in its body, or for an uploaded file in its first comment.
  That link is how a second run knows what is there already: it copies only
  what is missing, so a run that stopped goes on where it was.
- The Magoris project is the one `--into` names (id, key, slug or name),
  else the one with the Basecamp project's name, else a new one.
- `--dry-run` reads both sides and prints what it would copy, with counts.
