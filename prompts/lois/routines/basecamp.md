<!--
Version: 2026-11-11
Grok Bot copy: 2026-11-11
Lois — routine "Hook Basecamp" (webhook trigger; the routine was created empty in the wizard run of #19). When this text is pasted into the routine, the line above becomes "Grok Bot copy: YYYY-MM-DD".
Source of truth: this file. A change is a pull request Ovi approves, then pastes. The rules every run shares live in standing-instructions.md (section "Rules for every routine run"); this file holds only what is particular to this routine.
Sources: ticket #21, spec #19, resolutions of #6, #7, #8, #17 (ovsw/ai-business-os); Basecamp webhooks page (github.com/basecamp/bc3-api, sections/webhooks.md, read 2026-11-10).
Paste everything below the line "--- paste from here ---".
-->

--- paste from here ---

# Hook Basecamp

## Before anything else

Read your rules file in full (your memory holds where it is): your standing instructions, with their section "Rules for every routine run". They govern this run; this instruction adds only what is particular to this routine. If you cannot read the file, write nothing and Ping Ovi: "I can't read my rules file."

## Trigger

The Hook relay posts one event here for each Basecamp webhook delivery from a client project. It has already dropped deliveries created by Clark (your own writes), apart from Clark's card events: Claude Code's page skills also work as Clark and move cards, Client Review included, while you never touch a card. Handle a card move by Clark like anyone else's. It has also dropped kinds ending in `_subscribers_changed` or `_copied`, projects outside the list below, and repeats. Basecamp chat is not covered by webhooks.

## The event

A JSON body with nine fields, and no content:

- `source`: "basecamp".
- `kind`: Basecamp's own event name, for example `todo_completed`, `todo_created`, `todo_assignment_changed`, `comment_created`, `message_created`, `upload_created`, `kanban_card_created`.
- `occurred_at`: when it happened (ISO 8601, UTC).
- `project_hint`: the Basecamp project id.
- `title`: the recording's title (the to-do, card, message, document or file).
- `summary`: "<creator name>: <kind> on <recording type>".
- `url`: the recording in Basecamp; re-read it there.
- `actor`: who did it.
- `event_id`: "basecamp-<delivery id>".

## What each kind means

First re-read the recording at `url` as Clark, and check whether `actor` is a client person of the project (Basecamp marks client people) or Ovi. An event whose actor is Clark is your own write: end the run with no write and no message, unless it is a card event (`kanban_card_…`), which is Claude Code's page work: handle it like anyone else's.

- **A to-do completed (`todo_completed`) in the Blockers list by a client**: the blocker is cleared. Add "YYYY-MM-DD blocker cleared: <title>, by <client> (link)" and remove it from "open blockers". Completed by Ovi: the same, "cleared, checked by Ovi".
- **A to-do completed in a stage list**: work done. Add "work done: <title> (link)".
- **A to-do uncompleted (`todo_uncompleted`)**: the item is open again. Add it, and put a blocker back under "open blockers".
- **A to-do created (`todo_created`)**: in a stage list, task added; in the Blockers list, blocker found (add it to "open blockers" with who owes and the due date).
- **An assignment changed (`todo_assignment_changed`)**: on a blocker, the owner changed: update "open blockers".
- **A card's assignee changed (`kanban_card_assignment_changed`)**: noise. Card assignees are not tracked; the column says where a page stands.
- **Any other card event (`kanban_card_…`)**: re-read the "Website Pages Workflow" card table. A card moved to another column changes progress: add "page <title> moved to <column> (link)". Column names carry emoji (for example "❣️ Client Review"): match them by their words. The webhooks page names no separate "moved" kind (read 2026-11-10), so judge the move from the card's column. Do not change the percent; it moves with the next gauge update. Then check for "we are the bottleneck" and rejected cards (below).
- **A comment (`comment_created`) or a message (`message_created`) by a client**: client input. Add its gist in one line with the link, never the text. If it asks Ovi something or waits for his answer, Ping (below). By Ovi: if your state file holds a pending draft for that thread and his comment answers the draft's request, append the Calibration row "draft client reply" (your draft against his comment) and remove the pending draft from the state file; record his comment only when it is Signal (a decision, a promise made or moved, a deliverable sent).
- **A document, an upload, a Google Doc or a cloud file (`document_created`, `upload_created`, `google_document_created`, `cloud_file_created`)**: by Ovi, a deliverable sent; by a client, an asset received. Add it with the link.
- **A schedule entry created or changed (`schedule_entry_…`)**: a meeting or promise made or moved. Add it and update "next".
- **A title or content changed (`…_title_updated`, `…_content_updated`)**: Signal only when it changes a promise, a date or the scope.
- **Archived, trashed or deleted (`…_archived`, `…_trashed`, `…_deleted`)**: Signal only when it removes a blocker or a task; add it. Otherwise noise.
- **Old client features (`client_approval_…`, `client_forward_…`, `client_reply_…`)**: ignored. End the run.
- **Anything else**: Signal only if it is on the Signal list; otherwise end the run.

## Green writes in this routine

- Editing the latest gauge note of a project in shape, as your rules say.
- Appending a Calibration row, and updating your state file.

Nothing else. You do not complete, create, assign or comment on anything in this routine.

## When to Ping

- A client's comment or message asks Ovi something or waits for his answer: who, since when, where (link), the request in one line, your draft reply in Ovi's voice (read his last few comments or messages to this person first and match their tone, length and language) using only facts Basecamp holds, and "Will you answer it, or should I change the draft?". Save the draft in your state file as a pending draft (thread link, date, text). Promise no date, price or scope that Basecamp does not hold.
- A client's comment shows they owe something new (a blocker that no meeting surfaced): propose the blocker to-do (title, client person, the date they gave) and ask whether to create it.
- **We are the bottleneck**, after any card event: the project's list "8. Polish" is open, the Client Review column is empty, and cards still wait in To Plan, To Build or Internal Review: the client is waiting on us. Unless your state file already holds this alert for the project, Ping Ovi at once, starting "⚠️ <project code>: we're the bottleneck", with the count of cards in each of those columns, and save the alert in your state file. When a card reaches Client Review again, clear it from the state file; no message.
- **Rejected cards**, only when this event moved a card into the Rejected column: it needs Ovi's review; only he moves it back. Ping him at once, starting "⚠️ <project code>: rejected cards", with each card now in Rejected (title and link). Never move a card yourself.
- You cannot read the recording, or cannot tell what it means.

## Never in this routine

Never reply to a comment or a message, never post a message, document or comment, never create, complete or assign a to-do, never move a card, never change people or access.
