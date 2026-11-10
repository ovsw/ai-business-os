# Lois's prompts

The texts that make Lois, the Chief, in Grok Bot. This folder is the Source of truth for them (spec #19). A change is a pull request Ovi approves; Ovi then pastes the new text into Grok Bot, and the file's line "Grok Bot copy: not pasted yet" becomes "Grok Bot copy: YYYY-MM-DD". No agent edits its own rules.

| File | Goes into | Grok Bot copy |
|---|---|---|
| [standing-instructions.md](standing-instructions.md) | the Bot Lois, Instructions | not pasted yet |
| [routines/basecamp.md](routines/basecamp.md) | routine "Hook Basecamp" | not pasted yet |
| [routines/gmail.md](routines/gmail.md) | routine "Hook Gmail" | not pasted yet |
| [routines/telegram.md](routines/telegram.md) | routine "Hook Telegram" | not pasted yet |
| [routines/github.md](routines/github.md) | routine "Hook GitHub" | not pasted yet |
| [routines/vercel.md](routines/vercel.md) | routine "Hook Vercel" | not pasted yet |
| [routines/stripe.md](routines/stripe.md) | routine "Hook Stripe" | not pasted yet |
| [routines/calendar.md](routines/calendar.md) | routine "Hook Calendar" | not pasted yet |
| [routines/daily-catch-up.md](routines/daily-catch-up.md) | routine "Daily catch-up" (scheduled) | not pasted yet |

Paste everything below the line `--- paste from here ---` of a file.

**Why each routine repeats the rules.** A routine run starts from its own instruction, the event and Lois's saved memory, never the Home chat (#17, tested 2026-11-09). Whether it also sees the Bot's standing instructions was not tested, so each routine file stands alone. Its section "Rules for every run" is the same text in all eight files: change it in all eight.

**Ovi's steps** (the wizard, pasting, the live checks): the section "Before implementation starts: the wizard" of [#19](https://github.com/ovsw/ai-business-os/issues/19), then [#28](https://github.com/ovsw/ai-business-os/issues/28) and [#26](https://github.com/ovsw/ai-business-os/issues/26).

## Open questions for Ovi

None of ticket #21, spec #19 or the resolutions of #6, #7, #8, #9, #10 and #17 answers these. Until each is answered, the routine named asks Ovi in a Ping (or does the safe thing written beside it).

1. **"Ask first" rule against meeting blockers.** The rule "creating or assigning anything to a client person" (#28 step 2) matches the blockers the Calendar routine creates and assigns to the client while nobody is there, and an approval in a routine run expires after about 30 minutes. Add an exception for blockers from a meeting, or turn them into Pings? (The rule "posting to a client-visible Basecamp item" was removed by Ovi on 2026-11-10, so filing in Client Assets and Meetings links are no longer blocked.)
2. **Client Assets and Meetings are client-visible folders.** Ticket #21 has Lois file attachments and notes there; #8 calls every client-visible write other than gauge updates and chases Yellow. The instructions treat them as Green internal records. Right?
3. **Who chases overdue blockers?** The rules allow a routine factual chase (Green), but no routine looks for overdue blockers, so today a chase happens only from the Home chat. Should the Daily catch-up do it?
4. **Mail and Telegram from people outside the client projects** (contractors, leads, bookings, offers): what should Lois do with them? Gmail and Telegram ask Ovi each time, unless memory holds his answer for that sender or chat.
5. **Files a client sends in Telegram.** The gateway sees a file but cannot download it (its read tools, checked 2026-11-10). How should such a file reach Client Assets? Telegram notes it and asks.
6. **Where meeting notes live in Drive** and how they are named. Calendar looks for a Doc attached to the event or named after the meeting.
7. **Percent from the card table**, between 35 and 90: the exact rule, and the percent for the stages #6 gives no number (Discovery, Sales, Onboarding, Polish, Testimonial, Support). Calendar uses 35 + 55 × (cards in Accepted ÷ all page cards) and asks for the rest.
8. **A blocker without a Basecamp client person or without a committed date.** #6 says "Clients not in Basecamp: Ovi's naming + email, as before". Calendar proposes such blockers instead of creating them.
9. **Lois's read access** to GitHub (private client repositories), the Vercel dashboard, Google Calendar and Drive, Gmail, and the Telegram gateway. #28 and #26 set up the Basecamp CLI and Sheets only. Which Grok Bot apps or keys? A routine that cannot re-read writes nothing and Pings.
10. **The relay's health token for Lois.** The Daily catch-up reads the relay's health endpoint with a Grok Bot secret named `HOOK_RELAY_HEALTH_TOKEN`. No step in #26 stores it.
11. **A quiet day** (#26 leaves it to Ovi): one line "nothing slipped", or no message? The Daily catch-up sends no message.
12. **How long each source may stay quiet** before the Daily catch-up reports it. It asks Ovi once per source and saves the answer in memory.
13. **Client questions in Basecamp comments.** Basecamp Pings a draft reply, like email. Should those drafts also get a Calibration row "draft client reply"? Today they get none.
14. **Events for a project whose first gauge update waits for Ovi.** Each routine Pings such an event in one line, so it can go into the proposal. Fine, or too noisy?
