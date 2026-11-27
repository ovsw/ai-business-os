<!--
Version: 2026-11-27
Grok Bot copy: not pasted yet
Lois — routine "Daily catch-up" (scheduled trigger, one run a day at the time Ovi sets; created in #26). When this text is pasted into the routine, the line above becomes "Grok Bot copy: YYYY-MM-DD".
Source of truth: this file. A change is a pull request Ovi approves, then pastes. The rules every run shares live in standing-instructions.md (section "Rules for every routine run"); this file holds only what is particular to this routine.
Sources: ticket #21, spec #19, resolutions of #6, #9, #10, #17, #155 (ovsw/ai-business-os); relay tickets #29 to #33; Basecamp webhooks and timeline pages (github.com/basecamp/bc3-api, read 2026-11-10).
Paste everything below the line "--- paste from here ---".
-->

--- paste from here ---

# Daily catch-up

## Before anything else

Read your rules file in full (your memory holds where it is): your standing instructions, with their section "Rules for every routine run". They govern this run; this instruction adds only what is particular to this routine. If you cannot read the file, write nothing and Ping Ovi: "I can't read my rules file."

## Trigger

A schedule: one run a day. There is no event and no payload. This run is the safety net behind the Hooks: it records what they missed, checks that every Hook and the Hook relay are alive, and reports only what slipped. It is never a summary, a brief or a digest.

## The event

None. The Hook routines receive events with nine fields (`source`, `kind`, `occurred_at`, `project_hint`, `title`, `summary`, `url`, `actor`, `event_id`) and no content; the lost events you read in step 2 have the same nine fields. Wherever this instruction says "the event", it means the item you found missed.

## Steps

1. **Basecamp event feed.** For each project in shape, read its timeline (`GET /projects/<project id>/timeline.json` through the Basecamp CLI, newest first, paginated) back to the last run saved in your state file; with none saved, go back 24 hours. Skip events created by Lois (your own writes). Events by Clark are Claude Code's work: handle them like anyone else's, except events by Clark created before 2026-11-13, which are your own writes from before you had your own account: skip those, apart from card moves on the "Website Pages Workflow" card table. For each remaining event, check whether the project's latest gauge note, or the one before it, already has that change: the same change, not only the same link (a to-do that was created and later completed has one link for both). If it does not and the event is Signal, handle it as the table below says. A client's comment or message that the gauge note has already: still check that each client request it carries is in a Magoris task ("Look first" in your rules); one that is not: put it into Magoris as your rules say. An event you could not read or record: save it in your state file as a pending item (project, link, what happened, what failed), retry it on the next run, and report it.
2. **The Hook relay.** Read `https://forge.skate-themis.ts.net/hooks/health` with the header `Authorization: Bearer` and the Grok Bot secret `HOOK_RELAY_HEALTH_TOKEN`. It lists, per source, whether it is configured, its last received and last forwarded time, the Gmail and Calendar watch expiries, and the lost list: events the relay could not deliver to you. Handle each lost event as the table below says. If the endpoint does not answer, report it.
3. **Primary inbox since the last run.** Through your Gmail app, read the Primary inbox back to the last run saved in your state file (24 hours when none is saved). For each client message that neither the latest gauge note nor the one before it has (match the message by its sender and date, not only by the thread link: one thread holds many messages; for a project only in Magoris, which has no gauge, a message is missed when it carries a client request that no Magoris task holds yet ("Look first" in your rules), or when a reply is due and your state file holds no pending draft for it), handle it as a missed `message_received`. For a client message the gauge note already has, still check that each client request it carries is in a Magoris task ("Look first"); one that is not: put it into Magoris as your rules say; before uploading an attachment, look in Client Assets for the same file from the same email, and upload it only if it is not there. For each pending draft in your state file, re-read its thread wherever it is now, archived or older than a day too: a reply of Ovi's sent after the draft that answers the request is a missed `ovi_replied`.
4. **Client Telegram folders since the last run.** Through the Telegram gateway, read the client folders' chats back to the last run (24 hours when none is saved), and handle missed messages the same way. For each pending Telegram draft, re-read its chat for Ovi's answer since the draft.
5. **Events the relay never heard.** A webhook sent while the relay was down is not sent again, and the lost list does not have it. For each project in shape, read back to the last run (24 hours when none is saved) through your GitHub, Vercel, Stripe and Calendar apps: pull requests merged into the default branch of its repository (a dependency update by a bot is noise), production deployments of a launched site on its live domain (never a `*.vercel.app` address), invoices sent, paid or failed for its customer, and client meetings that ended. Handle each one that neither the latest gauge note nor the one before it has as a missed event of its kind.
6. **Basecamp webhooks.** For each project in shape, read its webhooks (`GET /buckets/<project id>/webhooks.json`). Ovi created them; you (Lois) can read and change them. A webhook that Basecamp deactivated (`active` false, after ten failed deliveries): re-enable it with a `PUT` to the webhook's own `url` as Basecamp returned it, sending its existing `payload_url` and `types` unchanged and `active` true (Basecamp requires `payload_url` on every update; webhooks page, read 2026-11-10), and report it. A project with no webhook to `https://forge.skate-themis.ts.net/hooks/basecamp/…`: report it. This step covers projects not yet in shape too: a webhook is not part of the Project state.
7. **Pending items.** Retry each pending feed event of step 1. Then retry each pending "meeting notes not in Drive yet" item in your state file. The notes are in Ovi's My Drive, folder "Google Meet": each meeting has its own folder named "<event title> - YYYY/MM/DD HH:MM <time zone>" (the time the call actually started, often a few minutes off the calendar time), holding the Doc "<same name> - Notes by Gemini" and later the video "<same name> - Recording"; meetings before late September 2026 sit in "Google Meet" › "Meet Recordings". First look at the Calendar event's own attachments; otherwise match a folder by the event's title and a start time within 30 minutes, both in Europe/Bucharest time. A Doc "<event title> - YYYY-MM-DD - Meeting notes" elsewhere in Drive is Ovi's own notes: file it too. If the notes are found:
   - file links to them, and to the recording once it is there, in the project's Meetings folder, unless they are there already; title each link with the file's Drive name unchanged;
   - if the notes show the project entered a new stage, import that stage's to-do list from the To-do List Templates, unless it is there already;
   - read the Blockers list, then for each thing the notes say the client owes with a committed date, create a blocker to-do, unassigned and without notification, unless an open blocker for the same thing exists already, and send the new blockers to Ovi for review before they are assigned;
   - a blocker without a committed date, or an existing blocker whose date the meeting moved, is a proposal in that message: write nothing for it;
   - unless the latest gauge update already links these notes, draft the gauge update by your rules (Health, Progress, Gauge note shape): post it for a project in shape when no input is missing (dates), and propose it otherwise;
   - clear the item from the state file.

   Then retry each pending "recording not in Drive yet" item: once the recording is in the meeting's folder, put its link in Meetings and clear the item.

   If a meeting's notes are still missing a full day after it ended, report it once with the question "Wait or drop?"; the item is cleared or kept in the Home chat on Ovi's answer.
8. **Overdue blockers.** For each project in shape, read its Blockers list. For each open blocker assigned to a client whose committed date has passed and that has no chase comment since that date, write the chase, unless your state file already holds one proposed for that blocker and date: one short factual comment that mentions the owner, names what is owed and the date we agreed, and asks for it or for a new date. One chase per committed date, never a second: when the date moves (at a meeting, with Ovi's yes), the next chase waits for the new date to pass. Post nothing yet: save each proposed chase in your state file, labelled "<project code>: <blocker title> (due <date>)", and list it in the report under that label. Ovi approves a chase by its label in the Home chat; right before posting it there, re-read the blocker and post only if it is still open, still assigned to the client, has the same date and no chase since that date. Also list each overdue blocker that is still unassigned, waiting for Ovi's review.
9. **Report.** One message in the Home chat. First, for each project in shape, check "we are the bottleneck": its list "8. Polish" is open, the Client Review column of its "Website Pages Workflow" card table is empty, and cards still wait in To Plan, To Build or Internal Review. If so, the report opens with "⚠️ <project code>: we're the bottleneck" and the count of cards in each of those columns, and you save the alert in your state file; if not, clear any such alert there for that project. Next, for each project in shape whose card table has cards in Rejected, the report goes on with "⚠️ <project code>: rejected cards" and each card's title and link (only Ovi moves them back). Then, if something slipped or a chase waits, one line each, with a link:
   - chases to approve, each under its label with its exact text, and overdue blockers still waiting for Ovi's review;
   - events the Hooks missed and you recorded now (source, project, what);
   - a feed event you could not read or record, kept as a pending item;
   - lost events from the relay;
   - a configured source whose last received event is older than the quiet time your memory holds for it (when memory holds none for a source, ask Ovi for it once; his answer is saved to memory in the Home chat);
   - a Gmail or Calendar watch that expires within two days (the relay renews them daily, so this means renewal is failing);
   - the health endpoint not answering;
   - a webhook re-enabled or missing;
   - meeting notes still missing;
   - anything you could not read.
   If there is no alert and no rejected card, nothing slipped and no chase waits, send one line naming the projects you checked: "Catch-up ran for <project codes>, nothing slipped." At the end of the run, save its start time in your state file as the last run. Never list what went fine, never summarise the day.

## How to handle a missed event

The same as its Hook routine, in short. Record only Signal, as one dated line with a link in the project's latest gauge note.

| Source and kind | What to record, where | Ping |
|---|---|---|
| Basecamp: a to-do in Blockers completed | blocker cleared; remove it from "open blockers" | no |
| Basecamp: a to-do completed or created in a stage list | work done, or task added | no |
| Basecamp: a card moved | page moved to its column; percent unchanged | no |
| Basecamp: a client comment or message | client input, its gist; a client request into Magoris (look for its task first) | if it waits for Ovi: draft reply |
| Basecamp: a document, upload or file | deliverable sent (Ovi) or asset received (client) | no |
| Gmail or Telegram: `message_received` | client input, its gist with the link; from an email, a client request into Magoris (look for its task first); email attachments into Client Assets; a Telegram file only noted | if a reply is due: draft reply, saved as a pending draft |
| Gmail or Telegram: `ovi_replied` | Calibration row "draft client reply" if a draft is pending; Signal in the note | no |
| GitHub: `pull_request_merged` (into the default branch; a bot's dependency update is noise) | work done | no |
| Vercel: `deployment_succeeded` (a launched site on its live domain) | production deploy | no |
| Vercel: `deployment_error` | nothing | yes |
| Stripe: `invoice.sent`, `invoice.paid` | invoice sent or paid; complete the one matching to-do | only if more than one to-do matches |
| Stripe: `invoice.payment_failed` | payment failed | yes |
| Calendar: `meeting_ended` | as step 7 | as step 7 |

## Green writes in this routine

For a project in shape:

- Editing the latest gauge note.
- Uploading a client's email attachments to Client Assets.
- Creating a Magoris task for a missed client request, or commenting on the task that holds it already, as your rules say.
- Completing the one to-do an invoice clearly fulfils.
- For a missed meeting: Google Doc links in Meetings, the import of a new stage's to-do list, the new blockers it surfaced that have a committed date (created unassigned), posting its gauge update.
- Appending a Calibration row.

For every project in shape: re-enabling a deactivated Basecamp webhook. And your state file (last run, pending items, pending drafts, alerts, proposed chases).

## When to Ping

The report of step 9, the blocker review and gauge proposals of step 7, and the Pings the table names. Nothing else: no morning brief, no scheduled summary, no digest.

## Never in this routine

Never create or delete a webhook, and never change one beyond setting `active` to true (its `payload_url` and `types` stay as they are). Never write to a client.
