# Magoris

Tasks, docs and chat for a team and its AI agents.

Magoris is a modified version of [Tuff](https://github.com/usetuff/tuff), started from
Tuff 1.1.0. It is a separate project: it is not Tuff, and it is not made or
supported by Tuff's authors. The name Tuff and its logo belong to them and are
not used here.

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

The full list, with the reason for each change and what to do with it when a new
Tuff release is taken in, is in [FORK.md](FORK.md).

`CHANGELOG.md` is Tuff's own, up to 1.1.0.

## Running it

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test        # the server's tests need a Postgres database
```

`docs/self-hosting.md`, the `scripts/` folder, the `Dockerfile` and the compose
files are still Tuff's, unchanged: they describe Tuff's Docker install and
Tuff's published images, and have not been adapted to Magoris yet.
`docs/api.md` and `docs/architecture.md` describe the code.
