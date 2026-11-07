# AI Business OS — agent instructions

Ovi's system of AI agents that runs OVS Websites. Read `README.md` first. The project is planned as a wayfinding map on GitHub Issues before any code is written. Ovi's standing rules (`/home/ovs/.claude/CLAUDE.md`) and the ops rules (`/work/dev/ovs/ops/CLAUDE.md`) apply here.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues (`ovsw/ai-business-os`), driven with the `gh` CLI. The wayfinding map and its tickets are issues there. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels, each label string equal to its role name. See `docs/agents/triage-labels.md`. Map tickets carry only `wayfinder:*` labels.

### Domain docs

Single-context: one `GLOSSARY.md` at the repo root and ADRs in `docs/adr/`. See `docs/agents/domain.md`.

## Planning vocabulary

The wayfinding map uses four ticket types; see `~/.claude/skills/wayfinder/SKILL.md`. Wayfinding stays at the shape of the solution: a ticket that asks how something is implemented is spec work, not a map ticket (Ovi, 2026-11-07).

## Research notes

Research tickets write their findings to `docs/research/<name>.md` on a `research/<name>` branch, pushed, never merged. The ticket's resolution comment links the file.
