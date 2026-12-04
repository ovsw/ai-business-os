# Server auto-deploy

What merges to main goes live by itself: every two minutes forge looks at main on GitHub, and each of the five pieces on the Magoris server (Magoris, the hook relay, Botons, the fleet gateway, Becky's file service) whose files main changed is deployed with its own deploy script, as `services/README.md` describes. Nobody has to remember to deploy.

- **Magoris** waits for Magoris CI to pass on main first. A failed CI deploys nothing.
- **The others** have no CI; their deploy scripts check the piece came up and go back by themselves when it did not.
- **A failure** (CI or deploy) shows on forge's desktop and in the journal, and that commit is not tried again; the next commit on main is.
- **A new piece** (no release on the server yet, like Becky's file service at first) is deployed from the first commit of main that has it.
- **Only what changed:** a piece is deployed when its folder changed (leaving out Markdown and its deploy script) or a `versions.env` value it reads did. A change to the docs alone deploys nothing.

It runs on forge because the server's root key lives there and nowhere else, GitHub included.

## Install on forge

The units are links into the main checkout, like the backups:

```sh
ln -s /work/dev/ovs/ai-business-os/services/auto-deploy/server-auto-deploy.service ~/.config/systemd/user/
ln -s /work/dev/ovs/ai-business-os/services/auto-deploy/server-auto-deploy.timer ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now server-auto-deploy.timer
```

The script itself runs from the main checkout, but deploys from its own copy of main (`~/.cache/server-auto-deploy/ai-business-os`), so the checkout need not be up to date for what it deploys.

## Use

```sh
journalctl --user -u server-auto-deploy -n 50           # what it did
services/auto-deploy/server-auto-deploy.sh --dry-run    # what it would do now
systemctl --user disable --now server-auto-deploy.timer # stop deploying on merge
```

Each run reads off the server the commit each piece's running release was made from, so a deploy by hand with the piece's own script still works: the next run starts from it. To try a commit that failed again without a new merge, delete `~/.local/state/server-auto-deploy/<piece>.failed` (or deploy it by hand).
