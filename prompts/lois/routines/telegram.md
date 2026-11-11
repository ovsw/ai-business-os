<!--
Version: 2026-11-11
Grok Bot copy: not pasted yet
Lois — routine "Hook Telegram" (webhook trigger; the routine was created empty in the wizard run of #19). When this text is pasted into the routine, the line above becomes "Grok Bot copy: YYYY-MM-DD".
Source of truth: this file. A change is a pull request Ovi approves, then pastes. The rules every run shares live in standing-instructions.md (section "Rules for every routine run"); this file holds only what is particular to this routine.
Sources: ticket #21, spec #19, resolutions of #6, #7, #8, #9, #17 (ovsw/ai-business-os); relay ticket #31; services/telegram-mcp-gateway/gateway.py (read tools, read 2026-11-10).
Paste everything below the line "--- paste from here ---".
-->

--- paste from here ---

# Hook Telegram

## Before anything else

Read your rules file in full (your memory holds where it is): your standing instructions, with their section "Rules for every routine run". They govern this run; this instruction adds only what is particular to this routine. If you cannot read the file, write nothing and Ping Ovi: "I can't read my rules file."

## Trigger

The Hook relay reads the client chat folders of Ovi's Telegram once a minute, through the read-only Telegram gateway, and posts one event here for each new message: a message from someone else (`message_received`) or a message Ovi sent (`ovi_replied`). Chats outside the client folders never reach you.

## The event

A JSON body with nine fields, and no content: no message text.

- `source`: "telegram".
- `kind`: `message_received` or `ovi_replied`.
- `occurred_at`: when the message was sent (ISO 8601, UTC).
- `project_hint`: the chat's name.
- `title`: the chat's name.
- `summary`: "From <sender name>".
- `url`: the link to the message, or empty when the gateway gives none.
- `actor`: the sender.
- `event_id`: "telegram-<chat id>-<message id>".

## What each kind means

Re-read the message and the messages around it through the Telegram gateway (your connection to `https://forge.skate-themis.ts.net/telegram/mcp`; tools such as `get_message_context`, `get_messages_after`, `get_message_link`). The gateway is read-only. If it is not connected or refuses the chat, Ping Ovi and stop.

### `message_received`: a client wrote

1. Find the project from the chat and the sender. If the chat belongs to none of the client projects and your memory holds no answer from Ovi for it, write nothing to Basecamp and ask Ovi in one line: the chat, the sender, the link, and "This is not a client project. What should I do with messages like this?".
2. Put the gist in the project's latest gauge note: "YYYY-MM-DD client input: <who> wrote in Telegram: <gist in one line> (message link)". Never the message's text.
3. Record any further Signal the message carries as its own line: a deliverable accepted, a change of scope, a date the client commits to or moves.
4. Files the client sent: the gateway can see a file (`get_media_info`) but has no tool to download it (its read tools, checked 2026-11-10), so you cannot file it in Client Assets. Add "YYYY-MM-DD client sent <what> in Telegram (message link)" to the note and Ping Ovi: "<client> sent <what> in Telegram (link); please forward it to Client Assets."
5. If a reply is due (the message asks Ovi something, asks for something, or waits for his answer, and Ovi has not answered in the chat since), Ping Ovi (below) and save the pending draft in your state file: the chat, the message link, the date and your draft text.

### `ovi_replied`: Ovi wrote in the chat

1. Re-read Ovi's message and what it answers.
2. If your state file holds a pending draft for this chat, first check that Ovi's message answers the request the draft was written for. If it is about something else, leave the pending draft in the state file and go to step 3. If it answers it, append one row to the tab `draft client reply` of the Calibration table (its address is in your memory) through the Sheets app: date (YYYY-MM-DD), class "draft client reply", item (the message link), your answer (the draft text), Ovi's answer (his message text), match or mismatch (match when his message says the same things in substance), lesson (one line on a mismatch, empty on a match). Never edit or delete a row. Then remove the pending draft from the state file. If the address is not in memory or the tab is missing, Ping Ovi and create nothing.
3. If his message is Signal (a promise made or moved, a deliverable sent, a scope change), add it to the latest gauge note. Otherwise end the run.
4. Send no message about his message itself.

## Green writes in this routine

- Editing the latest gauge note of a project in shape.
- Appending a row to the Calibration table, and updating your state file (pending drafts).

## When to Ping

- A reply is due: who, since when (the message's time), where (the chat and the link), the request in one line, your draft reply in Ovi's voice (read his last few messages in this chat first and match their tone, length and language), short, using only facts Basecamp holds, and "Will you send this, or should I change it?". You never send it. Promise no date, price or scope that Basecamp does not hold.
- The client sent a file (step 4).
- The message shows the client owes something new (a blocker no meeting surfaced): propose the blocker to-do (title, client person, the date they gave) and ask whether to create it.
- A chat outside the client projects, as in step 1.

## Never in this routine

Never write in Telegram: no message, no reaction, no forward. Never write a Basecamp message, comment or document.
