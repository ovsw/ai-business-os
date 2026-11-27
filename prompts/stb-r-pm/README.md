# The STB-R PM's prompts

The texts that make the STB-R PM, the project manager agent for STB-R in Botons on the Magoris server (`services/botons-server`). This folder is the source of truth for them. They were copied word for word from Botons' database on 2026-11-26 (#98).

| File | Goes into | In Botons since |
|---|---|---|
| [instructions.md](instructions.md) | the bot "STB-R PM", its Instructions | 2026-11-24 |
| [routines/tuff-wake-up.md](routines/tuff-wake-up.md) | the routine "Tuff wake-up" of that bot, its instruction | 2026-11-24 |

The rest of how the PM works is not here: it is the document "How agents work on STB-R" in the STB-R project in Magoris, which both texts tell the PM to read on every wake-up. That document is changed in Magoris.

## How a change reaches Botons

1. Change the file in a pull request. Ovi approves it.
2. After the merge, put the text below the line `--- paste from here ---` into Botons: open the bot "STB-R PM" in Botons, then its Instructions, or its routine "Tuff wake-up". Botons has no command for this; the text is typed or pasted in its app.
3. Run the check from a checkout on forge. It reads Botons' database on the server (read only) and compares every text with its file:

   ```
   services/botons-server/botons-prompts-check.sh
   ```

   It prints one line per text, `same` or `DIFFERS`, and exits 1 when one differs or when Botons holds a text that has no file here.

A new bot or routine in Botons gets a file here the same way: a folder per bot under `prompts/`, with the same first lines as the files above (the line that starts with `Botons:` names the bot or the routine).

## Settings (not text, set in Botons; as of 2026-11-26)

| | STB-R PM | Routine "Tuff wake-up" |
|---|---|---|
| Model | Claude (`claude-cli`), `sonnet` | the bot's |
| Connectors | `tuff` (Magoris), `fleet` | |
| Access | its own workspace | |
| Trigger | | webhook: the hook relay calls it when Magoris gives the PM a task or mentions it |
| Session | | the bot's chat |

Lois also exists as a bot in Botons, the Chief of Staff, with empty instructions and no routine; since 2026-11-27 she has a seat in Magoris (agent "Lois") and the connector `tuff-lois` to it. She is not the Grok Bot of the same name, which is being phased out. Her texts, for Grok Bot, are in [`../lois`](../lois).
