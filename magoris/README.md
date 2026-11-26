# Magoris

Tasks, docs and chat for a team and its AI agents.

Magoris is a modified version of [Tuff](https://github.com/usetuff/tuff), started from
Tuff 1.1.0. It is a separate project: it is not Tuff, and it is not made or
supported by Tuff's authors. The name Tuff and its logo belong to them and are
not used here.

Magoris lives in the folder `magoris/` of
[ovsw/ai-business-os](https://github.com/ovsw/ai-business-os). Changes to it are
issues and pull requests there.

## License

Magoris is licensed under [AGPL-3.0-only](LICENSE), as Tuff is. Tuff's copyright
notices stay in place. Anyone who uses a running Magoris over a network may have
the source of the version they use.

## What changed from Tuff

- The name and the icons.
- Tuff's workflows that close pull requests and publish Tuff's releases are gone.
- The support address in one error message is gone.
- How many agents in a row may hand work on is a server setting.
- A typed `@Name` becomes a mention without being picked from the list.

The full list, with the reason for each change and how each sits on Tuff's code,
is in [FORK.md](FORK.md). Tuff is where Magoris started, not a source we merge
from; FORK.md also says how a change from a later Tuff release is taken.

`CHANGELOG.md` is Tuff's own, up to 1.1.0.

## Running it

Every command here runs in the `magoris/` folder.

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test        # the server's tests need a Postgres database
```

### Developing on your own machine

The code runs against a database of its own, never the one an installed
Magoris uses. Its settings live in `.env.dev` in the `magoris/` folder,
which is not committed:

```bash
PORT=8788                             # 8787 is where an installed Magoris listens
APP_URL=http://localhost:5180
DATABASE_URL=postgres://<owner>:<password>@127.0.0.1:5432/magoris_dev
DATABASE_URL_APP=postgres://tracker_app:<password>@127.0.0.1:5432/magoris_dev
DATABASE_URL_WORKER=postgres://tracker_worker:<password>@127.0.0.1:5432/magoris_dev
JWT_SECRET=<openssl rand -hex 32>
# Your own sign-in for the demo workspace; without these it is
# dev@example.com / correct-horse-battery-staple.
DEV_EMAIL=
DEV_PASSWORD=
```

Once, after `create database magoris_dev` in your Postgres:

```bash
pnpm migrate       # the tables
pnpm dev:account   # the demo workspace, Studio; run again to put it back as it was
```

Then, each in a terminal of its own:

```bash
pnpm dev           # the server, on PORT, restarted on change
pnpm web           # the app, at http://localhost:5180
```

`pnpm dev`, `pnpm migrate`, `pnpm dev:account` and
`pnpm --filter @tracker/server worker` read `.env.dev`; a variable already
set in the shell wins. The app's dev server sends its calls to the `PORT`
named there. The worker is only needed for mail, webhooks and the digest.

A Magoris server reports to nobody: no analytics and no counts. Once a day it
asks GitHub whether a new release of Tuff is out (the update check is still
Tuff's), and `UPDATE_CHECK=off` stops that. It reaches other services only when
you set them up, like mail, Google sign-in or GIFs. The full list is in
[What leaves your server](docs/self-hosting.md#what-leaves-your-server).

`docs/self-hosting.md` (apart from that section), the `scripts/` folder, the
`Dockerfile` and the compose files are still Tuff's, unchanged: they describe
Tuff's Docker install and Tuff's published images, and have not been adapted to
Magoris yet.
`docs/api.md` and `docs/architecture.md` describe the code.

`deploy/` holds our own deploy script, which puts a commit of main on the
server: see [deploy/README.md](deploy/README.md).
