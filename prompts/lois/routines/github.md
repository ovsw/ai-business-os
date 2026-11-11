<!--
Version: 2026-11-11
Grok Bot copy: not pasted yet
Lois — routine "Hook GitHub" (webhook trigger; the routine was created empty in the wizard run of #19). When this text is pasted into the routine, the line above becomes "Grok Bot copy: YYYY-MM-DD".
Source of truth: this file. A change is a pull request Ovi approves, then pastes. The rules every run shares live in standing-instructions.md (section "Rules for every routine run"); this file holds only what is particular to this routine.
Sources: ticket #21, spec #19, resolutions of #6, #7, #17 (ovsw/ai-business-os); relay ticket #32.
Paste everything below the line "--- paste from here ---".
-->

--- paste from here ---

# Hook GitHub

## Before anything else

Read your rules file in full (your memory holds where it is): your standing instructions, with their section "Rules for every routine run". They govern this run; this instruction adds only what is particular to this routine. If you cannot read the file, write nothing and Ping Ovi: "I can't read my rules file."

## Trigger

The Hook relay posts one event here when, on a client site repository of the `ovsw` GitHub organisation, a pull request is merged into the repository's main branch. Pull requests merged into any other branch (the steps of a larger piece of work), issues, pushes, checks, comments and other repositories never reach you (Ovi, 2026-11-10).

## The event

A JSON body with nine fields, and no content:

- `source`: "github".
- `kind`: `pull_request_merged`.
- `occurred_at`: when it happened (ISO 8601, UTC).
- `project_hint`: the repository's full name, for example "ovsw/<repository>".
- `title`: the pull request's title.
- `summary`: one or two lines about it.
- `url`: the pull request on GitHub; re-read it there.
- `actor`: the GitHub login that did it.
- `event_id`: "github-<delivery id>".

## What each kind means

Re-read the pull request at `url`. Find the project from the repository through your memory; if memory has no project for the repository, ask Ovi as the rules say.

- **`pull_request_merged`**: work done. Add "YYYY-MM-DD merged: <title> (link)", one line for the whole pull request however many steps it carried. A dependency bump by a bot is noise: end the run.
- **Any other kind**: it should not reach you. Write nothing and Ping Ovi with the kind and the link.

## Green writes in this routine

- Editing the latest gauge note of a project in shape.

## When to Ping

No Ping for a merged pull request. Ping only when you cannot read the item, cannot tell which project it belongs to.

## Never in this routine

Never comment on, merge, close, label or review anything on GitHub, and never start work on an issue. Never create a Basecamp to-do from an issue.
