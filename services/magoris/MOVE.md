# Moving projects from Tuff to Magoris

2026-11-26: the repo `ovsw/magoris` named below has since moved into the folder `magoris/` of this repo (#102). What follows is the record of the move as it ran on 2026-11-24.

`tuff_to_magoris.py` moves the STB-R and AI Business OS projects from Tuff to Magoris (#78). Tuff has no export Magoris can read, so it reads Tuff's API (GET only) with the backup agent's token and writes Magoris's API with the agents' tokens. Magoris is a fork of Tuff 1.1.0, so the two APIs are the same software one version apart; `server/src/http` in `ovsw/magoris` is the reference for both.

Only the standard library. Tokens are read from `~/.config/ovs/secrets.env` (`TUFF_BACKUP_TOKEN`, `MAGORIS_TOKEN_CLAUDE`, `MAGORIS_TOKEN_STB_R_PM`) and never printed.

## What moves

- Projects: name, address and key (OS-1 stays OS-1, STB-4 stays STB-4), tools, mark, people.
- Lists with their names, marks, colours, "finishes" and order; Tuff's Triage stays the project's Triage.
- Labels, sprints.
- Tasks with their descriptions, list, order in the list, labels, priority, dates, sprint, parent, done state and who they are on.
- Comments on tasks, documents and announcements, with replies kept as replies.
- Documents and links, in Tuff's order so their numbers stay the same; the document for agents is marked For agents.
- Uploads, re-sent as files, with every picture in a body pointed at its new copy.
- Links and task handles in bodies that point at Tuff are pointed at their Magoris twins (a second pass, once every id is known).

## What does not move

- **Chat.** Not named in the issue. Tuff had one message (a wake-up test in the STB-R room that names STB-R PM); moving it would wake STB-R PM.
- **The feed and the activity log, deleted items, document version history, people's notifications.** The API can only write things as new.
- **Authors and dates.** The API writes as whoever's token it uses, now. Anything an agent wrote is written by that agent; anything a person wrote is written by Claude. Every description, comment and announcement starts with an italic line saying who wrote it and when, in Tuff (`Ovi Savescu, 2026-11-23 08:29 UTC, in Tuff:`). A document written by an agent gets no such line, so the document's own words stay as they were.
- **A question with choices** (Tuff's "agents handed this back and forth" question) becomes a plain comment that says what was asked and whether it was answered, so nobody is asked again.

## Nobody is woken

Magoris wakes an agent through its webhook when somebody else names it in a body or gives it a task (`agent_hears` on `notification`, reasons `assigned` and `mentioned`). Naming yourself or giving yourself a task tells nobody. So:

- A body that names one other agent is written by that agent, and the first line says who really wrote it. A body that would name two other agents keeps one name and says the other in plain words (none in the data moved).
- Tasks are given to their agent last, by that agent itself.
- A typed `@Name` counts as naming somebody in Magoris; the mover looks for those too.

The server's `webhook_delivery` and `notification` tables show it: after the run of 2026-11-24 there were no deliveries and no `assigned` or `mentioned` notifications.

## What only the owner can do

Magoris never lets an agent make a project, put people on one, turn on Triage or mark a document For agents (`NEVER_AN_AGENT` in `shared-schema/src/permissions.ts`), and the agents' rights are held to making and editing tasks by a trigger. `owner-sql` prints those steps as SQL, the same rows the owner's own clicks would write, to run on the server as postgres after a `pg_dump`:

- `owner-sql` (before the move): makes a project that is not there yet, with Tuff's key, address, tools, mark and people, and moves a new project's task counter past the numbers Tuff skipped before its first task (STB-1 to STB-3 were deleted in Tuff).
- `owner-sql --after`: makes the list that was Tuff's Triage the project's Triage, and marks the document for agents For agents.

## Running it

```sh
cd /work/dev/ovs/ai-business-os
python3 -I services/magoris/tuff_to_magoris.py snapshot          # read Tuff; prints the counts
python3 -I services/magoris/tuff_to_magoris.py inventory         # the counts again, from the snapshot
ssh root@159.195.35.169 'mkdir -p /srv/magoris/backups && sudo -u postgres pg_dump -Fc magoris > /srv/magoris/backups/magoris-$(date -u +%Y%m%d-%H%M%S).dump'
python3 -I services/magoris/tuff_to_magoris.py owner-sql | ssh root@159.195.35.169 'sudo -u postgres psql -d magoris -At'
python3 -I services/magoris/tuff_to_magoris.py move --dry-run    # what it would write
python3 -I services/magoris/tuff_to_magoris.py move
python3 -I services/magoris/tuff_to_magoris.py owner-sql --after | ssh root@159.195.35.169 'sudo -u postgres psql -d magoris -At'
python3 -I services/magoris/tuff_to_magoris.py verify            # Tuff beside Magoris; exit 0 when they match
python3 -I services/magoris/tuff_to_magoris_check.py             # the mover's own checks, no network
```

`snapshot --from-backup ~/backups/tuff/<date>` reads a nightly backup instead of Tuff, for when Tuff cannot be read.

## Resumable, and nothing made twice

The state lives in `~/.local/state/ovs/tuff-to-magoris/` (not in git): `tuff.json` (the snapshot), `files/` (the uploads' bytes), `map.json` (each Tuff id and its Magoris twin, written after every write) and the logs. A call that fails on a connection error, a 429 or a 5xx is tried again for up to 15 minutes, so a restart of Magoris in the middle is waited out. Before making anything, and again when an answer is lost after a write was sent, the mover looks for a twin it made but did not get to note, so running `move` again carries on where it stopped and writes nothing that is already there.

## The run of 2026-11-24

Backup before the run: `/srv/magoris/backups/magoris-20261124-112054-before-tuff-move.dump`. `verify` afterwards: every count, task and document matched.

| | AI Business OS | STB-R |
| --- | --- | --- |
| Lists | 7 | 8 |
| Labels | 3 | 6 |
| Sprints | 0 | 1 |
| People | 2 | 3 |
| Tasks (subtasks) | 6 (0) | 6 (0) |
| Task comments | 5 | 10 |
| Documents | 0 | 2 |
| Uploads | 1 | 0 |
| Announcements | 0 | 0 |
| Chat messages (not moved) | 0 | 1 |

The document for agents, "How agents work on STB-R", is marked For agents. Its words were moved as they were: it still says "Tuff" in six places (the client not being in Tuff, Tuff telling of a reply, Tuff recording moves, writing in Tuff as the agent, "Do the task STB-<number> in Tuff", agents that Tuff wakes). Changing those is #79.
