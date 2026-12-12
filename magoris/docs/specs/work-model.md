# How work is managed

How a piece of work moves through Magoris, from the moment someone asks for
it to the moment it is done. Decided by Ovi on 2026-11-28 (issue #178).

This note describes the model we want. Magoris does not work this way yet;
[What Magoris does differently today](#what-magoris-does-differently-today)
lists the gaps.

## Why

- Magoris is shaped by how Ovi works, not the other way round.
- Unclear specs are the main cause of bad work. They come from rushed
  planning: assuming a path that no person checked. So planning always
  involves a person and is never skipped. The one exception is
  [auto-plan](#auto-plan), and only for a task Ovi hands over to it.
- Creating a request is cheap and low risk. Planning the work is the risky
  part.
- Ovi is the bottleneck. Agent work can run in parallel without limit; his
  work cannot. The model exists to cut the work that needs him but does not
  have to.

## The four things

| Thing | Lives in | What it is |
| --- | --- | --- |
| Task | Magoris | The business unit: what was asked for, and what gets approved. |
| Issue | GitHub, shown in Magoris | One piece of how a task gets built. It always belongs to a task. |
| External blocker | Magoris | Something we wait for from a client or another contractor. |
| Internal blocker | Magoris | A marker and a pinned comment on a task or issue. Not a thing of its own. |

A dependency between two pieces of our own work is not a blocker. It lives
in GitHub, between issues. A "depends on" feature in Magoris is parked.

## Tasks

A task goes through these stages:

```
Triage → Planning → Planned → Work Started → Internal Review → Client Review → Done
   └→ Rejected        └──────────── at any point after Triage ────────────→ Canceled
```

- **Every task begins as a request.** While it is in Triage it is called a
  request; from Planning on it is a task.
- **Triage** is a quick yes or no, plus a rough size that decides what kind
  of planning it needs. It takes minutes.
- **Planning** is the work of finding out what the request involves: the
  goal, what it takes to reach it, and the path. It takes hours or days.
  One request can become several tasks.
- **A split closes the original.** A request in Triage or a task in
  Planning split into new tasks goes to Canceled, with the reason "Split
  into STU-17, STU-18", and needs no size of its own. Every piece is a new
  task in Planning with its own size, saying "Split from" the original. A
  split makes two tasks at least, and a piece can be split again.
- **A task leaves Planning only when every one of its issues is specced.**
- **Internal Review is mandatory**, whoever did the work. The one exception
  is a tiny chore Ovi did himself.
- **If the client rejects the work in Client Review**, the same task reopens
  and gets a new issue for the fix. Anything else the client asks for comes
  in as a new request.
- **Client Review can be skipped.** Ovi decides, task by task, when he
  approves the work in Internal Review.
- **A task can be canceled at any point after Triage.** Rejected is the "no"
  given in Triage; Canceled is a task stopped later.

### Size

Size measures how much work we have to do, not how important the task is.
Sending a contract takes five minutes and matters as much as a feature that
takes five hours.

| Size | Planning | Examples | GitHub issues |
| --- | --- | --- | --- |
| Large | A wayfinding session | Starting a whole project, mapping an unknown domain, architecting a product | Always |
| Medium | A grill-with-docs session | A new feature on an existing project, a wireframe in Relume, a page in Sanity | Always |
| Small | A simple chat | A simple bug or request | Always |
| Tiny | A chore | Updating records, filing assets, transcribing, sending an update, an invoice or a contract, scheduling a meeting | Never |

Chores do not skip Triage.

### Auto-plan

Decided by Ovi on 2026-11-30 (OS-16).

- **Assigning a Small or Medium task in Planning to the project's PM
  agent, or to Claude, is Ovi's consent to plan that one task without
  him.** A worker runs the `auto-plan` skill on it: a grill-with-docs
  session in which the agent takes its own recommended answer to every
  question.
- **It does what the planning chat would have done.** It writes the plan
  into the task's description and a decision record (every question, the
  answer taken and why) into a comment. It files the GitHub issues
  specced and in To Build, with no breakdown to approve. It merges its
  glossary and ADR pull request itself once checks pass. Then it moves the
  task to Planned.
- **It stops for a person when it should not guess**: a question with no
  clear recommendation, a one-way door (a Red), or an answer against
  something already decided. That question becomes an internal blocker.
- **A Large task is never auto-planned.** It stays a wayfinding session
  with Ovi.
- **It never builds.** Building starts from Planned as usual.

## Issues

An issue goes through these stages:

```
To Spec → To Build → Building → Built
```

- **An issue cannot exist without a task.** A tiny task has no issues.
- **Work starts as a task in Magoris, never as a GitHub issue.** An issue
  filed on GitHub joins a task only when its title or body names that
  task's handle (`OS-30`), then or later. One that names no task stays on
  GitHub, and Magoris makes nothing of it.
- **Built** means the checks pass and the issue's pull request is merged
  into the task's branch.
- **No person reviews an issue.** Its check is technical. Internal Review
  and Client Review happen once, on the task.
- **One branch per task.** Issue pull requests merge into it, and the task's
  own pull request is what Ovi and the client look at.
- **Magoris works out the task's stage from its issues.** The task is in
  Work Started when its first issue starts building, and in Internal Review
  when all its issues are built. This holds from Triage and Planning too:
  an issue built on GitHub before its task was accepted or planned still
  moves the task, so a task with everything built is never left in Triage.
  For a task with issues, a person moves it by hand only for the outcome of
  a review.
- **A tiny task has no issues, so whoever does it moves it**: to Work
  Started when they begin, and to Internal Review when they finish.
- **What is reviewed on a tiny task** is the result itself, linked in the
  comment that says what was done: the record, the filed asset, the summary.
  For something that goes out (an invoice, a contract, an update to a
  client), the review is of the draft, and it is sent after Ovi approves.
- **A task with one issue shows as one row.**

## Merging and Client Review

| The site is | After Internal Review | The client reviews | After the client approves |
| --- | --- | --- | --- |
| Not launched | The task's pull request merges to main | main's preview | Nothing more to merge |
| Live | The pull request stays open | the pull request's preview | The PM agent merges it to production |

When Ovi skips Client Review, his approval in Internal Review stands in for
the client's. On a site that is not launched the pull request merges to
main as usual. On a live site the PM agent merges it to production straight
after his approval. Either way the task is Done once the merge is through.

## Who does the work

- **AFK and HITL are not types of task.** They say who owns the current
  step: an agent working alone (AFK), or a person (HITL).
- **The assignee is whoever owns the next step**, and there is one assignee.
- **One agent per project: the PM agent.** It starts as many Claude Code
  Workers as the work needs. The Workers are not members of Magoris.
- **When Ovi does the work**, he works with Claude Code signed in to Magoris
  as himself. Claude Code is then not an agent; it acts on his instructions,
  and the record shows that the decisions were his. When the work is
  complete it moves the task and comments what was done.
- **When the PM agent does the work**, it starts Claude Code on the issues,
  then moves the task and comments the progress made.
- **Work that needs a person is of two kinds.** Mandatory: judgment, taste
  and responsibility for the outcome, which an agent cannot own. Not set up
  yet: access, tooling, a skill, a prompt. The second kind is what to
  automate, on its second occurrence, not its first.

### Ovi's worklist

Everything assigned to him, in this order:

1. Internal blockers.
2. Internal Review.
3. Triage and Planning.
4. Work he builds himself.

Internal blockers come first because they are the only case where an agent
could be working and is not.

## Internal blockers

An internal blocker is an agent stuck in the middle of its work because it
needs something from Ovi: a decision, a file, a login.

- **Raising it:** the agent sets the marker on the task or issue, writes
  what is missing in a comment, and that task or issue is assigned to Ovi.
  The comment stays pinned to the top while the marker is on.
- **Clearing it:** Ovi provides what was missing and writes a closing
  comment with one line on what planning missed. Magoris hands that task or
  issue back to the agent that raised it and wakes it. Any person who can
  change the task may clear it, not only Ovi (decided in #200).
- **Two at once do not interfere.** Each marker sits on its own issue and
  moves only that issue, so two stuck issues in one task are two entries on
  Ovi's worklist, and clearing one leaves the other with him.
- **If clearing it means building something** (a skill, a tool), that is a
  new request.
- **They should be rare.** Each one means planning missed something, so
  Magoris counts them per project.

## External blockers

An external blocker is work we cannot do ourselves: a client or another
contractor has to do it. All we can do is ask and chase.

```
To Spec → Ready to send → Scheduled (a call) or Sent (async) → Solved
                                                             └→ Dropped
```

- **To Spec** is planning how to ask: the document or checklist with the
  links, and how it reaches the client.
- **Sync or async is a setting on every blocker.** Some answers can only be
  had on a call; the rest are asked in writing.
- **One blocker is one thing the client can do in one go.** A long list gets
  postponed; a single small ask gets answered in a spare five minutes.
- **Asks are sent at planning time**, before building starts, so the
  client's wait runs alongside our work.
- **A soft limit of about three asks with one client at a time.** The rest
  wait in Ready to send, ordered by how much work each one frees up.
  Blockers for a call are not limited; they become the call's agenda.
- **A blocker belongs to a task and can name the issues it holds.** If it
  names none, it holds the whole task.
- **A task with a foreseen blocker still starts** when the client owes us
  something that fills a slot: photos, copy, a login. It does not start
  when the client owes a decision that shapes the work, such as a layout
  choice.
- **Client Review is an external blocker**: "Client review for X", one per
  task, created by a person. A task cannot be in Client Review without one.
- **A blocker that stops mattering is closed as Dropped**, with the reason.
  It is deleted only if it was created by mistake.
- **All external blockers are Ovi's to handle for now.**

## History and the board

- **A task tells its own story.** Every blocker raised or cleared, internal
  or external, shows as an automatic entry in the task's thread. Chasing
  ("asked on", "chased on") is recorded on the blocker only.
- **A task is stalled when nothing left in it can move**: every issue not
  yet built is held by an external blocker, or a blocker holds the whole
  task. Magoris works this out; nobody sets it. A task with one held issue
  and two being built is not stalled.
- **A stalled task shows "Waiting on client"** and sits in a collapsed group
  at the bottom of its column, in Planned as well as Work Started. When the
  blocker is solved or dropped, Magoris wakes the PM agent to resume.

## What Magoris does differently today

- A task's stage is the list it sits in. There are no issues, external
  blockers or internal-blocker markers as described here.
- A blocker is another task, chosen in the "Blocked by" field. It does not
  stop the blocked task from moving.
- A merged pull request that closes a task moves it straight to Done, and a
  closed GitHub issue does the same. Both would skip the two reviews.
- A new GitHub issue creates a task in Triage.
- A task can have several assignees.
- Nothing wakes an agent when a blocker is cleared.
