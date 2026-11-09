# Visual verification bar: agent verdicts against Ovi's on real pages

Prototype ticket: [#12](https://github.com/ovsw/ai-business-os/issues/12). Built on the research note [visual-verification-sota.md](https://github.com/ovsw/ai-business-os/blob/research/visual-verification-sota/docs/research/visual-verification-sota.md) (#4). Written 2026-11-09. This branch (`prototype/visual-verification-bar`) is never merged, like the research branches.

**Question.** How close is a verifier agent's visual verdict to Ovi's, on real pages, and what does one page cost in time and tokens? The decision it unblocks: how much checking leaves Ovi's hands in Phase 2.

**State.** Resolved 2026-11-09. The agent side ran on ten pages with two models; Ovi reviewed the findings and accepted the verifier's work as his own verdict for all ten pages, without a blind round of his own (section 4).

## 1. What was built

Throwaway code on branch [`prototype/visual-verification-bar` of ovsw/setebaidservices.org-2026](https://github.com/ovsw/setebaidservices.org-2026/tree/prototype/visual-verification-bar/prototypes/visual-verification-bar), folder `prototypes/visual-verification-bar/`:

- `capture.mjs`: renders a page through the frontend's draft mode on the dev server (the draft wins, else the published page, as the site's `page:shots` does), removes reveal animations, scrolls for lazy images, then writes per-section screenshots and viewport-sized tiles at 1440 and 390 px, the deterministic report (overflow culprit, clipped text, broken, distorted or upscaled images, placeholder copy, heading structure, empty links, the site's section-order rules, hydration and console errors, failed requests, axe-core `wcag2a,wcag2aa`), the aria snapshot of `main` and the page text. 14 to 23 s per page, median 18 s, Chrome headless on forge.
- `judge.mjs`: the Verifier as a headless Claude Code worker, `claude -p --output-format json --json-schema … --allowedTools Read`, run in the page's evidence folder with a ten-question rubric (one per defect class), the STB section rules (`docs/agents/pages.md`, Sections part) and the page's plan document from Basecamp. Structured output: pass or fail, findings with section, viewport, class, severity, confidence, evidence file and source; taste suggestions kept apart from findings. The run's turns, tokens and `total_cost_usd` come from the JSON result.
- `run-all.mjs` and `report.mjs`: the ten pages, two models, and the comparison table with an empty "Ovi" column per finding.

Evidence (screenshots, deterministic reports, verdicts, page plans) is outside git in `/work/dev/stb/visual-verification-bar/` on forge. The full table is [report.md](visual-verification-bar/report.md) in this folder; the evidence for two pages is in [evidence/](visual-verification-bar/) (JPEG copies of the section screenshots, the deterministic report and both verdicts).

## 2. Pages

Ten STB pages, chosen 2026-11-09 from the card table "MVP Website Pages Workflow": two drafts waiting for Ovi's check in Internal Review (`/about/alumni`, `/parents/guide`), one draft whose card is in Client Review (`/donate/impact`), four published pages in Client Review (`/get-involved`, `/donate/memorial`, `/donate/camperships`, `/camps/family-camp`) and three Accepted pages (`/volunteer/positions`, `/dates-and-prices`, `/parents/medical-care`). CAC was not used: STB has the newest pages and Ovi's most recent visual rounds on record.

## 3. Results of the agent side (2026-11-09)

| Model | Pages | Verdict | Findings | Cost per page | Time per page | Turns per page |
| --- | --- | --- | --- | --- | --- | --- |
| Opus 5.5 | 10 | 10 fail | 95 (0 blocker, 21 major, 74 minor) | $1.14 (range $0.90 to $1.38) | 105 s (88 to 126) | 33 to 45 |
| Sonnet 5.5 | 10 | 10 fail | 54 (0 blocker, 19 major, 35 minor) | $0.40 (range $0.33 to $0.48) | 41 s (29 to 55) | 17 to 28 |

Plus the capture, about 18 s per page, no tokens. Whole run for ten pages, both models in parallel per page: 22 minutes wall clock, $15.44.

Facts the numbers carry:

- Every page failed on both models, Accepted pages included. The verdict rule in the prompt ("fail when one finding has confidence ≥ 0.6 and severity major or blocker") is too easy to trip, or the models over-report; which one is what Ovi's side tells.
- Cost is not a concern: Ovi runs the workers on his Claude subscription, and the whole ten-page run barely moved the weekly usage indicator; the dollar figures are list-price estimates from the JSON result, not a bill (Ovi, 2026-11-09). For the record, the estimate is about ten times the research estimate ($0.11 per page for a multi-turn Opus worker). The reason is in the usage: the worker reads 20 to 35 image files one per turn, and each turn re-reads the whole context from cache (0.8 to 1.2 million cache-read tokens per page on Opus). The Claude Code system prompt and tools alone are about 42k tokens of cache per run (measured with a one-word prompt on Haiku: $0.009).
- Sonnet reads fewer files (17 to 28 turns against 33 to 45) and reports about half the findings; whether it misses more is for the comparison.
- The deterministic layer alone flagged, on every page, one axe `color-contrast` violation on the same eyebrow style (green `#1a7f52` on beige `#f1e7ce` at 14 px, ratio 4.06) and a React hydration attribute mismatch in draft mode; the models repeated both as findings.
- Noted during the build, not a page defect: Next 16's dev server answers 403 for `/_next` resources when the page is opened through `http://127.0.0.1:3000` instead of `localhost` (blocked cross-origin dev resource); the capture uses `localhost`. The site's `page:shots` script uses `127.0.0.1`, which means its screenshots may show pages whose client JavaScript did not load (unchecked whether that changes the pixels on STB).

## 4. Ovi's side (2026-11-09)

Ovi read the findings of both models for `/about/alumni` in chat and then stated for all ten pages: "with all the findings, I agree with the work of the verifier agents" (Ovi, 2026-11-09). He did not judge the pages blind in Studio Presentation first, so the per-finding counts the ticket asked for (agreement, misses, false alarms) were not measured; the blank per-page verdict files stay in `/work/dev/stb/visual-verification-bar/ovi/` on forge, unused except `/about/alumni`. What the comparison did produce is the loop shape in section 5, decided from the findings as they stand.

## 5. Decisions taken from the agent side (Ovi, 2026-11-09)

- The final setup keeps both models, Opus 5.5 and Sonnet 5.5, as the Verifier.
- The loop runs the Verifier at most twice: run 1 judges freely, the Chief merges and deduplicates both lists, the Builder fixes, run 2 re-checks only the Builder-owned items from run 1 plus the deterministic layer. It is not asked "what else is wrong", so the loop cannot become a nit-picking contest. Matches #8 (two failed verifications are the Chief's, the third goes to Ovi).
- Every finding has an owner, never "nobody": Builder (we fix it), client (only they can supply or confirm it), or Ovi (taste and design decisions, into the daily batch check). Client-owned items become a blocker (#6: a client-visible to-do assigned to the client) and never reach run 2.
- Two gates with different criteria: "ready for Client Review" and "ready for launch". A fact the client must confirm passes the first gate and fails the second.
- No notes in content. "(Setebaid to confirm …)" and similar markers leave the copy; the Builder writes the best-known value and adds each unconfirmed fact as a "facts to confirm" subtask on the page's card, assigned to the client, at hand-back. The launch gate is "no open facts to confirm on the card", a Basecamp check by the Chief, not a page scan.
- Cost is not the priority; the one easy win (batched reads) is in.

## 6. Verdict

The question was how close the agent's verdict is to Ovi's and what it costs. Answer, 2026-11-09: close enough that Ovi accepted the verifier's findings on ten real pages as his own, with the caveat that he reviewed the agent's lists rather than judging blind. Cost and time per page (Opus 5.5 about $1.14 and 105 s, Sonnet 5.5 about $0.40 and 41 s, capture 18 s) are acceptable on the subscription. The decision it unblocks, how much checking leaves Ovi's hands in Phase 2: the Verifier (both models) judges every page; what reaches Ovi is the merged list's taste items and the daily batch check, with the two-run cap, owner per finding, two gates and clean-content rule of section 5.
