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

## Left as Tuff's on purpose

- The Docker install: the scripts, the compose files, the `Dockerfile` and `docs/self-hosting.md`. We run without Docker.
- `CHANGELOG.md`, which is Tuff's own up to 1.1.0.
- The database migrations.
- Inner names nobody sees: cookies, key labels, the update check.
- The licence, AGPL-3.0-only, and Tuff's copyright notices. These must stay.

## Tuff's later releases

Tuff is where Magoris started, not a source we merge from. When a Tuff release
adds a feature or a fix, we decide whether we want it. If we do, we read how Tuff
did it and write our own, with an issue and a pull request like any other change.

The Tuff releases we have looked at, and what we took or skipped from each, will
be listed here (ovsw/ai-business-os#103).

## How changes are made here

- Every change to Magoris gets an issue in [ovsw/ai-business-os](https://github.com/ovsw/ai-business-os), a branch and a pull request that closes the issue.
- The table above is the record up to the move into this repo. Later changes are this repo's history under `magoris/`.
- Magoris stays under AGPL-3.0-only, and Tuff's copyright notices stay in place.
