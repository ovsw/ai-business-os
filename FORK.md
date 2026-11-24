# What Magoris changed from Tuff

Magoris starts from [Tuff](https://github.com/usetuff/tuff) 1.1.0, commit `4153110`.
This file lists every change of ours on top of it. It is the list to work through
when a new Tuff release is taken in.

## Changes of ours

| Change | Issue | Commits | At an upstream update |
|---|---|---|---|
| Tuff's workflows that close pull requests and publish Tuff's releases are removed | #1 | `88a19e5` | Keep both removed. |
| The name, the icons, and what the app says about itself are Magoris's. Tuff's issue templates, contributing guide, security policy, code of conduct and one support address are removed | #2 | `9f8859c`, `2ca8b2e` | The widest change (166 files). Expect conflicts wherever Tuff touched its own name or icons. New text of Tuff's that says "Tuff" to a person gets the same rename. |
| The agent hand-over limit is a server setting: `AGENT_CHAIN_MOST` (default 3) and `AGENT_HANDOFFS_PER_HOUR` (default 60). Our servers run with `AGENT_CHAIN_MOST=20` | #3 | `a26059e` | Keep. If Tuff makes the limit a setting itself, take theirs and drop ours. |
| A typed `@Name` or `@id` is stored as a mention, in what agents write through the agent tools and in what people save over HTTP | #4 | `a26059e`, `fa48072` | Keep. Conflicts are likely in the save paths under `server/src/http` and in `server/src/mcp/tools.ts`; the matching itself is in `server/src/naming.ts`, a file of ours. |
| CI also runs on pull requests: the `check` job only, and not for Markdown alone. Tuff runs it on pushes to main only | #7 | this row's pull request | Keep our `on:` block and the two `if:` lines in `.github/workflows/ci.yml`; take Tuff's changes to the jobs themselves. |

## Left as Tuff's on purpose

- The Docker install: the scripts, the compose files, the `Dockerfile` and `docs/self-hosting.md`. We run without Docker.
- `CHANGELOG.md`, which is Tuff's own up to 1.1.0.
- The database migrations.
- Inner names nobody sees: cookies, key labels, the update check.
- The licence, AGPL-3.0-only, and Tuff's copyright notices. These must stay.

## Taking in a new Tuff release

1. `git fetch upstream` and merge the release tag into a branch off `main`.
2. Go down the table above: for each row, check the change is still there and still needed.
3. Look for new places that show the name Tuff to a person, and rename them.
4. Run `pnpm typecheck`, `pnpm lint` and the server tests.
5. Try it on the trial copy before the server.
6. Change "starts from" at the top of this file only if the fork is restarted; otherwise add a line here saying which Tuff release was merged and when.

## How changes are made here

- Every change to the code gets an issue in this repository, a branch and a pull request that closes the issue.
- A change that makes Magoris differ from Tuff in a new way adds a row to the table above, in the same pull request.
- Issues about our servers, the hook relay and the agents belong in `ovsw/ai-business-os`, not here.
