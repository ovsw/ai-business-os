# The CPC-R PM's prompts

The texts that make the CPC-R PM, the project manager agent for CPC-R (Cypress Cove Resort) in Botons on the
Magoris server (`services/botons-server`). This folder is the source of truth for them. They were made
on 2026-11-27 by `services/magoris/pm-add.py` from the STB-R PM's texts ([`../stb-r-pm`](../stb-r-pm)).

Its coding goes to T3 Code workers through the fleet gateway, project alias `cpc-r`.

| File | Goes into |
|---|---|
| [instructions.md](instructions.md) | the bot "CPC-R PM", its Instructions |
| [routines/tuff-wake-up.md](routines/tuff-wake-up.md) | the routine "Tuff wake-up" of that bot, its instruction |

The rest of how the manager works is the document "How agents work on CPC-R" in the
CPC-R project in Magoris, which both texts tell it to read on every wake-up.

A change reaches Botons the way the STB-R PM's does ([`../stb-r-pm/README.md`](../stb-r-pm/README.md)),
and `services/botons-server/botons-prompts-check.sh` confirms it.

## Settings (set by pm-add.py in Botons)

| | CPC-R PM | Routine "Tuff wake-up" |
|---|---|---|
| Brain, model, access, time zone, group | the STB-R PM's when it was made | the bot's |
| Connectors | `tuff-cpc-r` (Magoris), `fleet-cpc-r` | |
| Trigger | | the hook relay (`cpc-r-pm` in `[tuff.agents]`) when Magoris gives the manager a task or mentions it |
| Session | | the bot's chat |
