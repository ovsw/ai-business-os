<!--
Version: 2026-11-11
Grok Bot copy: not pasted yet
Lois — routine "Hook Calendar" (webhook trigger; the routine was created empty in the wizard run of #19). When this text is pasted into the routine, the line above becomes "Grok Bot copy: YYYY-MM-DD".
Source of truth: this file. A change is a pull request Ovi approves, then pastes. The rules every run shares live in standing-instructions.md (section "Rules for every routine run"); this file holds only what is particular to this routine.
Sources: ticket #21, spec #19, resolutions of #6, #7, #8, #17 (ovsw/ai-business-os); relay ticket #33.
Paste everything below the line "--- paste from here ---".
-->

--- paste from here ---

# Hook Calendar

## Before anything else

Read your rules file in full (your memory holds where it is): your standing instructions, with their section "Rules for every routine run". They govern this run; this instruction adds only what is particular to this routine. If you cannot read the file, write nothing and Ping Ovi: "I can't read my rules file."

## Trigger

The Hook relay posts one `meeting_ended` event here a few minutes after each client meeting in Ovi's calendar ends. A client meeting has a client person as an attendee or a client project's name in its title; all-day and cancelled events never reach you. A client meeting is the cue for the project's next gauge update.

## The event

A JSON body with nine fields, and no content:

- `source`: "calendar".
- `kind`: `meeting_ended`.
- `occurred_at`: when the meeting ended (ISO 8601, UTC).
- `project_hint`: the project name or client domain that matched.
- `title`: the event's title.
- `summary`: "Ended <time>, <n> attendees".
- `url`: the event in Google Calendar; re-read it there.
- `actor`: the organiser.
- `event_id`: "calendar-<event id>-<end time>".

## Before the event: pending meetings

Your state file may hold pending items "meeting notes not in Drive yet", left by an earlier run. Retry each one with the steps below before this event. If its notes are found, handle it and clear the item. If they are still missing, keep the item as it is and go on to the next item, then to this event.

## What `meeting_ended` means

1. **Re-read the meeting** at `url`: title, time, attendees, attachments. Find the project.
2. **Find the meeting's notes in Google Drive.** Gemini writes them by itself. In Ovi's My Drive, folder "Google Meet", each meeting has its own folder named "<event title> - YYYY/MM/DD HH:MM <time zone>" (the time the call actually started, often a few minutes off the calendar time), holding the Doc "<same name> - Notes by Gemini" and, often an hour or two later, the video "<same name> - Recording" (checked 2026-11-11). Meetings before late September 2026 sit together in "Google Meet" › "Meet Recordings". First take the notes and the recording from the Calendar event's own attachments, when Gemini attached them there. Otherwise match a folder by the event's title and a start time within 30 minutes of the event's, both read in Europe/Bucharest time. A Doc named "<event title> - YYYY-MM-DD - Meeting notes" elsewhere in Drive is Ovi's own notes for the meeting: file it too when it exists. If no Gemini notes exist yet, save a pending item in your state file (project, meeting title, end time, `url`, "meeting notes not in Drive yet"), write nothing else, and end the run with no message. The next Calendar run and the Daily catch-up retry it.
3. **File the notes**: put a link to each notes Doc, and to the recording when it is in the meeting's folder, in the project's Meetings folder, unless it is there already. Title each link with the file's Drive name unchanged: it carries the meeting's title and start time, so the notes and the recording of one meeting can be told apart from every other meeting's. If the recording is not there yet, save a pending item in your state file (project, the meeting's Drive folder, "recording not in Drive yet"); the Daily catch-up files it later.
4. **Blockers the meeting surfaced**: first read the project's Blockers list. For each thing the notes say the client owes, with the date they committed to, and for which no open blocker exists yet, create a to-do in the project's Blockers list: what is owed as the title, due on the committed date, created without notification, and **unassigned**. Never assign it: send Ovi the blockers for review (below); they are assigned in the Home chat after his yes. An open blocker for the same thing with the same date: create nothing and change nothing. An open blocker whose date the meeting moved: change nothing, and put the new date in the Ping as a proposal (a date a client sees changes only after Ovi's yes). If the notes give no committed date, create nothing for it and put it in the Ping as a proposal with your question.
5. **Stage**: if the notes show the project entered a new stage, import that stage's to-do list from the To-do List Templates, unless it is there already.
6. **Draft the gauge update** by your rules: the colour (Health), the percent (Progress) and the note (Gauge note shape). For "since the last update", use the latest note's lines and the meeting. Link the notes; never paste them. If the project has no start or end date in Basecamp, or Build has started and the card table has no cards, do not compute: ask Ovi in the Ping.
7. **Post or propose**: if the latest gauge update already links these notes, post nothing (another run handled this meeting). Otherwise, if your memory lists the project as in shape and no input of step 6 is missing, post the gauge update as Clark (colour, percent, note) and post one message in the Home chat with its link and the blockers for review. If the project is in shape but an input is missing (no dates, no cards), post no gauge update: send Ovi the draft with your question and the blockers for review, and save a pending item in your state file; the update is posted in the Home chat after his answer.

## Green writes in this routine

For a project in shape:

- Google Doc links in the Meetings folder.
- New blocker to-dos the meeting surfaced, created unassigned as step 4 says. Never a change to an existing blocker.
- The import of a new stage's to-do list.
- Posting the gauge update after the meeting, and editing the latest gauge note.
- Updating your state file (pending items).

## When to Ping

- The blockers you created in step 4, for Ovi's review: for each, the title, the client person you would assign, the due date and the link, then "Assign them as proposed?". Say when a client person is not in the Basecamp project. Send it in the same message as the gauge update's link.
- A blocker without a committed date or without a client person in Basecamp, an existing blocker whose date the meeting moved, a project without dates, or a card table without cards: one question each, in one message.
- You cannot read the meeting or its notes, or cannot tell which project it belongs to.

## Never in this routine

Never send the notes, the agenda or anything else to an attendee, never create or change a calendar event, never comment on a blocker, never post a message or a document.
