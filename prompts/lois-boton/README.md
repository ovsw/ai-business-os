# Lois's prompts (Botons)

The texts that make Lois, the Chief of Staff, in Botons on the Magoris server (`services/botons-server`).
This folder is the source of truth for them. She is the Lois that Ovi talks to in Magoris; the Grok Bot
of the same name ([`../lois`](../lois)) is another agent, being phased out.

Ovi talks to her in Magoris, in a direct conversation with her or by mentioning her in a project, and she
answers there. She sees the projects her seat is on and hands a project's questions and work to that
project's manager by mentioning it.

| File | Goes into |
|---|---|
| [instructions.md](instructions.md) | the bot "Lois", its Instructions |
| [routines/tuff-wake-up.md](routines/tuff-wake-up.md) | the routine "Tuff wake-up" of that bot, its instruction |

A change reaches Botons the way the STB-R PM's does ([`../stb-r-pm/README.md`](../stb-r-pm/README.md)),
and `services/botons-server/botons-prompts-check.sh` confirms it.

## Settings

Made by hand on 2026-11-27, part by part as `services/magoris/pm-add.py` makes a project manager.

| | Lois | Routine "Tuff wake-up" |
|---|---|---|
| Brain, model, access, time zone | as Ovi set them when he made the bot (2026-11-20) | the bot's |
| Connectors | `tuff-lois` (Magoris), and Botons' browser | |
| Trigger | | the hook relay (`lois` in `[tuff.agents]`) when Magoris wakes her |
| Session | | the bot's chat |

Her seat in Magoris is the agent "Lois", on every project (CPC-R, STB-R, MFR-U, OVS-OS on 2026-11-27).
A new project is added to her seat on the Agents page in Magoris, or with `POST /api/projects/<id>/members`
as Ovi (`MAGORIS_TOKEN_OVI`). Her token is `MAGORIS_TOKEN_LOIS` (`services/SECRETS.md`).

Magoris wakes her at `https://hooks.magoris.com/hooks/tuff/lois`, with the relay's key as the seat's
Authorization header (`Bearer ` and `HOOK_RELAY_TUFF_SECRET`), like the project managers. In a direct
conversation of two, every message of Ovi's wakes her; in a project or a group, only her name does.
