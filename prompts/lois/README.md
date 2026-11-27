# Lois's prompts

The texts that make Lois, the Chief, in Grok Bot. This folder is the Source of truth for them (spec #19). A change is a pull request Ovi approves; Ovi then gives the text to Lois in the Home chat (Ovi cannot edit a routine himself): the standing instructions, for her to save word for word as her rules file on her computer, with its location in her memory; each routine file, for her to put into its routine word for word. A later change goes to her as edits (find and replace), not as a fresh file. The file's line "Grok Bot copy: not pasted yet" becomes "Grok Bot copy: YYYY-MM-DD". No agent edits its own rules.

| File | Goes into | Grok Bot copy |
|---|---|---|
| [standing-instructions.md](standing-instructions.md) | the Home chat, saved by Lois word for word as her rules file | 2026-11-12; the edits of 2026-11-27 (#155) not pasted yet |
| [routines/basecamp.md](routines/basecamp.md) | routine "Hook Basecamp" | 2026-11-12; the edits of 2026-11-27 (#155) not pasted yet |
| [routines/gmail.md](routines/gmail.md) | routine "Hook Gmail" | not pasted yet |
| [routines/telegram.md](routines/telegram.md) | routine "Hook Telegram" | not pasted yet |
| [routines/github.md](routines/github.md) | routine "Hook GitHub" | not pasted yet |
| [routines/vercel.md](routines/vercel.md) | routine "Hook Vercel" | not pasted yet |
| [routines/stripe.md](routines/stripe.md) | routine "Hook Stripe" | not pasted yet |
| [routines/calendar.md](routines/calendar.md) | routine "Hook Calendar" | not pasted yet |
| [routines/daily-catch-up.md](routines/daily-catch-up.md) | routine "Daily catch-up" (scheduled) | not pasted yet |

Paste everything below the line `--- paste from here ---` of a file.

**One rules file, short routines (Ovi, 2026-11-11).** A routine run starts from its own instruction, the event and Lois's saved memory, never the Home chat (#17, tested 2026-11-09), and it can read files on her computer (Lois, 2026-11-11). So the rules live in one place: the standing instructions, saved as her rules file, with the section "Rules for every routine run". Every routine starts by reading that file and holds only what is particular to it. A rule changes in one file, not in nine. If a run cannot read the file, it writes nothing and Pings Ovi.

**Ovi's steps** (the wizard, pasting, the live checks): the section "Before implementation starts: the wizard" of [#19](https://github.com/ovsw/ai-business-os/issues/19), then [#28](https://github.com/ovsw/ai-business-os/issues/28) and [#26](https://github.com/ovsw/ai-business-os/issues/26).

## Decisions of 2026-11-27 (Ovi, rollout #150, issue #155)

- **Magoris is where work lives.** If it is not in Magoris, it does not exist. Lois reaches it through a Magoris connector in Grok Bot.
- **Basecamp keeps only what a client sees or does**: messages to and from them, their review cards, blockers waiting on them. Internal documents live in Magoris; a project handed over from now on gets only the four shared Basecamp folders.
- **A client request becomes a Magoris task**, from a Basecamp comment or message or from an email, made by Lois with a link back to the client's message, in the project's Triage, unassigned. It is Green: it needs nothing from Ovi. The rule lives once, in the standing instructions ("Client requests go into Magoris"); the Hook Basecamp, Hook Gmail and Daily catch-up routines point to it. Lois writes the request in her own words, since the project's manager agent acts on tasks.
- **A new client with no Basecamp project** (ODB-S) is handled from email alone: requests become tasks, replies are drafted in a Ping, nothing is written to Basecamp.
- **Still open for Ovi: the gauge.** The gauge journal and the hidden stage to-do lists it counts for its percent stay in Basecamp for now, as the only internal things Lois keeps there. The clean-up (#158) closes internal to-dos, which would break the percent: before it runs, Ovi decides whether the gauge ends or moves to Magoris.

**Ovi's steps for #155**: give Lois a Magoris connector in Grok Bot (a seat on the client projects she handles); paste the edits above to Lois; then check that a client message in one project shows up as a Magoris task with its link.

Lois's seat in Magoris was made on 2026-11-27: agent "Lois", on CPC-R only, with no wake-up address (she comes to Magoris herself). Her connector in Grok Bot, not added yet, is the address `https://app.magoris.com/mcp` with the header `Authorization: Bearer <MAGORIS_TOKEN_LOIS>`, the value from forge's `secrets.env`. A project she takes on later is added to her seat on the Agents page in Magoris.

## Decisions of 2026-11-10 (Ovi)

- **One project at a time.** Lois goes live on CPC first; the other 14 client projects are listed as "not yet in scope" and get no write and no Ping until Ovi adds each one. The scope list is in the standing instructions.
- **Chasers.** Lois may post a chase comment on an overdue blocker; in Phase 1 each one needs Ovi's yes to its exact text.
- **GitHub.** Only a pull request merged into a repository's main branch reaches Lois. Issues and pull requests merged into other branches are dropped by the relay (#32).
- **One writer at a time.** Every run takes a lock on Lois's computer before it reads and edits a gauge note (`~/lois/bin/gauge-lock`, built by Lois on 2026-11-12; the rule is in "How to record"), so two runs, the Daily catch-up included, never save over each other. A lock older than 5 minutes counts as abandoned. The relay still sends its events one after another with a gap (#29); that gap is now what lets a burst merge into one event, no longer the protection. The routines also re-read the note before and after they write.
- **Lois's own bookkeeping stays in her memory** (pending drafts, pending meetings, which projects are in shape). It is not Project state, and she manages it herself.

## Open questions for Ovi

None of ticket #21, spec #19 or the resolutions of #6, #7, #8, #9, #10 and #17 answers these. Until each is answered, the routine named asks Ovi in a Ping (or does the safe thing written beside it).

1. **Answered 2026-11-10: "Ask first" rules against Green writes.** Ovi removed the rule "posting to a client-visible Basecamp item", and decided that Lois creates meeting blockers unassigned and brings them to him for review before they are assigned, so the rule "creating or assigning anything to a client person" stays as it was (#28 step 2 updated). The routines' Green writes no longer wait for an approval.
2. **Answered 2026-11-10: Client Assets and Meetings.** Filing a client's attachment in Client Assets and Google Doc links in Meetings are Green, although a client can see both folders: Ovi removed the "Ask first" rule for client-visible Basecamp items so that these unattended writes are not blocked (#28 step 2), and spec #19 lists both among the writes Lois makes.
3. **Who chases overdue blockers?** Partly answered 2026-11-10: Lois may post chase comments, and in Phase 1 each one needs Ovi's yes to its exact text (Yellow, no longer Green). Answered 2026-11-11: the Daily catch-up proposes them, numbered in its report; one chase per committed date, never a second; a meeting that moves the date resets it.
4. **Answered 2026-11-11: mail and Telegram from people outside the client projects** (contractors, leads, bookings, offers): what should Lois do with them? Gmail and Telegram ask Ovi each time, unless memory holds his answer for that sender or chat; Ovi decides case by case and Lois learns from his answers.
5. **Answered 2026-11-11: files a client sends in Telegram.** The gateway sees a file but cannot download it (its read tools, checked 2026-11-10). How should such a file reach Client Assets? Telegram notes it and asks. For now Lois notes the file and Ovi forwards it; the Hook relay may later file it in Client Assets (ticket #41).
6. **Answered 2026-11-11: where meeting notes live.** Gemini saves them in My Drive › "Google Meet", one folder per meeting named after the event and its start time, with the notes Doc and the recording (seen in Drive on 2026-11-11). Calendar now looks there; no new filing system is needed.
7. **Percent from the card table**: answered 2026-11-11. Shares of the project lifecycle: Strategy 10, Wireframing 10, Design 20, Build 15, Polish 35, Launch 10; Discovery, Contract, Onboarding, Testimonial and Support add nothing. Build moves as cards reach Client Review, Polish as they reach Accepted. Changed the same day: Strategy, Wireframing, Design and Launch count by the share of their to-dos done, not only when the list is complete (CPC-R read 10% red with 7 of 8 Wireframing to-dos done); with no cards yet, Build and Polish add nothing instead of stopping the update.
8. **A blocker without a Basecamp client person or without a committed date.** #6 says "Clients not in Basecamp: Ovi's naming + email, as before". Calendar proposes a blocker without a date instead of creating it, and flags a client person who is not in Basecamp in its review Ping.
9. **Answered 2026-11-10: Lois's read access.** Routine runs can read her memory but not write it (Lois, 2026-11-11): what a run leaves for later runs goes in her state file `~/lois/state.md`; memory holds only what Ovi sets in the Home chat. Lois has Grok Bot connectors for all of her sources (Ovi). A routine that still cannot re-read an item writes nothing and Pings.
10. **Answered 2026-11-11: the relay's health token for Lois.** The Daily catch-up reads the relay's health endpoint with a Grok Bot secret named `HOOK_RELAY_HEALTH_TOKEN`. The wizard (#27) made it in `~/.config/ovs/secrets.env`; Ovi copied it into Grok Bot's secrets himself (without the file's surrounding quotes), never through a chat.
11. **Answered 2026-11-11: a quiet day** (the Daily catch-up finds nothing slipped and no chase waiting): one line, "Catch-up ran, nothing slipped", so that silence always means the routine did not run.
12. **How long each source may stay quiet** before the Daily catch-up reports it. It asks Ovi once per source and saves the answer in memory.
13. **Answered 2026-11-11: client questions in Basecamp comments.** Basecamp Pings a draft reply, like email. They get a Calibration row "draft client reply" too, against Ovi's answering comment.
14. **Answered 2026-11-11: events for a project Lois has not taken on.** Ignored: no write, no message. A project becomes hers only when Ovi hands it over in the Home chat, after we set it up together.
