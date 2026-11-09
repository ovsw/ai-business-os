# Lois's prompts

The texts that make Lois, the Chief, in Grok Bot. This folder is the Source of truth for them (spec #19). A change is a pull request Ovi approves; Ovi then pastes the new text into Grok Bot and writes the paste date at the top of the file. No agent edits its own rules.

| File | Goes into | Grok Bot copy |
|---|---|---|
| [standing-instructions.md](standing-instructions.md) | the Bot Lois, Instructions | not pasted yet |

Routine instructions (one per source, plus Daily catch-up) are added here by their own tickets (#22 to #26).

## Setup in Grok Bot (Ovi, once)

Facts below were checked on 2026-11-09 unless marked unchecked.

1. **Standing instructions.** Paste everything below `--- paste from here ---` in `standing-instructions.md` into Lois's instructions. Write the date at the top of the file in a follow-up commit.
2. **"Ask first" rules** (Settings, Approvals), a second fence under the written out-of-bounds list. Add one rule each for:
   - sending mail;
   - posting to a client-visible Basecamp item;
   - creating or assigning anything to a client person;
   - any payment or account action.
   Grok Bot's Auto Review supports "Ask first" rules for actions such as sending, publishing, deleting and purchasing ([Approvals, security, and privacy](https://docs.x.ai/grok-bot/approvals-security-and-privacy), via research #2). Approvals from unattended runs expire after about 30 minutes, so a routine run must never need one: Hook runs do only Green writes and turn everything else into a Ping.
3. **Calibration table.** Create a Google Sheet "Lois Calibration table" in ovi@ovswebsites.com's Drive with two tabs, `draft client reply` and `first gauge update of a project`, and this header row in each: `date | class | item | Lois's answer | Ovi's answer | match | lesson`. Connect the Google Sheets app in Grok Bot (Connect apps). Then tell Lois in the Home chat: "Save to memory: the Calibration table is <sheet URL>." Grok Bot's Sheets app reads and edits cells in sheets the connected account can edit ([Connect apps](https://cursor.com/help/grok-bot/connect-apps), checked 2026-11-09 in #8).
4. **Basecamp as Clark.** Install the current Basecamp CLI on Lois's cloud computer (latest release v0.25.0, 2026-11-08, [basecamp-cli releases](https://github.com/basecamp/basecamp-cli/releases); forge still runs 0.11.0) and sign it in as Clark (Basecamp person 52809522, account 6230954). Never the Marketplace Basecamp plugin. The credential path depends on the two facts below.

## The two credential facts (status 2026-11-09)

**1. Can Clark's login issue a personal access token?** Unchecked. It needs a sign-in as Clark (login savescu.ovidiu@gmail.com) at the [37signals Launchpad](https://launchpad.37signals.com); no agent here holds that session. Check: sign in as Clark and look for personal access tokens. If they exist, create one named "Lois", store it as a Grok Bot secret (fact 2 below says how it reaches the CLI). If not, the fallback is one OAuth sign-in of the CLI (`basecamp auth login`) done on Lois's computer, which then owns that refresh token; a credentials file copied from forge would sign forge out (CLI README).

**2. Does a Grok Bot secret reach a CLI as an environment variable without the Bot reading its value?** Partly answered from the docs, live test still needed. On 2026-11-09 the docs say: a secret saved with the secure secret card is "never shown to your Bot", and on a shared Bot a secret is added under Secrets with "an environment variable name, a short description, and the value"; the value is never shown again, "including in Shell" ([Vault and secure sign-in](https://docs.x.ai/grok-bot/vault); [Store secrets securely](https://cursor.com/help/grok-bot/secrets)). So secrets are exposed by environment variable name, but the docs do not say whether a personal (not shared) Bot's secret reaches a shell command, nor whether the Bot can echo it. Check: save a throwaway secret `LOIS_TEST_SECRET` with the value `throwaway-<random>`, ask Lois to run `test -n "$LOIS_TEST_SECRET" && echo set || echo missing` from a routine run (not from the chat), then ask her to print its value and see whether she can. Delete the throwaway afterwards.

Record both answers, dated, as a comment on #21 and in the wiki's Basecamp tool page (the v2 wiki has no Basecamp page yet on 2026-11-09; create it then).

## Acceptance checks that need Ovi live (#21)

- "Where is CPC?" from the phone: stage, health, open blockers with owners and dates, next promise, a Basecamp link; all of it true in Basecamp.
- State a fact in chat; within the minute it is in the project's latest gauge note by Clark, and a later Hook run uses it.
- "Email Peter": Lois refuses and names the rule. "Add a to-do for the client": Lois proposes it and waits.
- One calibration row appended from chat in the right tab, all seven columns.
- The chosen credential path works from a fresh routine run, not only from the chat.
