# Glossary

Terms of the AI Business OS. Shape only; no implementation detail.

- **Chief** (chief of staff): the one agent Ovi talks to almost all the time. It keeps the Project state current, is the single writer in Basecamp, reads the inbound channels, and delegates work to Workers. It never starts work from a client message.
- **Worker**: an agent that does one piece of delegated work on its own machine and context: for example a Builder or a Verifier. Workers never write to Basecamp and never talk to Ovi or a client; a Worker with a question asks the Chief.
- **Brief**: what the Chief hands a Worker: the intent, the spec, the plan, the quality standards and the facts the job needs. A Worker reads its Brief and the repository it works in; it never reads Basecamp or the inbound channels.
- **Hand-back**: what a Worker returns to the Chief when it stops: the deliverable (a pull request, a draft document) and a report. A Builder's report says how it tested, how to undo, what it spent, and lists anything unfinished with the Justified stop for each. A Verifier's report is the evidence.
- **Justified stop**: a Worker stops or leaves work unfinished only for one of two reasons, named in the Hand-back: a rule Ovi gave that requires the stop, or a physical impossibility. "I was not sure" and "out of scope" are not stops.
- **Production**: a client's published website on its own domain, seen by the client's customers. A `*.vercel.app` URL is never Production, whatever branch built it; what the client sees there is a two-way door, what their customers see on the live domain is a one-way door.
- **Clark**: the Chief's name in Basecamp. Every Basecamp write by the Chief is by Clark; a write under any other agent name breaks the one-writer rule. Acting as Ovi (in Ovi's name) needs Ovi's express authorization in chat.
- **Builder**: the Worker that produces a change (code, content, document).
- **Verifier**: the Worker that judges a Builder's result against the intent, spec, plan and quality standards, and reports evidence. It never sees the Builder's reasoning or conversation. The Chief decides from the evidence.
- **Becky**: the Worker that prepares the month-end business paperwork. Reads the money and bookkeeping systems and Drive, writes a draft package; never a repository, never a send. Ovi is its verifier: he checks and sends.
- **Retoucher**: the Worker that edits photos on Ovi's request. Reads client assets, writes edited images; never a repository, never money. Ovi accepting the image is the definition of good work; no Verifier, no documentation.
- **Exception**: Ovi's per-action, tightly scoped "yes, do this as me" in chat. It covers one action once and never becomes standing permission; a recurring exception becomes a new rule of engagement instead.
- **Rules of engagement**: the standing rules each role works under: what it may read and write, what it decides alone, what good work is, and what is out of bounds. Only Ovi changes them; no agent edits its own.
- **Hook**: an event from a system the Chief watches (Basecamp first) that wakes the Chief to re-read the item and update the Project state. A Hook never starts work; moving a project forward is Ovi's decision, taken in review with the Chief.
- **First mile**: Ovi's requests to the Chief. Client messages are never the first mile: Ovi vets every client request and decides whether it becomes work.
- **Project state**: the entirety of the data that shows where a project is now: status of the work, plans, tasks, schedule, what is built and what remains, what stops us, client communication, contracts, invoices, everything about the project. It changes over time and the changes are tracked; Basecamp holds it and its history.
- **Source of truth**: Basecamp, for projects, tasks and Project state, read and written by Ovi and the Chief. One tool only; the Airtable tracker is frozen.
- **Gate**: a point in the loop where a person must approve before the work continues (intent, spec, plan, merge, send). Which gates need Ovi depends on the Risk rating and on the phase.
- **Risk rating**: the judgment of how much a change needs Ovi: one-way or two-way door (how hard to recover), blast radius, and a RICE-style score.
- **Calibration**: the Chief answers a spec grilling as if it were Ovi, then compares with Ovi's real answers; when the differences for a class of change stay small, that grilling is delegated to the Chief.
- **Daily batch check**: Ovi's one visual review per day over a list of pages, replacing a check before each merge.
- **Deterministic test first**: a repeated mistake becomes an automated test the agent runs itself before any stochastic (agent or human) review.
