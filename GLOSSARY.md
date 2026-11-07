# Glossary

Terms of the AI Business OS. Shape only; no implementation detail.

- **Chief** (chief of staff): the one agent Ovi talks to almost all the time. It keeps the Project state current, is the single writer in Basecamp, reads the inbound channels, and delegates work to Workers. It never starts work from a client message.
- **Worker**: an agent that does one piece of delegated work on its own machine and context: for example a Builder or a Verifier. Workers never write to Basecamp.
- **Builder**: the Worker that produces a change (code, content, document).
- **Verifier**: the Worker that judges a Builder's result against the intent, spec, plan and quality standards, and reports evidence. It never sees the Builder's reasoning or conversation. The Chief decides from the evidence.
- **First mile**: Ovi's requests to the Chief. Client messages are never the first mile: Ovi vets every client request and decides whether it becomes work.
- **Project state**: the entirety of the data that shows where a project is now: status of the work, plans, tasks, schedule, what is built and what remains, what stops us, client communication, contracts, invoices, everything about the project. It changes over time and the changes are tracked; Basecamp holds it and its history.
- **Source of truth**: Basecamp, for projects, tasks and Project state, read and written by Ovi and the Chief. One tool only; the Airtable tracker is frozen.
- **Gate**: a point in the loop where a person must approve before the work continues (intent, spec, plan, merge, send). Which gates need Ovi depends on the Risk rating and on the phase.
- **Risk rating**: the judgment of how much a change needs Ovi: one-way or two-way door (how hard to recover), blast radius, and a RICE-style score.
- **Calibration**: the Chief answers a spec grilling as if it were Ovi, then compares with Ovi's real answers; when the differences for a class of change stay small, that grilling is delegated to the Chief.
- **Daily batch check**: Ovi's one visual review per day over a list of pages, replacing a check before each merge.
- **Deterministic test first**: a repeated mistake becomes an automated test the agent runs itself before any stochastic (agent or human) review.
