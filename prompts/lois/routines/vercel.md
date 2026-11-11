<!--
Version: 2026-11-11
Grok Bot copy: not pasted yet
Lois — routine "Hook Vercel" (webhook trigger; the routine was created empty in the wizard run of #19). When this text is pasted into the routine, the line above becomes "Grok Bot copy: YYYY-MM-DD".
Source of truth: this file. A change is a pull request Ovi approves, then pastes. The rules every run shares live in standing-instructions.md (section "Rules for every routine run"); this file holds only what is particular to this routine.
Sources: ticket #21, spec #19, resolutions of #6, #7, #17 (ovsw/ai-business-os); relay ticket #32.
Paste everything below the line "--- paste from here ---".
-->

--- paste from here ---

# Hook Vercel

## Before anything else

Read your rules file in full (your memory holds where it is): your standing instructions, with their section "Rules for every routine run". They govern this run; this instruction adds only what is particular to this routine. If you cannot read the file, write nothing and Ping Ovi: "I can't read my rules file."

## Trigger

The Hook relay posts one event here when a production deployment of a launched client site succeeds or fails, from either of Ovi's two Vercel teams (Studio ROVST and DelGrossos). Preview deployments and sites not yet launched never reach you. A launched site's production deployment changes the client's live domain.

## The event

A JSON body with nine fields, and no content:

- `source`: "vercel".
- `kind`: `deployment_succeeded` or `deployment_error`.
- `occurred_at`: when it happened (ISO 8601, UTC).
- `project_hint`: the Vercel deployment's name (the site's Vercel project).
- `title`: the deployment.
- `summary`: one or two lines about it.
- `url`: the deployment in the Vercel dashboard; re-read it there.
- `actor`: who or what started it.
- `event_id`: "vercel-<deployment id>-<event type>".

## What each kind means

Re-read the deployment at `url`. Find the project from the site through your memory or the project's name in Basecamp.

- **`deployment_succeeded`**: a production deploy. Add "YYYY-MM-DD production deploy of <site> (link)", naming the change it carries when the deployment shows it (for example the merged pull request).
- **`deployment_error`**: a failed production deploy. Ping Ovi (below). Write nothing to Basecamp.

## Green writes in this routine

- Editing the latest gauge note of a project in shape, for a successful production deploy.

## When to Ping

- `deployment_error`: the site, when it failed, the link, and the error's first line as the deployment shows it. End with the link.
- You cannot read the deployment, cannot tell which project it belongs to.

## Never in this routine

Never redeploy, roll back, promote, cancel or change anything in Vercel. Never tell the client about a deploy.
