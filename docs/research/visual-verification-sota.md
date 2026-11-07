# State of the art of automated visual verification for web pages

Research ticket: [#4](https://github.com/ovsw/ai-business-os/issues/4). Feeds the prototype ticket [#12](https://github.com/ovsw/ai-business-os/issues/12). Written 2026-11-07.

**Question.** How close can an agent get to Ovi's own visual check of a web page today, at what cost, and with which tools? The worker is a Claude Code session running headless on forge (Linux) or the M1 MacBook. The pages are marketing pages built with the OVS Next.js + Sanity starter.

**How to read this.** Every claim ends with its source and the date shown on the page. Most vendor doc pages show no date; those say "undated, read 2026-11-07". A claim I could not confirm from a primary source says **unverified**. All vendor figures are self-reported. This file is a shortlist and a fact base. It does not decide.

## 1. Summary

1. A headless Claude Code worker has five workable ways to drive a browser on Linux and macOS: Playwright MCP, Playwright as code or CLI (`@playwright/cli` with skills), Chrome DevTools MCP, Vercel's `agent-browser`, and Stagehand or Browserbase's `browse` CLI in local mode. All take viewport, full-page and element screenshots and expose an accessibility tree. Claude in Chrome does not fit: it needs a visible, logged-in Chrome window and a claude.ai login (section 4).
2. The starter already has most of the browser layer: `pnpm page:shots` screenshots every Page Builder section of a draft at 1440 and 390 px with headless Chrome, and the smoke test already asserts no horizontal overflow at several widths (section 3).
3. Vision models read text and judge the whole-page look reasonably well. They are near random at pixel-boundary defects. Published numbers: text overflow F1 20%, container overlap F1 31% (UI-Lens, CVPR 2026); UI issue identification 27% on average (DesignBench, 2025); exact diagnosis of what is wrong and where 25% at best, while "something is off" detection reaches 91% balanced accuracy (AUV-Bench, 2026). No model can certify a WCAG contrast ratio from pixels. Counting past five or six items is unreliable (section 5).
4. Models agree with human designers moderately on holistic taste: Spearman 0.56 with professional designers (AUV-Bench), 70 to 80% agreement when asked to compare two options or to score against a rubric, 48% with a single free score (section 5.10). Ovi's own visual rounds are often taste decisions (remove a card, reorder a section), not defect finds (section 3), so this is the part of his check that is hardest to automate.
5. Deterministic checks cover the measurable defects the models miss: DOM rules for overflow, broken or distorted images, duplicate adjacent sections, placeholder copy, hydration errors and console errors; axe-core for contrast and accessibility; Lighthouse for image sizing, aspect ratio, fonts and tap targets. None of these needs a baseline (section 6).
6. Screenshot-diff tools (Playwright `toHaveScreenshot`, Argos, Chromatic, Percy, Applitools) all need an approved baseline. On a new page, the first run only writes the baseline. They protect approved pages against regressions; they cannot judge a first build (section 6.1).
7. Cost: one judging request with three viewport screenshots (about 2,800 image tokens), 8,000 text tokens and 1,500 output tokens costs about $0.04 on Claude Sonnet 5.5, $0.07 on Opus 5.5, $0.18 on Fable 5.1 and under $0.01 on Haiku 5.5 at list price. A multi-turn Claude Code worker costs more, about $0.11 per page on Opus 5.5 by a rough estimate. Time per page: Lighthouse 30 to 60 s; model answers of 1,500 tokens 7 to 13 s plus thinking; Playwright and axe times are not published (section 7).
8. The pstack verification skill is a per-app CLI plus a feature map, maintained daily, that lets a fresh agent launch the app, drive it and capture evidence. It is shape, not tooling: it does not say which browser tool or which model judges (section 8).

## 2. Shortlist for the prototype (#12)

Not a decision. These are the candidates that the evidence supports, grouped by layer. The prototype can pick one per layer or compare two.

| Layer | Candidates | Why these | Cost |
| --- | --- | --- | --- |
| Browser driver (headless, Linux and macOS) | (a) The starter's own `page:shots` script extended with a11y snapshot and DOM rules; (b) `agent-browser` CLI with its Claude Code skill; (c) Playwright MCP or `@playwright/cli`; (d) Chrome DevTools MCP | All run headless on both machines; (a) already knows draft mode and the section keys; (b) and (c) are the token-lean routes their authors recommend for coding agents; (d) adds a Lighthouse audit tool | Free. Tokens differ per tool, see 7.5 |
| Deterministic checks before any model | DOM rules in `page.evaluate` (overflow, images, duplicate sections, placeholder text, console and hydration errors), axe-core via `@axe-core/playwright`, Lighthouse CLI | Cover the defect classes where models are near random; "deterministic test first" is already a decision | Free; Lighthouse adds 30 to 60 s per page |
| Vision judge | Claude Sonnet 5.5 or Opus 5.5 with viewport-sized screenshots, the accessibility tree, the page plan as reference, a per-section rubric, pairwise or rubric scoring | Rubric and pairwise agreement 70 to 95% vs 48% for a free score; viewport shots keep text legible; a11y tree gives the model the facts it cannot see | $0.04 to $0.11 per page |
| Regression diff after Ovi approves a page | Playwright `toHaveScreenshot` (free, local) or Argos (free up to 5,000 screenshots a month) | Only useful once a baseline exists; catches later breakage without a model | Free at this volume |
| Evidence format | Per-section PNGs per viewport (what `page:shots` already writes), the deterministic report as JSON, the model verdict as structured output with a confidence and the section key | Matches what the pstack skill calls evidence: the action and the resulting state, side effects, in a named place | none |

Ruled out by the sources, with the reason: Claude in Chrome (visible window, claude.ai login, no headless mode documented); Lightpanda (no graphical rendering, so no pixel screenshots); Lost Pixel (product sunset); cloud agent browsers of Cursor and Grok Bot (hosted computers you cannot call as a tool, and cloud coding-agent subscriptions are out of scope for v1).

## 3. What exists in-house today

Facts from the starter repository `/work/dev/ovs/next-sanity-starter` (commit f34a25f, 2026-11-07) and the ops wiki.

- `pnpm page:shots <slug>` screenshots every Page Builder section of one page draft at two viewports, desktop 1440x1000 and phone 390x844, with `chromium.launch({ channel: "chrome", headless: true })`. It enters the frontend's draft mode with a preview secret, refuses to shoot when the rendered sections do not match the draft, removes reveal animations (`animation:none; transition:none; opacity:1`), writes `<out>/<viewport>/<nn>-<sectionKey>.png`, and prints one JSON line per viewport with the page height and the section list (`scripts/page-shots.mjs`, last changed 2026-10-16 in PR #74).
- The smoke test `frontend/e2e/starter.spec.ts` (run by `pnpm verify` against the production build) asserts one `main` and one `h1`, a visible footer, keyboard skip link to `#main-content`, zero running animations under `prefers-reduced-motion`, no horizontal overflow (`scrollWidth - clientWidth` on the document) at several viewport widths, section seam and edge padding rules, and scaffold markers. Playwright is `@playwright/test ^1.62.1` in `frontend/package.json`.
- Not present in the starter or any site repo: axe-core, Lighthouse, any screenshot-diff tool, cspell, Storybook (grep of `package.json` files under `/work/dev/ovs`, 2026-11-07).
- Ovi's check today happens in Sanity Studio Presentation mode on the draft, at the exact page, with the Studio dev server (global CLAUDE.md, "Handing me a visual check"). His visual rounds change design choices as often as they find defects: on STB `/donate/impact` he removed a card, a price-tier list and a hairline and moved the statement before the bar (ops wiki `projects/stb-redesign-2026.md`, Clark, 2026-11-04). On RBP his check found two parity defects the agents missed, a full-bleed map page and an inline embed (ops wiki `projects/rbp-rebuild-2026.md`, Claude, 2026-10-16).
- Vercel previews are behind Deployment Protection. The house rule is to open them through the Vercel connector and never to create a permanent "Protection Bypass for Automation" secret without Ovi's yes (skill `vercel-preview-access`). A verifier that runs against the worktree dev server, as `page:shots` does, avoids the question. Vercel documents the bypass as a header or query parameter `x-vercel-protection-bypass` with a Playwright example (https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation, 2026-09-16).
- The first deterministic test case the map names is "two consecutive CTA sections at the end of a page" (issue #1, Not yet specified). Section rules per site live in each site's `docs/agents/pages.md`; CAC keeps "Director CTA last" in its own `docs/agents/page-polish.md` (ops wiki `topics/website-page-workflow.md`, Ovi, 2026-10-05).

## 4. Browser-driving options for a headless Claude Code worker

### 4.1 Playwright MCP (`@playwright/mcp`)

- MCP server over Playwright that works "through structured accessibility snapshots, bypassing the need for screenshots or visually-tuned models". Default mode is the accessibility snapshot (`browser_snapshot`, with `depth` and `boxes` for bounding boxes in CSS pixels); vision is opt-in with `--caps vision`, which adds coordinate mouse tools (https://github.com/microsoft/playwright-mcp README, undated, read 2026-11-07).
- Microsoft's own advice: "If you are using a coding agent, you might benefit from using the CLI+SKILLS instead", because CLI calls "avoid loading large tool schemas and verbose accessibility trees into the model context"; MCP stays relevant for long-running autonomous workflows (same README).
- Install in Claude Code: `claude mcp add playwright npx @playwright/mcp@latest`. Headless: `--headless` (headed by default); `--viewport-size "1280x720"`, `--device "iPhone 15"`, runtime `browser_resize`. Screenshots: `browser_take_screenshot` with `fullPage`, element `target`, `type` png/jpeg/webp, `scale` css or device, `filename`, `--output-dir`; `--image-responses allow|omit|only` controls whether images enter the model context (same README).
- Version 0.0.84, published 2026-10-31 (npm registry). Node 18+. Docker image supports headless Chromium only (same README). Platform support inherits Playwright: Chromium, WebKit and Firefox on Windows, Linux and macOS, headless or headed; macOS 14+, Debian 12/13, Ubuntu 22.04 to 26.04, x86-64 and arm64 (https://playwright.dev/docs/intro, undated).
- A user report: "Complex pages can return snapshots ranging from 50KB to 540KB, which after just 2-3 page visits causes context overflow errors" (https://github.com/microsoft/playwright-mcp/issues/1233, 2025-11-30). Official snapshot sizes: **unverified**.

### 4.2 Playwright as code or CLI inside the worker

- `npx playwright screenshot <url> <file>` exists with `--full-page`, `--wait-for-timeout`, `--viewport-size`, `--device`, `--color-scheme`; the public CLI docs do not list it, the source does (https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/cli/program.ts, read 2026-11-07; https://playwright.dev/docs/test-cli, undated).
- Library: `page.screenshot({ path, fullPage: true })`, `locator.screenshot()` (https://playwright.dev/docs/screenshots, undated). Accessibility tree as YAML: `locator.ariaSnapshot()` and `toMatchAriaSnapshot` (https://playwright.dev/docs/aria-snapshots, undated).
- `@playwright/cli` with skills: "Playwright CLI is headless by default"; `playwright-cli install --skills` installs skills for Claude Code and others; commands `snapshot`, `snapshot --depth=N`, `screenshot [ref]`, `screenshot --hires`, sessions via `-s name`; headless sessions shut down after one hour idle. Version 0.1.23, 2026-10-31 (https://github.com/microsoft/playwright-cli README, undated; npm).
- Claude Agent SDK: MCP servers via `mcpServers` in `query()` or `.mcp.json`; stdio, HTTP/SSE and in-process servers; `allowedTools: ["mcp__<server>__*"]`; the SDK "doesn't open a browser or run an interactive OAuth flow" (https://code.claude.com/docs/en/agent-sdk/mcp, undated). SDK 0.3.319, 2026-11-06; Playwright 1.65.0, 2026-11-05 (npm).
- Anthropic documents no Playwright pattern for the Agent SDK or Claude Code: zero matches on the Agent SDK MCP page, the Claude Code MCP page and the common workflows page (read 2026-11-07). **Unverified** beyond those pages.

### 4.3 Chrome DevTools MCP (`chrome-devtools-mcp`)

- Google's MCP server and CLI, built on Puppeteer, for Chrome and Chrome for Testing only. Claude Code: `npx -y chrome-devtools-mcp@latest` or the plugin `chrome-devtools-mcp@chrome-devtools-plugins`; also a CLI (`chrome-devtools take_screenshot 1 --filePath screenshot.png`) with a skill for `~/.claude/skills` (https://github.com/ChromeDevTools/chrome-devtools-mcp README, undated).
- `--headless`, `--isolated`, `--viewport 1280x720` (headless max 3840x2160), `--channel`, `--executablePath`, `--slim` for three tools only (docs/configuration.md, undated). Tools: `take_screenshot` (`fullPage`, element `uid`, png/jpeg/webp, `filePath`), `take_snapshot` (a11y tree text, `verbose`), `get_css_styles`, `evaluate_script`, `lighthouse_audit` (accessibility, SEO, best practices, desktop or mobile), `resize_page`, `emulate` (viewport with DPR, color scheme, reduced motion), performance trace tools, `list_console_messages` (docs/tool-reference.md, undated).
- Usage statistics are on by default; opt out with `--no-usage-statistics` or `CI` (README). Version 1.12.0, 2026-10-22 (npm). Linux and macOS: launches the installed Chrome; no OS list on the page (**unverified**).

### 4.4 Claude in Chrome (Anthropic extension)

- "Browser actions run in a visible Chrome window in real time. When Claude encounters a login page or CAPTCHA, it pauses and asks you to handle it manually." The docs never mention headless or a virtual display (https://code.claude.com/docs/en/chrome, undated, read 2026-11-07). Running it under Xvfb: **unverified**.
- Claude Code needs `/login` with a claude.ai account; with an API key or `claude setup-token`, Chrome integration stays off even with `--chrome`; not available through Bedrock, Google Cloud or Microsoft Foundry; needs extension 1.0.36+ and a direct Anthropic plan (Pro, Max, Ultra, Team, Enterprise) (same page; https://claude.com/chrome, undated).
- Cost note: "Enabling Chrome by default increases context usage since the browser tools and their instructions are always loaded" (same page). Browser-specific rate limits: **unverified**.
- Related and also not headless: Claude Code computer use is "a research preview on macOS" that "requires an interactive session" (https://code.claude.com/docs/en/computer-use, undated).

### 4.5 Vercel `agent-browser`

- "A native Rust CLI that gives an AI agent a browser it can drive one command at a time. `snapshot` returns the page as compact text with a ref such as `@e1` for each element." Apache-2.0. Native binaries for macOS (ARM64, x64), Linux (ARM64, x64) and Windows (https://github.com/vercel-labs/agent-browser README, undated, read 2026-11-07).
- Install: `npm install -g agent-browser` then `agent-browser install` (downloads Chrome for Testing); Linux `--with-deps`; Homebrew. A daemon starts on the first command, one per `--session`, and exits after one hour idle; headless by default, `--headed` to show (README; https://agent-browser.dev/configuration, undated).
- Commands: `open`, `snapshot` (`-i` interactive only, `-c` compact, `-d N` depth, `-s "#main"` scope, `--delta`), `screenshot [path]` (`--full`, `--annotate`, `--if-changed`, `--threshold`), `set viewport <w> <h> [scale]` (scale 2 for retina), `set device "iPhone 14"`, `a11y` (axe audit with `--tags wcag2a,wcag2aa`), `console`, `errors`, `vitals`, `react`, `diff` (https://agent-browser.dev/commands and https://agent-browser.dev/snapshots, undated). Headless screenshots hide native scrollbars by default (`--hide-scrollbars false` to keep them).
- Skill for Claude Code: `agent-browser skills get core`, or `npx skills add vercel-labs/agent-browser`; `agent-browser mcp` for MCP clients (README; https://agent-browser.dev/skills, undated).
- Token claim: "Text output uses ~200-400 tokens vs ~3000-5000 for full DOM" (https://agent-browser.dev/, undated). A Vercel comparison against Playwright MCP: **unverified**; the "90% fewer tokens" figure appears only in third-party posts and the Vercel blog URL returns 404 (checked 2026-11-07).
- Version 0.41.2, 2026-11-03 (npm).

### 4.6 Stagehand and Browserbase

- Stagehand v4 (`@browserbasehq/stagehand` 4.4.0, 2026-11-04, npm): `act`, `extract` (Zod schema), `observe`, plus Playwright-style `page`, `locator`, `screenshot`; TypeScript, Python, Go (https://github.com/browserbase/stagehand README, undated). Local mode: `localBrowser.launch({ headless: true })` or `localBrowser.connect({ cdpUrl })`; "Stagehand drives a local browser through the Chrome DevTools Protocol, so install Chrome on your machine" (https://docs.stagehand.dev/v4/configuration/browser and /v4/first-steps/quickstart, undated). Any model provider via `model: { modelName, apiKey }`; you pay the LLM per act/extract/observe call (https://docs.stagehand.dev/v4/configuration/models and /v4/best-practices/cost-optimization, undated).
- For coding agents the README recommends the `browse` CLI: `npm install -g browse`, `npx skills add browserbase/stagehand --skill browse`, `browse open <url> --local`, `browse snapshot`; "No LLM key or Browserbase account needed for local use". `browse` 0.11.3, 2026-10-20 (npm). An experimental Claude Agent SDK integration exists over MCP/stdio (https://docs.stagehand.dev/v4/integrations/cli-agents/claude-code, undated).
- Browserbase cloud: Free $0 (3 concurrent, 1 browser hour, 15 min per session, 7 days retention); Developer $20/mo (25 concurrent, 100 hours then $0.12/hour); Startup $99/mo (100 concurrent, 500 hours then $0.10/hour) (https://www.browserbase.com/pricing, undated). Every session is recorded as video by default, kept up to 30 days (https://docs.browserbase.com/platform/browser/observability/session-replay, undated). Host OS of the cloud browsers: **unverified**.

### 4.7 Cursor cloud agents and Grok

- Cursor cloud agents "run in isolated VMs in the cloud with full development environments", "can also use computers to control the desktop and browser", and "produce screenshots, videos, and logs" (https://cursor.com/docs/cloud-agent, undated). Out of scope for v1 (issue #1, Ovi, 2026-11-07).
- Grok Build's documented features (skills, plugins, MCP servers, hooks, sandbox, subagents, headless CLI) include no browser or screenshot tool; browser access would come through third-party MCP servers (https://docs.x.ai/llms.txt, undated; **unverified** beyond the absence in the index). Grok Bot: "Your Bots work from a persistent cloud computer with a browser, command line, and filesystem"; one computer-use task per Bot screen at a time (https://docs.x.ai/grok-bot/computer-and-apps, undated). It is xAI's hosted computer, not a tool our worker can call.

### 4.8 Other options, one line each

- Browser Use: cloud browsers at $0.02 per browser hour, a Claude Code skill (`uv tool install browser-use`, `browser-use skill install`) and the open-source Browser Harness (one tool over raw CDP) (https://docs.browser-use.com/cloud/tutorials/integrations/claude-code, modified 2026-10-23; https://browser-use.com/browser-harness, undated).
- Puppeteer 25.16.0: headless by default, Chrome or Firefox over CDP or WebDriver BiDi (https://pptr.dev/, undated; npm 2026-10-22).
- Lightpanda: "no graphical rendering", so no pixel screenshots; not a fit (https://lightpanda.io/, undated).
- Steel: self-hostable headless browser API; Launch $0 plus usage, browser hours $0.10 (https://steel.dev/pricing, undated). Hyperbrowser: Free 1 concurrent session, $0.10 per browser hour (https://www.hyperbrowser.ai/pricing, undated).

### 4.9 Rendering on Linux headless: what matters for faithful screenshots

- "Browser rendering can vary based on the host OS, version, settings, hardware, power source (battery vs. power adapter), headless mode, and other factors." Snapshot names carry the platform (`chromium-darwin`, `chromium-linux`) because "Screenshots differ between browsers and platforms due to different rendering, fonts and more" (https://playwright.dev/docs/test-snapshots, undated). Forge and the MacBook will not produce pixel-identical screenshots; a baseline belongs to one machine.
- Fonts Playwright installs on Ubuntu 24.04 with `install --with-deps`: Noto Color Emoji, Unifont, Liberation, IPAfont Gothic, WQY ZenHei, TLWG Loma, FreeFont, plus fontconfig and X fonts (https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/registry/nativeDeps.ts, read 2026-11-07). Without them, text falls back to distro fonts and emoji render as boxes.
- Docker image `mcr.microsoft.com/playwright:v1.64.1-noble` (Ubuntu 24.04) includes browsers and system deps; run with `--ipc=host`; root disables the Chromium sandbox (https://playwright.dev/docs/docker, undated).
- Playwright ships a separate "chromium headless shell" for headless mode and a regular Chromium for headed; the `chromium` channel opts into new headless (real Chrome). Since Chrome 132 the old headless mode is a standalone binary, `chrome-headless-shell` (https://playwright.dev/docs/browsers, undated; https://developer.chrome.com/docs/chromium/headless, 2024-10-21). The starter's `page:shots` already uses `channel: "chrome"`, which is the real browser.
- Device scale: Playwright MCP `scale: "css"` gives CSS-pixel screenshots, "device" uses the device pixel ratio; `agent-browser set viewport <w> <h> 2` for retina; Chrome DevTools MCP `emulate viewport '<w>x<h>x<dpr>'` (sources above). One DPR for both machines keeps screenshots comparable.

## 5. What vision models judge well and badly on web page screenshots

No source gives one "VLMs are X% accurate at web defect detection" number. The closest direct benchmarks are UI-Lens (CVPR 2026), DesignBench (2025), AUV-Bench (2026) and UIClip (2024). Models tested are mostly Claude 3.5 to Opus 5, GPT-4o to GPT-5.x and Gemini 2.5 Pro; no Claude 5.5 benchmark exists yet (**unverified** for the current models).

| Defect class | How reliable | Key evidence | Better source of truth |
| --- | --- | --- | --- |
| Gross layout break (collapsed column, nav stacked, empty section) | Likely visible, no measured rate | DesignBench average issue identification 0.27 across six issue types (https://arxiv.org/abs/2506.06251, 2025-06-06, v3 2026-03-15) | Screenshot plus a11y tree |
| Subtle misalignment, broken grid | Near random | Misalignment "remain[s] challenging for all tested approaches" (https://dl.acm.org/doi/full/10.1145/3746058.3758415, 2025-09-27); alignment the hardest indicator in AesEval-Bench (https://arxiv.org/html/2603.01083, 2026-03-01) | `getBoundingClientRect` geometry |
| Text overflow, clipped content | Near random unless there is a visible symbol | UI-Lens task-average F1 20.36% text overflow, 31.21% container overlap, "performance is near random"; visible ellipsis easiest at 75% (https://openaccess.thecvf.com/content/CVPR2026/html/Xiang_UI-Lens_Assessing_General_MLLMs_Potential_to_Automate_UI_Display_Quality_CVPR_2026_paper.html, June 2026) | `scrollWidth > clientWidth` on the document and on elements |
| Color contrast (WCAG ratio) | No. Coarse "looks faint" only | No primary source shows a VLM computing a ratio; frontier models' color judgments are "not reliably calibrated" to measured color differences (https://arxiv.org/abs/2610.40212v1, 2026-10-29); contrast is the weakest localization indicator in AesEval-Bench | axe-core `color-contrast` on computed styles |
| Spacing and padding consistency | Relative "these differ" sometimes; absolute pixel values no | UIClip: GPT-4V picked the better of two UIs with margin and padding jitter 51.58% of the time, "around the level of random guessing" (https://arxiv.org/html/2404.12500, 2024-04-18); BlindTest: GPT-4o 50% on simple geometry, not improved by resolution (https://arxiv.org/html/2407.06581, 2024-07-09) | DOM geometry; the starter's seam and edge test |
| Duplicate consecutive sections | No benchmark (**unverified**) | Nearest: UI-Lens text inconsistency F1 10.61%, the weakest category; text reading itself is strong (Design2Code text match 97.4, https://arxiv.org/html/2403.03163v3, 2024-03-05) | DOM rule on adjacent section type or heading |
| Image fit (broken icon, placeholder, stretched, bad crop) | Categorical cues (broken icon, grey box) likely caught; aspect and crop judgments weak | UI-Lens "Undisplayed Content" mean F1 57.78%, the best category; BLINK object localization GPT-4o 56% vs humans 98% (https://arxiv.org/html/2404.12390, 2024-04-18) | `naturalWidth/naturalHeight` vs rendered box, `object-fit`; Lighthouse image-aspect-ratio |
| Copy errors (typos, lorem ipsum, wrong brand) | Body and heading text read reliably at viewport scale; small footer text in a downscaled full-page shot not | Design2Code text 97.4; VisualWebBench element OCR Claude 3 Sonnet 89.2 (https://arxiv.org/html/2404.05955, 2024-04-09); OCRBench v2 most models below 50/100 with failures in small and fine text (https://arxiv.org/html/2501.00321v1, 2025-01-01) | grep over `document.body.innerText`; cspell with a project dictionary |
| Small text and tiny controls | Unreliable under about 10 px after resizing | "a 16px checkbox on a 3840x2160 display becomes roughly 5px at 1280x720" (https://claude.com/blog/best-practices-for-computer-and-browser-use-with-claude, 2026-05-13); zoom action exists to read "small text or dense UI that isn't legible in a downscaled full screenshot" (https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool, undated) | Viewport-sized shots; crop or zoom |
| Counting cards or items | Fine to about five; unreliable past six or with mixed types | Anthropic: counts "might not always be precisely accurate" (https://docs.claude.com/en/docs/build-with-claude/vision, undated); BLINK counting GPT-4o 51.67% vs humans 93.75%; VLMCountBench best 0.60 (https://arxiv.org/html/2510.04401, 2025-10-06) | Count in the DOM |
| Overall aesthetic quality vs a designer | Moderate; better pairwise or by rubric than by one score | See 5.10 | Reference design plus rubric |

### 5.10 Agreement with human designers

- AUV-Bench (1,395 web UIs, built with professional designers, 12 models): holistic aesthetic scoring Spearman 0.56 for the best model (Claude Opus 5), "moderate agreement"; defect detection balanced accuracy 91.1% but localization F1@0.5 36.7% and exact diagnosis-chain success 24.7% at best (https://arxiv.org/html/2609.34854v1, 2026-09-28). Models know something is off far more often than they can say what and where.
- A single-score judge agreed with human web-UI preferences 48.5%; a multi-dimensional rubric judge 69.5% (Claude 4.5 Sonnet as critic) (https://arxiv.org/html/2604.05839v1, 2026-04-07). MLLM-as-a-Judge: about 70% human agreement on scoring, 79% on pair comparison (https://arxiv.org/pdf/2402.04788, 2024-06-12). DesignBench: the judge matched human verdicts 91 to 95% when grading a fix against a detailed rubric (DesignBench, above).
- UIClip: designers' own inter-rater agreement was Krippendorff alpha 0.37, so the ceiling for any judge is low (UIClip, above).
- Why models fail at boundaries: Claude processes images as 28x28 pixel patches (https://docs.claude.com/en/docs/build-with-claude/vision, undated), OpenAI as 32 px patches (https://platform.openai.com/docs/guides/images-vision, undated); a few-pixel offset is below the patch grain, and both vendors list spatial reasoning and counting as limitations on their vision pages.

### 5.11 Mitigations that primary sources support

- Viewport-sized screenshots, not one tall capture. Claude's standard tier caps the long edge at 1,568 px (1,568 visual tokens); the high-resolution tier (Claude 4.7 and later) at 2,576 px (4,784 tokens); larger images are downscaled (vision docs, undated). A 1440x6000 page shrinks about 3.9x (standard) or 2.3x (high-res); 14 px body text becomes 3.6 or 6 px. Derived from the published rule.
- Set the image block's `transformations` to reject oversized images instead of silently downscaling (https://docs.claude.com/en/docs/build-with-claude/vision-coordinates, undated).
- Pair the screenshot with the accessibility tree or DOM. Playwright MCP: "the default snapshot-based approach is more reliable and token-efficient" (https://playwright.dev/docs/getting-started-mcp, undated). Anthropic's browser toolset: "a tree read of a typical page often costs fewer input tokens than a screenshot" (https://docs.claude.com/en/docs/agents-and-tools/tool-use/browser-use-tool, undated). QA Wolf asserts layout via `getBoundingClientRect`, not screenshots (https://www.qawolf.com/blog/three-principles-for-testing-generative-ai-applications, 2026-01-23).
- Give a reference. Claude Code best practices list "a browser screenshot next to the mockup" as a check and say "ask Claude for evidence: the command it ran and its output, or the screenshot" (https://code.claude.com/docs/en/best-practices, undated). OpenAI's Codex guide: "compare the implementation back to the screenshots, not just whether the page builds" (https://developers.openai.com/codex/use-cases/frontend-designs, undated).
- Rubric per dimension, pairwise where possible, short specific assertions. Momentic: "Keep assertions short and specific. Aim for under 20 words" and name the region (https://momentic.ai/docs/core-concepts/writing-assertions, undated). DesignBench recommends stating the suspected problems to the model because unguided detection is weak.
- Crop or zoom for fine detail: giving GPT-4o a crop raised TextVQA accuracy from 65.76 to 75.63 (https://arxiv.org/html/2502.17422v1, 2025-02-24). Anthropic's internal tiling test only measured click accuracy and found no gain there (blog, 2026-05-13); legibility tiling rests on the resize math, not on a vendor experiment.
- Self-consistency: judge consistency on pair comparison was 0.675 for GPT-4V (MLLM-as-a-Judge), which argues for more than one pass, but no source quantifies the gain on UI defects (**unverified**).
- Specialized detectors beat general VLMs on measurable classes: OwlEye and Nighthawk (trained CNNs, 2020 and 2022) detect text overlap, occlusion and missing images at about 84 to 85% precision and recall (https://dl.acm.org/doi/10.1145/3324884.3416547, 2020; https://arxiv.org/abs/2205.13945, 2022-05-27); GUIPilot 94.5% precision on mock-up vs implementation inconsistencies (https://arxiv.org/abs/2506.07385v1, 2025-06-09).

## 6. Deterministic complements

### 6.1 Screenshot diffs need a baseline

- Playwright `expect(page).toHaveScreenshot()`: "On first execution, Playwright test will generate reference screenshots. Subsequent runs will compare against the reference." Options: `threshold` (per-pixel color difference, default 0.2), `maxDiffPixels`, `maxDiffPixelRatio`, `fullPage`, `mask`, `animations` (default "disabled" on the assertion, "allow" on plain `page.screenshot()`), `caret`, `scale`, `stylePath`; update with `--update-snapshots` (https://playwright.dev/docs/test-snapshots and https://playwright.dev/docs/api/class-pageassertions, undated). Engine: pixelmatch 8.0.0 (npm, 2026-10-06). Free, local.
- Argos: Hobby $0 forever, up to 5,000 screenshots a month, private repos and commercial work allowed; Pro from $100/mo with 35,000 screenshots, extra $0.004 each (https://argos-ci.com/pricing, undated, read 2026-11-07). "Argos uses deterministic pixel diffing, not AI-based visual comparison", built on odiff (https://argos-ci.com/docs/diff-algorithm, undated). A first build is an "orphan build" with no baseline; a screenshot with no match is reported as "added" (https://argos-ci.com/docs/baseline-build, undated). Its AI feature is review through an MCP server and CLI, not detection (https://argos-ci.com/docs/review-builds-with-ai-agents, "last updated 3 months ago"). Playwright SDK `@argos-ci/playwright` 7.8.0, `fullPage` defaults to true (https://argos-ci.com/docs/playwright, undated).
- Chromatic: Free 5,000 snapshots a month, Chrome only; Starter $179/mo for 35,000; Playwright support through `@chromatic-com/playwright` 1.0.0; first build "establishes baselines" (https://www.chromatic.com/pricing, /docs/playwright/, /docs/storybook/, undated).
- Percy: 5,000 free monthly screenshots; Desktop $199/mo for 10,000, extra $0.036 each (https://www.browserstack.com/docs/percy/overview/plans-and-billing and https://www.browserstack.com/pricing?product=percy, undated). Its "Visual Review Agent" summarizes diffs and flags potential bugs, paid plans only, comparisons under 13,500 px tall (https://www.browserstack.com/docs/percy/ai-agents/visual-review-agent/overview, undated).
- Applitools Eyes: "Visual AI" inside the comparison, Starter $667/mo paid annually for 1,000 page checkpoints; still baseline-based (https://applitools.com/pricing/, undated). Lost Pixel: "joining Figma ... sunsetting the product" (https://github.com/lost-pixel/lost-pixel README, undated). BackstopJS needs `backstop reference` first; last release 2024-09-07 (README; npm).
- Consequence for Ovi: most pages are new builds. A diff judges nothing on the first build. Its value starts after Ovi approves a version: later changes to shared sections or tokens get caught without a model.

### 6.2 Accessibility: axe-core

- axe-core 4.14.0 (2026-10-05) and `@axe-core/playwright` 4.14.0 (2026-10-15) (npm). Default-ish set: 64 WCAG 2.x A/AA rules plus 27 best-practice rules (https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md, undated). Claim: "It returns zero false positives (bugs notwithstanding)" (README, undated). Results in four buckets; `incomplete` means "needs review" (doc/API.md, undated).
- `color-contrast` cannot decide 1:1 colors, CSS gradients, pseudo-element backgrounds, border-made backgrounds, overlap by a foreground element, or elements moved off-screen; those land in `incomplete` and "require a manual review" (https://dequeuniversity.com/rules/axe/4.10/color-contrast, undated). Text over hero photos, common on marketing pages, will land there and needs the model or Ovi.
- Coverage: Deque says automated testing finds 57% of issues, from "over 2,000 audits" (https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/, 2021-03-10). Vendor study.
- Playwright: `new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa']).analyze()` (https://playwright.dev/docs/accessibility-testing, undated). Run time: average pages are fine, pages with more than 50,000 elements "run over 10s" (doc/API.md, undated). Lighthouse's accessibility score is a weighted average of axe audits, so running both is redundant (https://developer.chrome.com/docs/lighthouse/accessibility/scoring, 2025-10-22). `agent-browser a11y` also runs axe (section 4.5).

### 6.3 Lighthouse

- Lighthouse 13.6.0 (npm, 2026-10-27), Node 22+. CLI: `lighthouse <url> --quiet --chrome-flags="--headless" --output=json`, `--only-categories`, `--extra-headers` for a bypass header (https://github.com/GoogleChrome/lighthouse README, undated). "After 30 to 60 seconds, Lighthouse gives you a report" (https://developer.chrome.com/docs/lighthouse/overview, undated).
- Performance scores are noisy; "The median Lighthouse score of 5 runs is twice as stable as 1 run" (docs/variability.md, undated). Accessibility, SEO and best-practices audits are pass or fail.
- Visually relevant audits: properly sized images, image aspect ratio ("more than a few pixels difference to the expected dimension"), font-display, tap targets under 48x48 px, CLS diagnostics listing images without width and height (https://developer.chrome.com/docs/lighthouse/best-practices/image-aspect-ratio, 2019-05-02; https://developer.chrome.com/docs/lighthouse/seo/tap-targets, 2019-05-02; https://web.dev/articles/optimize-cls, 2025-02-07).
- Lighthouse CI `@lhci/cli` 0.16.0 (2026-11-02) with `assert` presets and `numberOfRuns` (https://github.com/GoogleChrome/lighthouse-ci/blob/main/docs/getting-started.md, undated).

### 6.4 DOM rules in `page.evaluate`

Playwright runs a function in the page and returns serializable values (https://playwright.dev/docs/evaluating, undated); `page.on('console')`, `page.on('pageerror')`, `page.on('requestfailed')`, and since 1.56 `page.consoleMessages()` and `page.pageErrors()` (https://playwright.dev/docs/api/class-page, undated). The API facts are documented; the rules themselves are standard practice and no primary source documents them as a recipe (**unverified** as published recipes).

- Horizontal page overflow: `documentElement.scrollWidth > clientWidth`; "If the element's content can fit without a need for horizontal scrollbar, its scrollWidth is equal to clientWidth" (https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollWidth, undated). Then walk elements whose `getBoundingClientRect().right > clientWidth` to name the culprit. The starter's smoke test already asserts the page-level part.
- Clipped text: same comparison on elements with `overflow: hidden`.
- Broken images: `img.complete` is true for a broken image too (https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/complete, undated); the practice is `complete && naturalWidth === 0`, plus `requestfailed` and non-2xx image responses.
- Aspect distortion: compare `naturalWidth/naturalHeight` with the rendered box unless `object-fit` is cover or contain; Lighthouse does the same (6.3). `next/image` `width` and `height` "represent the intrinsic image size" and do not set the rendered size (https://nextjs.org/docs/app/api-reference/components/image, undated).
- Lazy images: scroll to the bottom first, then check `complete` (https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/loading, undated). Next.js warns in dev when an LCP image lacks `loading="eager"` (https://github.com/vercel/next.js/blob/canary/packages/next/src/shared/lib/get-img-props.ts, read 2026-11-07).
- Duplicate consecutive sections: compare adjacent sections by the component type the starter emits or by first heading text. Custom code; the starter already exposes section keys in `page:shots` output.
- Placeholder copy: regex over `document.body.innerText` for "lorem ipsum", "TODO", "Heading goes here" and the starter's default copy. Custom code.
- Hydration errors: React 418 "Hydration failed because the server rendered %s didn't match the client", 425 "Text content does not match server-rendered HTML" (https://react.dev/errors/418 and /425, undated); Next.js lists common causes (https://nextjs.org/docs/messages/react-hydration-error, undated). Match console text.
- Fonts: wait for `document.fonts.ready`, then `document.fonts.check()` for brand fonts (https://developer.mozilla.org/en-US/docs/Web/API/FontFaceSet/status, undated).

### 6.5 Copy and content checks

- cspell 10.4.1 (npm, 2026-11-06) checks files, so dump the page text first and keep a project dictionary of brand and camp names (https://cspell.org/, undated).
- Sanity validation rules (`required`, `min`, `max`, `custom`) block publishing on errors and warn otherwise (https://www.sanity.io/docs/validation, undated): the place for "no empty hero heading" and "alt required on meaningful images", so bad content never reaches the page.
- `eslint-config-next` catches code patterns such as `<img>` instead of `next/image`, not rendered output (https://nextjs.org/docs/app/api-reference/config/eslint, undated).

### 6.6 Component-level visual tests

Storybook positions visual tests as snapshots of every story against "last known 'good' snapshots" through the Chromatic addon (https://storybook.js.org/docs/writing-tests/visual-testing, undated); the old test-runner is no longer supported (https://github.com/storybookjs/test-runner README, undated). It tests sections in isolation, which fits the starter's section library and does not answer "does this assembled page read well". The starter has no Storybook today.

## 7. Cost per page: tokens, dollars, time

### 7.1 Anthropic models and prices (per million tokens, list price)

- Current lineup: Claude Fable 5.1, Opus 5.5, Sonnet 5.5, Haiku 5.5; all take image input (https://docs.claude.com/en/docs/about-claude/models/overview, undated, read 2026-11-07).
- Fable 5.1 $10 in / $50 out; Opus 5.5 $4 / $20; Sonnet 5.5 $2 / $10; Haiku 5.5 $0.10 / $0.50 for prompts up to 100,000 tokens ($0.50 / $2.50 above). Batch API is half price. Cache read is 0.1x base input (0.025x on Fable 5.1, 0.05x on Opus 5.5 and Sonnet 5.5); 5-minute cache write 1.25x; "The presence/absence of images anywhere in the prompt invalidate[s] the cache" (https://docs.claude.com/en/docs/about-claude/pricing and https://docs.claude.com/en/docs/build-with-claude/prompt-caching, undated, read 2026-11-07).
- Tokenizer note: "Claude 4.7 and later models ... produces approximately 30% more tokens for the same text" (pricing page).

### 7.2 Image tokens

- Rule: one visual token per 28x28 pixel patch, `⌈width/28⌉ × ⌈height/28⌉`. High-resolution tier (Claude 4.7 and later): max long edge 2,576 px, max 4,784 tokens. Standard tier: 1,568 px, 1,568 tokens. Examples on the page: 1092x1092 = 1,521 tokens; 1920x1080 = 1,560 (standard, downsized) or 2,691 (high-res) (https://docs.claude.com/en/docs/build-with-claude/vision, undated, read 2026-11-07). The older `width*height/750` formula is no longer on the page.
- Computed with that rule: 1280x800 desktop = 1,334 tokens; 768x1024 tablet = 1,036; 390x844 phone = 434; 1440x1000 (the starter's desktop shot) = 52 x 36 = 1,872; a 1280x5000 full page = about 840 (standard, 3.2x shrink) or 2,208 (high-res, 1.9x shrink). A full-page shot is cheaper than viewport shots and loses detail.
- Request limits: 100 images per API request on 200k-context models, 600 otherwise; screenshots returned to the computer use and browser use toolsets are not downscaled, oversized ones are rejected (vision page). Computer use guidance: 1280x800 or 1366x768 for web apps, avoid above 1920x1080; each screenshot "roughly 1,000–1,800 input tokens" (https://docs.claude.com/en/docs/agents-and-tools/tool-use/computer-use-tool, undated).
- For comparison: OpenAI patch models use 32 px patches, a 1280x800 image at high detail is about 1,200 tokens on gpt-6-astra (https://platform.openai.com/docs/guides/images-vision, undated); Gemini bills 258 tokens per 768x768 tile, so 1280x800 = 1,548 and 390x844 = 2,064 tokens (https://aistudio.google.com/docs/image-understanding, undated). xAI Grok 4.7 accepts images; per-image token cost is not published (https://docs.x.ai/docs/guides/image-understanding, 2026-05-30).

### 7.3 Dollars per page, one request

Assumptions: three viewport screenshots (1280x800, 768x1024, 390x844) = 2,804 image tokens; 6,000 tokens of accessibility tree; 2,000 tokens of prompt and rubric; 1,500 output tokens; no caching; list prices above.

| Model | Input 10,804 tokens | Output 1,500 tokens | Per page |
| --- | --- | --- | --- |
| Fable 5.1 | $0.108 | $0.075 | $0.18 |
| Opus 5.5 | $0.043 | $0.030 | $0.07 |
| Sonnet 5.5 | $0.022 | $0.015 | $0.04 |
| Haiku 5.5 | $0.001 | $0.001 | $0.002 |

Caveats: thinking is adaptive and always on for Fable 5.1 and Opus 5.5, and thinking tokens bill as output, so 1,500 is a floor (models overview). A real Claude Code worker takes several turns (navigate, shoot, snapshot, judge) and resends context; a rough six-turn estimate on Opus 5.5 with automatic caching is about $0.11 per page. The Claude Code system prompt and tool schemas add input per turn; their size is not published (**unverified**). Claude Code's published average is "around $13 per developer per active day" (https://code.claude.com/docs/en/costs, undated). The Agent SDK result message carries `total_cost_usd` / `costUSD`, `duration_api_ms` and per-model usage, "client-side estimates" (https://docs.claude.com/en/api/agent-sdk/cost-tracking, undated), which is how the prototype can record tokens per page.

### 7.4 Time per page

- Lighthouse: 30 to 60 s (https://developer.chrome.com/docs/lighthouse/overview, undated).
- axe-core: average pages are not a concern; more than 50,000 elements "run over 10s" (axe-core doc/API.md, undated).
- Model output: Artificial Analysis measures Opus 5.5 at 116 output tokens/s, Sonnet 5.5 at 151, Haiku 5.5 at 235, so 1,500 output tokens take about 13 / 10 / 6.5 s plus thinking; their time-to-first-answer figures are at max effort and not representative of a short judging request (https://artificialanalysis.ai/models/claude-opus-5-5, -sonnet-5-5, -haiku-5-5, undated). Anthropic publishes no latency numbers (https://docs.claude.com/en/docs/test-and-evaluate/strengthen-guardrails/reduce-latency, undated).
- Playwright screenshot latency: not published (**unverified**). The starter's `page:shots` waits 1.5 s after load plus 100 ms per section.

### 7.5 Browser tool token overhead

- Browser Use's comparison (a competitor's benchmark, one run, "Oct 14", year not shown): same model, same 100 tasks, input tokens per task: Browser Harness 2.1M ($0.042), agent-browser 3.3M ($0.056), Playwright MCP 4.4M ($0.066), Chrome DevTools MCP 6.7M ($0.097); "Playwright MCP was slightly faster" (https://browser-use.com/browser-harness, undated, read 2026-11-07). These are agent tasks with many steps, not single-page judging; the ratios are the useful part.
- agent-browser: snapshot "~200-400 tokens vs ~3000-5000 for full DOM" (https://agent-browser.dev/, undated). Playwright MCP: user-reported snapshots of 50 KB to 540 KB on complex pages (issue #1233, 2025-11-30); `--image-responses omit` keeps screenshots out of context (README). Stagehand caches act/observe/extract results server-side so repeats cost no tokens (https://docs.stagehand.dev/best-practices/caching, undated).
- Playwright MCP's README says the CLI route is more token-efficient than MCP for coding agents (section 4.1). A script that writes screenshots and a JSON report to disk, which the worker then reads selectively, is the cheapest shape in tokens; this follows from the sources and is not a measured claim.

### 7.6 Vendor "AI QA" prices for scale

QA Wolf $1 per web test run (https://www.qawolf.com/pricing, undated); Momentic $0.0125 per test step, $0.025 per AI step, hosted browser $0.005/min (https://momentic.ai/pricing, undated); Applitools Starter about $0.67 per page checkpoint of monthly quota (https://applitools.com/pricing/, undated); Argos extra screenshots $0.004 (section 6.1). No vendor publishes minutes per page (**unverified**).

## 8. The pstack verification skill (Lauren Tan)

- The rule: "if an agent can't verify its own work, nothing else matters. You remain the bottleneck." A verification skill is "critical infrastructure rather than 'just' a skill" (https://x.com/poteto/article/2094457600259842065, 2026-08-31).
- Shape: a small per-app CLI ("Build the Lever": tools, not markdown) with commands for inspection (`snapshot`, `screenshot`, `components`), navigation, interaction, performance (`trace`, `wait-settle`), streaming (`console`, `network-log`) and health (`doctor`, `cleanup`); plus a Feature Map, a `references/features` folder with a README index and one file per feature (what it is, how to reach it, how to drive it, what proves it works). For web apps she points at the Chrome DevTools Protocol. `/create-verification-skill` generates both; `/maintain-verification-skill` runs at least daily (same article; https://github.com/cursor/plugins/blob/main/pstack/skills/create-verification-skill/SKILL.md and .../maintain-verification-skill/SKILL.md, read 2026-11-07).
- Proof standards in the generator: launch to a usable state from empty data, a read-only `doctor` check, stable handles (ARIA labels, data attributes) over coordinates, capture "the action and the resulting state, not just the final screen", verify side effects, keep the evidence after cleanup in a named place, and run the generated skill once end to end before calling it done (create-verification-skill SKILL.md).
- Part 2 uses the skill for prototyping visual options: build two or three variants behind a switcher, drive them with the skill, take screenshots of each for the human to choose from (https://x.com/poteto/article/2097732320606507506, 2026-09-09). The inverse pyramid puts deterministic checks before prose and human review: "very token efficient ways to catch issues ahead of time" (https://x.com/poteto/status/2111133080526495985, 2026-10-16).
- What it does not say: which browser tool, which model, or how a visual verdict is scored. The example repo is a fictional desktop app (https://github.com/poteto/verification-skill-example, read 2026-11-07). For the starter, `page:shots` plus the smoke test is already most of such a CLI; the Feature Map would be the page record and the section rules in `pages.md`.

## 9. Facts the prototype ticket (#12) needs

1. Pages: five to ten from CAC or STB, judged on the worktree dev server in draft mode, which is what `page:shots` already does and what avoids Vercel preview protection (section 3).
2. Viewports: the starter uses 1440x1000 and 390x844. A 1440-wide shot costs 1,872 visual tokens and fits both resolution tiers; adding a 768x1024 tablet shot costs 1,036 more (7.2). Pick one DPR for both machines (4.9).
3. Per-section shots already exist. The model gets legible text when each image stays near viewport size; a full-page capture of a long page shrinks 2 to 4x (5.11).
4. Deterministic layer to run first and record separately: the smoke test, the DOM rules of 6.4 (overflow culprit, broken and distorted images, duplicate adjacent sections, placeholder copy, console and hydration errors), axe-core with `wcag2a,wcag2aa`, optionally Lighthouse with `--only-categories=accessibility,best-practices` to skip the noisy performance score (6.2, 6.3).
5. Model input per page: the per-section screenshots, the accessibility tree or `page:text` output, the page plan from Basecamp as the reference, the site's section rules, and a rubric with one question per defect class; ask for structured output per section with a confidence (5.11). Pairwise questions where a reference exists.
6. Metrics to record per page, as the ticket asks: agreement with Ovi, misses, false alarms, time, tokens and dollars. Tokens come from the Agent SDK result (`costUSD`, `modelUsage`) or `/usage` in Claude Code (7.3). Expect false alarms on intentional white space and asymmetric layouts (UI-Lens error attribution, 5) and on text over photos from axe's `incomplete` bucket (6.2).
7. Separate Ovi's verdicts into defects and taste changes when comparing. The benchmarks predict high agreement on "something is wrong here" (91% balanced accuracy), weak agreement on exactly what and where (25 to 37%), and moderate agreement on taste (Spearman 0.56) (5.10).
8. Two candidate browser routes worth timing against each other: the starter's own script extended (lowest tokens, already knows drafts) and `agent-browser` or `@playwright/cli` with skills (the general-purpose routes their vendors recommend for coding agents) (section 2).
9. Expected cost per page: $0.04 to $0.11 on Sonnet 5.5 or Opus 5.5 at list price; a day of 30 pages is under $4 (7.3). Time: under a minute per page without Lighthouse, one to two minutes with it (7.4), both unmeasured until the prototype runs.
10. No baseline exists for new pages, so no screenshot-diff tool can judge the first build; Playwright `toHaveScreenshot` or Argos Hobby become useful only after Ovi approves a page (6.1).

## 10. Gaps (unverified)

- No benchmark measures VLM detection of duplicate adjacent sections, lorem ipsum, wrong brand names, wrapped navigation or broken grids as a class; DesignBench and UI-Lens are the nearest.
- No UI-defect benchmark covers Claude Sonnet 5.5, Opus 5.5 or Fable 5.1; the closest Claude data is Claude 3.7 (DesignBench), Claude 4.5 Sonnet as critic, and Claude Opus 5 (AUV-Bench).
- UI-Lens per-model numbers come from a mirror page; the CVPR PDFs returned 403. The abstract figures above are from the CVPR page itself.
- No source quantifies the gain from multiple passes or confidence scores on UI defects.
- Anthropic publishes no Playwright pattern for the Agent SDK or Claude Code, no per-request Claude Code cost, no model latency figures, and no size for the Claude Code system prompt and tool schemas.
- Claude in Chrome under a virtual display, and any browser-specific rate limits.
- Vercel's own agent-browser vs Playwright MCP token comparison; the blog URL returns 404. Official Playwright MCP snapshot sizes.
- Playwright screenshot latency, axe-core and Lighthouse CLI per-page times.
- Browserbase cloud host OS; Stagehand v4 `agent()` method; Chrome DevTools MCP OS support statement; Grok Build browser tools; Cursor cloud agent browser binary.
- Percy paid tiers beyond the two shown, Applitools free tier, Meticulous pricing, Lost Pixel sunset date, whether Chromatic TurboSnap applies to Playwright archives.
- Gemini prices were read through a summarizer; re-check before quoting.
- The DOM rules in 6.4 are standard practice built on documented APIs; no primary source publishes them as recipes.
