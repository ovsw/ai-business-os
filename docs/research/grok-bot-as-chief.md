# What Grok Bot can reach and do as the chief

Research for [issue #2](https://github.com/ovsw/ai-business-os/issues/2). Written 2026-11-07. Every source below was fetched on 2026-11-07 unless a different date is given. "Last updated" dates are the ones printed on the source pages. Claims that no primary source confirms are marked **unverified**. This document states facts and open questions; it decides nothing.

Naming: the product is "Grok Bot" (xAI). A "Bot" is one named agent inside it. Grok Bot is a different app from the Grok chat app, and it signs in with a Cursor account, not a Grok account ([FAQ](https://docs.x.ai/grok-bot/faq), last updated 2026-10-28).

## 1. Short answer

- Grok Bot is a hosted agent product: each user gets one persistent cloud computer (browser, terminal, filesystem) in Cursor's cloud, in the United States. Every Bot on the account shares that computer. The desktop and phone apps are thin clients for chat, review and approvals ([Teams and enterprises](https://docs.x.ai/grok-bot/teams-and-enterprises), last updated 2026-10-28; [Security](https://docs.x.ai/grok-bot/security)).
- Ovi can talk to the same Bot from the desktop app (macOS, Windows, Linux), the iPhone or Android app, X Chat, Slack and by tagging `@bot` on X. There is no Telegram surface ([FAQ](https://docs.x.ai/grok-bot/faq); [Message and collaborate](https://docs.x.ai/grok-bot/chat-and-collaboration); [Grok Bot for Mobile](https://docs.x.ai/grok-bot/mobile)).
- Gmail, Google Calendar, GitHub and Basecamp have connectors ("Connect apps", fed by the Cursor Marketplace). Any other MCP server can be added by URL, but it must be reachable from the internet; a server on a private tailnet is not reachable yet. Telegram has no connector; Stripe has only a developer plugin and a payments wallet, not account access.
- Routines run on a schedule or on events (Slack message, GitHub, Linear, Sentry or PagerDuty event, email to the Bot's own address, or a webhook POST). Runs spend the weekly usage pool.
- Starting a job on forge or the MacBook: the documented paths are (a) the desktop app's local execution, documented for Mac and Windows only, (b) any HTTPS endpoint Ovi exposes to the internet, which the Bot can call from its terminal or add as an MCP server, including T3 Code's MCP server over T3 Connect, and (c) the Tailscale plugin, which is not generally available yet. SSH into Ovi's machines is **unverified**.
- Memory, files and a Vault exist. Ovi can list what a Bot remembers by asking it, can see Vault entries (passwords hidden) and secret names, and can never read a saved value back. All Bots share the files and logins on the one computer.
- The $100 tier: xAI sells two plans at $100 a month, legacy SuperGrok Plus and The X Subscription "Super". Which one Ovi has is **unverified**, and they meter Grok Bot differently. Neither publishes the size of the weekly pool.

## 2. What Grok Bot is

- Launched in beta 2026-08-11 ([Introducing Grok Bot](https://x.ai/news/introducing-grok-bot), 2026-08-11). Included with SuperGrok, SuperGrok Plus, SuperGrok Heavy, Cursor Pro, Pro+, Ultra and Cursor Teams from 2026-08-26 ([Grok Bot is now included with more plans](https://x.ai/news/grok-bot-more-plans), 2026-08-26).
- "Grok Bot is a computer-use agent that operates applications, browsers, and development environments. It runs in Cursor's cloud, and each user's work executes on a dedicated cloud computer. The desktop and mobile apps are thin clients for chat, review, and approvals." ([Teams and enterprises](https://docs.x.ai/grok-bot/teams-and-enterprises)).
- One computer per user, a Firecracker microVM. All Bots of that user share it: browser cookies and sessions, files, command-line credentials. "Do not use separate Bots as a security boundary." Each Bot has its own screen, one computer-use task per screen at a time ([FAQ](https://docs.x.ai/grok-bot/faq); [Security FAQ](https://docs.x.ai/grok-bot/security-faq)).
- Computers run in the United States. On-premises or bring-your-own-image is not supported ([Security FAQ](https://docs.x.ai/grok-bot/security-faq)).
- No model picker. "Grok Bot picks the model for each task... That can be a first-party SpaceXSI model or a third-party model from a provider on the sub-processor list, and the choice can differ from one request to the next." The model used is not shown ([FAQ](https://docs.x.ai/grok-bot/faq)).
- Work continues while the laptop and phone are closed; routines and background turns run in the cloud ([FAQ](https://docs.x.ai/grok-bot/faq)).
- A "primary Bot" is the main point of contact; it "checks in with you on its own and coordinates your other Bots" and can hand work to other Bots ([How Grok Bot works](https://docs.x.ai/grok-bot/how-grok-bot-works)). Bots can also "hand coding work to Cursor Cloud Agents and attach the results to their reply" (same page). Cloud Agents are Cursor's cloud coding agents, not Ovi's machines.
- Grok Bot needs cloud data storage; Legacy Privacy Mode is not supported ([Get started](https://docs.x.ai/grok-bot/get-started), last updated 2026-10-28).

## 3. Chat surfaces, and the phone

| Surface | What the docs say | Source |
| --- | --- | --- |
| Desktop app | macOS (Apple silicon and Intel), Windows (x64, Arm64), Linux (x64, Arm64 as .deb, .rpm or AppImage). | [FAQ](https://docs.x.ai/grok-bot/faq) |
| Phone | iPhone (iOS 18+), iPad, Android 9+. "The mobile app connects to the same Bots, conversations, routines, connectors, and shared cloud computer as the desktop app." Start work, answer questions, approve steps, review results. Siri Shortcuts: List Bots, Send Message, Start Dictation, Start Voice Chat. A Bot can use the phone's Calendar, Contacts and Location, only while the app is open. | [Grok Bot for Mobile](https://docs.x.ai/grok-bot/mobile) |
| Voice | Dictation in the composer (Cmd/Ctrl+D on desktop), voice chat, voice memos sent by a Bot. | [Message and collaborate](https://docs.x.ai/grok-bot/chat-and-collaboration) |
| X Chat | The same Bots inside the X app (iOS, Android) and x.com. "Rolling out gradually". Only for personal accounts: not when the email is on a company-managed domain or the Cursor account is on a team. | [Message and collaborate](https://docs.x.ai/grok-bot/chat-and-collaboration) |
| Tag `@bot` on X | Reply to a post with `@bot ...`; the primary Bot starts the task on its cloud computer; results stay in the app. Needs an X account connected to the Grok account; not available in every region. | [Tag @bot on X](https://docs.x.ai/grok-bot/tag-on-x) |
| Slack | A personal Bot answers in its own Slack DM; replies land in the app chat. In a Slack channel thread only a shared Bot (Teams) works. | [Message and collaborate](https://docs.x.ai/grok-bot/chat-and-collaboration) |
| Telegram | Not a surface. No mention in any Grok Bot page fetched. | all of the above |
| Email | A Bot can own an address at `mail.grokbot.com`; mail to it does not wake the Bot by itself, only a routine does. | [Give your Bot an email address](https://cursor.com/help/grok-bot/agent-email) |

Notifications from Bots go to the desktop while the desktop app is in use, otherwise to the phone ([Grok Bot for Mobile](https://docs.x.ai/grok-bot/mobile)). On Linux, notifications are suppressed while Grok Bot is focused ([Settings and notifications](https://docs.x.ai/grok-bot/settings-and-notifications)).

## 4. Integrations: what it can read and write

How apps connect: "Connect apps" in the sidebar installs plugins from the Cursor Marketplace. Connected apps are account-wide (every Bot can use them). OAuth tokens stay on Cursor's connector backend; the Bot calls tools without seeing tokens. An app "can do only what that account can already do in that service" ([Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps); [Connect apps](https://cursor.com/help/grok-bot/connect-apps)). The Grok chat app's connectors at grok.com/connectors are a separate system ([Connectors](https://docs.x.ai/grok/connectors), last updated 2026-10-10); they do not apply to Grok Bot.

| Service | Read | Write | Notes and source |
| --- | --- | --- | --- |
| Gmail | Search and read mail | Draft and send, apply labels | One mailbox at a time; disconnect to switch. Grok Bot signs in to Google as "Grok". [Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps) |
| Google Calendar | Calendars Ovi can see, free time | Create and update events, respond to invitations; cannot add a Zoom link | Same page |
| GitHub | Marketplace plugin: "Manage repos, issues, pull requests, and Actions." | Same | [GitHub plugin](https://cursor.com/marketplace/github) (page meta description); GitHub events can trigger routines ([Skills and routines](https://docs.x.ai/grok-bot/skills-routines-and-automations)) |
| Basecamp | Marketplace plugin by Basecamp (37signals): "Find, read, and update projects, to-dos, cards, messages, docs, and schedules." | Same | Uses Basecamp's hosted MCP server `https://mcp.basecamp.com/mcp`, no API key. "Cursor's Marketplace also feeds Grok Bot." [Basecamp plugin](https://cursor.com/marketplace/basecamp); [basecamp/plugins README](https://github.com/basecamp/plugins). Which Basecamp user it acts as is the one that signs in; **unverified** whether that can be Clark (Claude's Basecamp user) rather than Ovi. |
| Stripe | Marketplace "Stripe" plugin by Stripe: "best practices, API/SDK upgrade guidance, and the Stripe MCP server", written for Cursor developers. | **Unverified** whether Grok Bot can use it to read Ovi's customers, invoices or payments. | [Stripe plugin](https://cursor.com/marketplace/stripe). "Stripe Link" (`api.link.com`) is a payment wallet for checkout, not account access ([Security](https://docs.x.ai/grok-bot/security)). |
| Telegram | No connector found. The only marketplace hit is "postiz", a social posting tool that lists Telegram as a publishing target. | none | [Cursor Marketplace](https://cursor.com/marketplace), searched 2026-11-07. Ovi already runs a read-only Telegram MCP gateway on forge, public through Tailscale Funnel at `forge.skate-themis.ts.net/telegram/mcp` (ops wiki, `wiki/log.md`, 2026-11-03). Grok Bot can add that as a custom MCP server by URL, see below. |
| Vercel | A connector exists ("When GitHub refuses a repository or Vercel a team, the Bot suggests ones it can reach"). | **unverified** scope | [Grok Bot changelog](https://x.ai/changelog/bot), v0.70.2, 2026-10-11 |
| Slack, Linear, Notion, Drive, Docs, Sheets, Outlook, 1Password, Tailscale and others | Listed in docs or the marketplace. | | [Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps); [Cursor Marketplace](https://cursor.com/marketplace) |
| Any website | Computer use in the Bot's browser; sign-in through Vault or a Secure Form; CAPTCHAs, passkeys and 2FA are handed to Ovi. Some sites block datacenter IPs; traffic can be routed through Ovi's desktop instead. | | [Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps); [Security FAQ](https://docs.x.ai/grok-bot/security-faq) |

Custom MCP servers: "A Bot can also add an MCP server that isn't in the catalog, by URL or by a command that runs on its computer; a server started by a command is available to your other Bots too. Adding a server on a private network, or one that uses a private certificate authority, asks for your approval first." ([Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps)). Bots reach remote MCP servers from Cursor's servers, not from the computer ([Security](https://docs.x.ai/grok-bot/security)). Changelog v0.70.2 (2026-10-11): "Adding an MCP server on a private Tailscale network now explains that Grok Bot can't reach it yet and suggests exposing it with Tailscale Funnel." ([Grok Bot changelog](https://x.ai/changelog/bot)). Whether a custom MCP server with OAuth sign-in works in Grok Bot is **unverified** (the docs show a Connect card for catalog apps that need sign-in, and say nothing about OAuth on URL-added servers).

Tailscale plugin: "Let Grok Bot reach MCP servers on your private Tailscale network." Grok Bot joins the tailnet as one device tagged `tag:grokbot` and reaches only hosts the tailnet policy grants to that tag. A personal tailnet needs the member to own or administer it. The plugin ships no MCP server; it is the opt-in for a Tailscale connection served by the Cursor backend ([Tailscale plugin README](https://github.com/cursor/plugins/blob/main/third_party/tailscale/README.md); [PR #533](https://github.com/cursor/plugins/pull/533), merged 2026-10-12). Changelog v0.78.1 (2026-10-27): "The Tailscale plugin shows Not available yet on accounts that can't use it" ([Grok Bot changelog](https://x.ai/changelog/bot)). Whether Ovi's account can use it is **unverified**. The enterprise page [Connect to private networks](https://docs.x.ai/grok-bot/private-networks) describes a different, Enterprise-only path (setup scripts on team computers).

Approvals: Auto Review checks shell commands, app calls and computer use and shows an approval card for risky actions; Ovi can add "Ask first" rules (for example for sending, publishing, deleting, purchasing). Approvals from unattended work (routine, trigger, message from another Bot) expire after about 30 minutes ([Approvals, security, and privacy](https://docs.x.ai/grok-bot/approvals-security-and-privacy); [FAQ](https://docs.x.ai/grok-bot/faq)).

## 5. Routines and triggers

- "A routine tells one Bot when to run a workflow: on a schedule, or when something happens, such as a Slack message, a GitHub, Linear, Sentry, or PagerDuty event, an email, or a webhook call." Event triggers come from "Cursor account integrations", separate from the Slack or GitHub apps, and may need their own connection. Only new activity counts ([Skills and routines](https://docs.x.ai/grok-bot/skills-routines-and-automations)).
- Schedules in plain words ("every weekday at 8:00 AM", "every 2 hours"), time zone from Settings ([same page](https://docs.x.ai/grok-bot/skills-routines-and-automations)).
- Email trigger: mail to the Bot's own `mail.grokbot.com` address, optionally only from certain senders or a domain; routines cannot filter by subject; mail that fails authentication does not start a run by default ([Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps); [Give your Bot an email address](https://cursor.com/help/grok-bot/agent-email)). Mail in Ovi's Gmail does not trigger a routine by itself; the Bot would have to poll Gmail on a schedule (no Gmail trigger is listed).
- Webhook: the routine's Webhook section shows "POST to" (URL), "key" (secret) and the ready header. Send an HTTP POST with `Authorization: Bearer <key>` and an optional JSON body; the Bot receives the body with the routine instruction. `200` means accepted and started, not finished ([Skills and routines](https://docs.x.ai/grok-bot/skills-routines-and-automations)). pstack's `/make-bot-ui` skill shows the URL shape `https://api2.cursor.sh/automations/webhook/<id>` and also sends `X-Automation-Key: <key>` ([make-bot-ui SKILL.md](https://github.com/cursor/plugins/blob/main/pstack/skills/make-bot-ui/SKILL.md)).
- Rate limits: all routines together up to 300 runs an hour, each routine up to 200 an hour. Some runs fail on "a limit all Grok Bot routines share, even when your own routines run less than that. This is a known issue that is being fixed." Failed runs are not retried ([same page](https://docs.x.ai/grok-bot/skills-routines-and-automations)).
- Usage: routines spend the weekly usage; "An hourly schedule, a short interval, or a Slack trigger on a busy channel can use a week of usage in a day." Test runs do real work and spend usage ([Routines](https://cursor.com/help/grok-bot/routines)).
- After a long period away, Grok Bot may ask whether to keep routines running and pause them if Ovi does not respond ([Skills and routines](https://docs.x.ai/grok-bot/skills-routines-and-automations)).
- Run history is visible per routine on the phone; on desktop a routine shows Instruction, When to run, Pause, Test, Edit, Delete ([same page](https://docs.x.ai/grok-bot/skills-routines-and-automations)).
- Skills: a reusable instruction set, shared by all Bots; can be taught by demonstration (records the screen for up to ten minutes) ([same page](https://docs.x.ai/grok-bot/skills-routines-and-automations)). pstack is installable as a Grok Bot plugin ([pstack guide part 1](https://x.com/poteto/article/2094457600259842065), 2026-08-31).

## 6. Starting a job on Ovi's machines

Grok Bot has no documented SSH feature and does not run on Ovi's hardware. The documented ways for a Bot to make something happen on forge (Linux) or the M1 MacBook:

1. **Local execution through the desktop app.** "Bots can act on a member's own machine through the desktop app: run commands, read files, and move files between the cloud computer and the local machine." Policy per desktop under Settings, Computer, Your computer: Ask every time (default, the card shows the exact command), Always allow, Never allow ([Security](https://docs.x.ai/grok-bot/security); [Approvals, security, and privacy](https://docs.x.ai/grok-bot/approvals-security-and-privacy)). The docs describe it as "Access to the Mac or Windows computer in front of you" and the FAQ says "A Bot runs a command on your desktop only if you allow it." Whether local execution works from the Linux desktop app, so on forge, is **unverified**: the Linux app exists, but every local-execution passage names Mac and Windows only. Whether the desktop app must be open for the Bot to reach the machine is **unverified** (for phones the docs say the app must be open). A known issue: the Bot may say local tools are off even when the setting allows them ([Troubleshooting](https://docs.x.ai/grok-bot/troubleshooting)).
2. **An HTTPS endpoint on Ovi's machines, reachable from the internet.** The Bot has a terminal and can call any URL, and it can add an internet-reachable MCP server by URL. Ovi already uses this shape: the Telegram gateway on forge is public through Tailscale Funnel (ops wiki, 2026-11-03). The same pattern can expose a "start a worker" endpoint or T3 Code's MCP server. Grok Bot's own advice for private tailnet servers is Tailscale Funnel ([changelog v0.70.2](https://x.ai/changelog/bot), 2026-10-11).
3. **T3 Code's MCP server.** "Agents that T3 Code did not start can work with an environment through its MCP server. They can read projects and threads, start and message threads, and check which providers and models are available. This covers Claude Code or Codex in your own terminal, ChatGPT, and bots that support MCP." "A hosted agent, such as ChatGPT or a bot running in the cloud, must reach the environment from the internet. Use the T3 Connect address. A Tailscale address only works from your own tailnet." Sign-in is OAuth approved with a pairing code; permission modes are Read only (default), Supervised up to Full access; a thread started by the agent cannot run with more permissions than that mode; a sign-in lasts 30 days ([T3 Code, Outside agents](https://github.com/pingdotgg/t3code/blob/main/docs/user/outside-agents.md), main branch). "Any agent that supports remote MCP servers over HTTP with OAuth can connect... Agents without OAuth support cannot connect." (same page). T3 Connect is free for up to 3 machines per account and rides a Cloudflare tunnel started on Ovi's machine; Tailscale HTTPS (`t3 serve --tailscale-serve`) is the alternative route ([T3 Code FAQ](https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md); [Remote access](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md)). Theo showed Grok Bot starting eight threads on different machines through one T3 Code MCP server ([Theo on X](https://x.com/theo/status/2115409288432906341), 2026-10-28). That is a demo, not documentation: whether Grok Bot completes T3 Code's OAuth sign-in as an MCP client is **unverified** (see the OAuth gap in section 4).
4. **Tailscale plugin.** Would let the Bot reach MCP servers on Ovi's tailnet without Funnel, once available on his account (section 4).
5. **Cursor Cloud Agents.** The path Lauren Tan uses: "in Grok Bot you tell your bot to spawn a cloud agent instead of doing the work itself... I think of my bots more as coordinators who manage and supervise cloud agents." ([pstack guide part 1](https://x.com/poteto/article/2094457600259842065), 2026-08-31). This runs on Cursor's cloud, not on Ovi's machines, and the map rules out cloud coding-agent subscriptions (issue #1, decisions of 2026-11-07).

Not found in any source: SSH from the Bot's computer to Ovi's machines (the computer has a terminal, so `ssh` over an internet-reachable address is possible in principle, but Tailscale Funnel carries HTTPS only, so an SSH path would need another exposure). **Unverified.**

## 7. Memory, files and credentials, and what Ovi can see

Memory ([Create and manage Bots](https://docs.x.ai/grok-bot/bots), last updated 2026-10-28; [FAQ](https://docs.x.ai/grok-bot/faq)):

- A Bot keeps "stable preferences, important facts, and summaries from its work": how Ovi likes to work, rules he asks it to keep, facts like name and time zone, and "a dated log of what it has worked on with you".
- "A Bot decides on its own when something is worth keeping. It doesn't ask first." Not every save shows in chat.
- Each Bot has its own memory; a few facts (name, time zone) are shared by all Bots.
- To see it: ask "What do you remember about me?". To correct or remove: tell it in chat. No separate memory viewer is documented. Import Memory brings preferences from another assistant ([Settings and notifications](https://docs.x.ai/grok-bot/settings-and-notifications)).
- The docs warn: "Memory is not a substitute for an authoritative source: keep changing facts in the source system" ([Work with Grok Bot](https://cursor.com/docs/grok-bot/work)).

Files ([Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps); [Files and results](https://docs.x.ai/grok-bot/files-and-results); [Work with Grok Bot](https://cursor.com/docs/grok-bot/work)):

- A shared workspace at `/workspace` on the cloud computer; files, browser state and sign-ins survive updates and recovery; installed packages may not.
- Each Bot has a Library with the pages (reports, dashboards, trackers) it built; pages can be shared. Pages are rolling out gradually.
- Conversations are stored outside the computer and survive a reset.
- Attachments: 25 MB per image, 250 MB per document, 1 GB per video, 20 files per message ([Troubleshooting](https://docs.x.ai/grok-bot/troubleshooting)).
- Files that exist only on Ovi's own machines are not covered by Grok Bot's storage.

Vault and secrets ([Vault and secure sign-in](https://docs.x.ai/grok-bot/vault); [Store secrets securely](https://cursor.com/help/grok-bot/secrets); [Security](https://docs.x.ai/grok-bot/security)):

- Vault holds logins (site, username, password), cards and contact info. Needs Grok Bot 0.75.2 or later. Opened from Settings, Vault, on desktop or phone.
- "A Bot never sees a saved password, card number, or security code. It can see your contact info and which logins you saved." Values are filled into pages by reference.
- API keys and other secrets go through the "secure secret card"; the description is visible to the Bot, the value is not; the value is never shown again, also not in Shell. Saved values are write-only for Ovi too: passwords stay hidden, cards show the last four digits, a secret can only be replaced.
- Vault covers the whole account; an item cannot be limited to one Bot.
- Connected-app OAuth tokens stay on Cursor's backend and are never on the computer. But anything Ovi or a Bot puts on the computer itself (an env file, a CLI login) is available to every Bot on the account.
- A connected password manager (1Password) can be used instead of Vault.
- "Bots act as the signed-in member. A Bot can never hold more access than the person it belongs to." There is no separate machine identity.

## 8. Usage limits of the $100 tier

Two different $100 plans exist, and the docs do not say which one a given customer has:

- **Legacy SuperGrok Plus**, $100 a month, still sold on [x.ai/pricing](https://x.ai/pricing) (fetched 2026-11-07, lists SuperGrok $30, SuperGrok Plus $100, SuperGrok Heavy). Grok Bot access comes by linking the SuperGrok subscription to a Cursor account. Grok Bot then has its own "Weekly usage limit", separate from the Grok app ("two separate meters for two products"), shown in Grok Bot under Settings, Usage & Billing. The plans page ranks it "Generous linked usage, below Heavy". When the weekly grant runs out, extra usage continues as On-demand usage billed through Cursor if on-demand is on, capped by an On-demand monthly limit ([Plans and billing](https://cursor.com/help/grok-bot/plans); [FAQ](https://docs.x.ai/grok-bot/faq)). The 2026-08-26 announcement said "Grok Bot comes with its own usage, separate from your Grok and Cursor plans" ([news](https://x.ai/news/grok-bot-more-plans)).
- **The X Subscription "Super"**, $100 a month ($1000 a year), "15x" included usage against the Plus baseline; Premium $30 is 4x, Ultra $200 is 50x. Grok Bot is included on Premium, Super and Ultra and "draws from that seat's shared weekly usage pool, not a separate additive pool", shared with Cursor and the Grok apps. Beyond the pool, usage is paid from prepaid top-up credits with a monthly cap ([Pricing](https://docs.x.ai/x-subscription/pricing), last updated 2026-10-11; [Usage limits](https://docs.x.ai/x-subscription/usage-limits); [Grok Bot on The X Subscription](https://docs.x.ai/x-subscription/grok-bot), last updated 2026-10-12). Existing SuperGrok plans continue; switching is optional and permanent.

In both cases:

- No absolute number (tokens, hours, runs) is published for a week of usage. "Usage rates vary by product, so different activities can draw different amounts from the pool." ([Usage limits](https://docs.x.ai/x-subscription/usage-limits)).
- The pool resets weekly. Routines, Test runs and `@bot` requests on X all draw from it ([Routines](https://cursor.com/help/grok-bot/routines); [Tag @bot on X](https://docs.x.ai/grok-bot/tag-on-x)).
- A spending cap does not stop a Bot in the middle of a run ([FAQ](https://docs.x.ai/grok-bot/faq)).
- Which plan Ovi pays for, and the current remaining pool, are **unverified**; both are visible in Grok Bot under Settings, Usage & Billing, or on grok.com/dashboard after a switch.

## 9. What Lauren Tan's pstack guides say about the orchestrator role

- Lauren Tan builds Grok Bot at xAI and uses pstack to keep its codebase healthy while "hundreds of PRs a day" land ([pstack guide part 1](https://x.com/poteto/article/2094457600259842065), 2026-08-31).
- In Grok Bot she installs the pstack plugin and types `/poteto-mode`. The difference from Cursor: "in Grok Bot you tell your bot to spawn a cloud agent instead of doing the work itself... it frees up your bot to do other things and keeps its context window clean... I think of my bots more as coordinators who manage and supervise cloud agents." (same guide).
- Verification skills go "inside of Grok Bot routines, or Cursor Automations. Routines and automations let you run things on schedule, or trigger whenever an event happens." (same guide).
- pstack's default panel splits work by model: "code delegates (feature, refactoring, bug fix, perf, hillclimb) go to grok, while the hardest changes, prose, and judgment go to opus 5.5" ([pstack README](https://github.com/cursor/plugins/tree/main/pstack)).
- `/make-bot-ui` builds a page whose buttons wake a Grok Bot through a webhook routine, with the sender key kept on a server and the page exposed on a tailnet ([make-bot-ui SKILL.md](https://github.com/cursor/plugins/blob/main/pstack/skills/make-bot-ui/SKILL.md)).
- Part 2 covers supervising agents, planning and `/how`; it says nothing more about Grok Bot's surfaces or integrations ([pstack guide part 2](https://x.com/poteto/article/2097732320606507506), 2026-09-09).

## 10. Gaps (unverified)

- Which $100 plan Ovi has (legacy SuperGrok Plus linked to Cursor, or The X Subscription Super) and how much of the weekly pool a day of chief work costs.
- Whether local execution works from the Linux desktop app (forge), and whether the desktop app must be running for it.
- Whether Grok Bot can sign in to a URL-added MCP server that uses OAuth, which T3 Code requires.
- Whether the Tailscale plugin is available on Ovi's account (changelog says "Not available yet" for some accounts).
- What the GitHub plugin can write (the only text found is "Manage repos, issues, pull requests, and Actions").
- Whether the Stripe developer plugin gives read access to Ovi's Stripe account data.
- Whether the Basecamp plugin can sign in as Clark (Claude's Basecamp user) rather than Ovi.
- Whether a Bot can SSH into Ovi's machines from its terminal over an exposed address.
- How X Chat and `@bot` on X behave for Ovi's region and account (regional rollout).
- The models behind Grok Bot for a given task (not shown by design).

## 11. Open questions a decision would still face

- Chat surface: the desktop and phone apps are the documented path for one chat on both devices; X Chat is a second option tied to a personal account. Telegram, which Ovi's clients and his Claude bot "Clark" use, is not a Grok Bot surface.
- Inbound channels: Gmail and Calendar are read and written through connectors; Telegram is read only through Ovi's own gateway; Basecamp through the 37signals plugin. Stripe and Vercel visibility is unconfirmed.
- Dispatch: the two documented routes to Ovi's machines both need an internet-reachable endpoint (T3 Connect or Tailscale Funnel), or the Mac desktop app with local execution. Which one is acceptable is a security and operations decision, not a fact question.
- Boundaries: all Bots share one computer, one Vault and one set of connected accounts. Separating "chief" and "worker" access inside Grok Bot is not possible; separation has to live on Ovi's machines (T3 Code permission modes, scoped tokens).
- Cost: routines on short intervals can use a week's pool in a day; the pool size is not published, so the budget question can only be answered by measuring.
- Memory: a Bot saves what it decides to save, and Ovi can only inspect it by asking. The docs themselves say to keep changing facts in the source system (Basecamp), not in Bot memory.

## 12. Sources

xAI and Cursor (Grok Bot):

- [Grok Bot overview](https://docs.x.ai/grok-bot/overview), [FAQ](https://docs.x.ai/grok-bot/faq), [Get started](https://docs.x.ai/grok-bot/get-started), [Teams and enterprises](https://docs.x.ai/grok-bot/teams-and-enterprises), all "Last updated: October 28, 2026"
- [Grok Bot for Mobile](https://docs.x.ai/grok-bot/mobile), [Message and collaborate](https://docs.x.ai/grok-bot/chat-and-collaboration), [Tag @bot on X](https://docs.x.ai/grok-bot/tag-on-x), [Use the computer and apps](https://docs.x.ai/grok-bot/computer-and-apps), [Skills and routines](https://docs.x.ai/grok-bot/skills-routines-and-automations), [Vault and secure sign-in](https://docs.x.ai/grok-bot/vault), [Create and manage Bots](https://docs.x.ai/grok-bot/bots), [Files and results](https://docs.x.ai/grok-bot/files-and-results), [Approvals, security, and privacy](https://docs.x.ai/grok-bot/approvals-security-and-privacy), [Security](https://docs.x.ai/grok-bot/security), [Security FAQ](https://docs.x.ai/grok-bot/security-faq), [Settings and notifications](https://docs.x.ai/grok-bot/settings-and-notifications), [Troubleshooting](https://docs.x.ai/grok-bot/troubleshooting), [How Grok Bot works](https://docs.x.ai/grok-bot/how-grok-bot-works), [Connect to private networks](https://docs.x.ai/grok-bot/private-networks)
- [Grok Bot changelog](https://x.ai/changelog/bot), latest v0.78.1, 2026-10-27 (entries of 2026-10-11 and 2026-10-27 quoted)
- [Pricing](https://docs.x.ai/x-subscription/pricing) (2026-10-11), [Usage limits](https://docs.x.ai/x-subscription/usage-limits), [Grok Bot on The X Subscription](https://docs.x.ai/x-subscription/grok-bot) (2026-10-12), [x.ai/pricing](https://x.ai/pricing)
- [Plans and billing](https://cursor.com/help/grok-bot/plans), [Routines](https://cursor.com/help/grok-bot/routines), [Connect apps](https://cursor.com/help/grok-bot/connect-apps), [Give your Bot an email address](https://cursor.com/help/grok-bot/agent-email), [Store secrets securely](https://cursor.com/help/grok-bot/secrets), [Work with Grok Bot](https://cursor.com/docs/grok-bot/work)
- [Cursor Marketplace](https://cursor.com/marketplace): [Basecamp](https://cursor.com/marketplace/basecamp), [GitHub](https://cursor.com/marketplace/github), [Stripe](https://cursor.com/marketplace/stripe); [Tailscale plugin README](https://github.com/cursor/plugins/blob/main/third_party/tailscale/README.md) and [PR #533](https://github.com/cursor/plugins/pull/533) (2026-10-12); [basecamp/plugins README](https://github.com/basecamp/plugins)
- [Introducing Grok Bot](https://x.ai/news/introducing-grok-bot) (2026-08-11), [Grok Bot is now included with more plans](https://x.ai/news/grok-bot-more-plans) (2026-08-26)
- [Grok connectors](https://docs.x.ai/grok/connectors) (2026-10-10), for the separate grok.com system

pstack and T3 Code:

- [The Complete Guide to pstack Pt. 1](https://x.com/poteto/article/2094457600259842065) (2026-08-31), [Pt. 2](https://x.com/poteto/article/2097732320606507506) (2026-09-09), [pstack README](https://github.com/cursor/plugins/tree/main/pstack), [make-bot-ui SKILL.md](https://github.com/cursor/plugins/blob/main/pstack/skills/make-bot-ui/SKILL.md)
- T3 Code docs, main branch: [Outside agents](https://github.com/pingdotgg/t3code/blob/main/docs/user/outside-agents.md), [Remote access](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md), [FAQ](https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md); [Theo on X](https://x.com/theo/status/2115409288432906341) (2026-10-28)

Local context: [Briefing: agent orchestrator for a software factory](https://app.basecamp.com/6230954/buckets/47866787/documents/10486605588) (Basecamp, version 2, 2026-11-07), issue #1 Notes and Decisions (2026-11-07), ops wiki `wiki/log.md` and `wiki/projects/ai-business-os.md` (2026-11-03 to 2026-11-07).
