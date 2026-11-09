# Visual verification bar: agent verdicts on ten STB pages

Ticket: https://github.com/ovsw/ai-business-os/issues/12. Generated 2026-11-09T09:45 by report.mjs from /work/dev/stb/visual-verification-bar.

## Summary per page and model

| Page | Doc | Sections | Capture | Model | Verdict | Findings (blocker/major/minor) | Taste | Turns | Time | Cache read | Output | Cost |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| /about/alumni | draft | 7 | 16 s | opus-5-5 | fail (0.55) | 10 (0/2/8) | 4 | 45 | 126 s | 983k | 11k | $1.38 |
| /about/alumni | draft | 7 | 16 s | sonnet-5-5 | fail (0.75) | 5 (0/2/3) | 3 | 22 | 32 s | 208k | 4k | $0.42 |
| /parents/guide | draft | 8 | 18 s | opus-5-5 | fail (0.7) | 9 (0/2/7) | 4 | 35 | 97 s | 792k | 10k | $1.06 |
| /parents/guide | draft | 8 | 18 s | sonnet-5-5 | fail (0.75) | 5 (0/1/4) | 4 | 24 | 31 s | 224k | 4k | $0.38 |
| /get-involved | published | 7 | 19 s | opus-5-5 | fail (0.85) | 10 (0/1/9) | 5 | 36 | 96 s | 958k | 9k | $1.05 |
| /get-involved | published | 7 | 19 s | sonnet-5-5 | fail (0.8) | 5 (0/1/4) | 2 | 17 | 29 s | 223k | 4k | $0.36 |
| /donate/impact | draft | 12 | 22 s | opus-5-5 | fail (0.88) | 15 (0/7/8) | 5 | 38 | 126 s | 1211k | 12k | $1.34 |
| /donate/impact | draft | 12 | 22 s | sonnet-5-5 | fail (0.8) | 11 (0/6/5) | 3 | 25 | 48 s | 427k | 7k | $0.48 |
| /donate/memorial | published | 7 | 15 s | opus-5-5 | fail (0.8) | 9 (0/1/8) | 4 | 41 | 106 s | 846k | 10k | $1.15 |
| /donate/memorial | published | 7 | 15 s | sonnet-5-5 | fail (0.6) | 5 (0/2/3) | 4 | 21 | 45 s | 304k | 5k | $0.38 |
| /donate/camperships | published | 6 | 14 s | opus-5-5 | fail (0.6) | 5 (0/1/4) | 5 | 33 | 100 s | 819k | 9k | $1.08 |
| /donate/camperships | published | 6 | 14 s | sonnet-5-5 | fail (0.6) | 3 (0/2/1) | 3 | 19 | 35 s | 209k | 4k | $0.33 |
| /camps/family-camp | published | 5 | 14 s | opus-5-5 | fail (0.6) | 9 (0/1/8) | 3 | 32 | 88 s | 776k | 8k | $0.90 |
| /camps/family-camp | published | 5 | 14 s | sonnet-5-5 | fail (0.55) | 5 (0/1/4) | 3 | 21 | 44 s | 376k | 6k | $0.39 |
| /volunteer/positions | published | 8 | 18 s | opus-5-5 | fail (0.7) | 12 (0/2/10) | 5 | 38 | 119 s | 859k | 11k | $1.09 |
| /volunteer/positions | published | 8 | 18 s | sonnet-5-5 | fail (0.6) | 5 (0/2/3) | 4 | 23 | 46 s | 219k | 5k | $0.38 |
| /dates-and-prices | published | 8 | 19 s | opus-5-5 | fail (0.8) | 8 (0/3/5) | 4 | 39 | 89 s | 770k | 9k | $1.02 |
| /dates-and-prices | published | 8 | 19 s | sonnet-5-5 | fail (0.6) | 5 (0/1/4) | 3 | 19 | 44 s | 303k | 6k | $0.40 |
| /parents/medical-care | published | 9 | 23 s | opus-5-5 | fail (0.6) | 8 (0/1/7) | 4 | 41 | 102 s | 1172k | 9k | $1.37 |
| /parents/medical-care | published | 9 | 23 s | sonnet-5-5 | fail (0.65) | 5 (0/1/4) | 5 | 28 | 55 s | 335k | 6k | $0.47 |

Totals per model: opus-5-5: 10 pages, 10 fail, 95 findings, $11.45 ($1.14/page), 105 s/page; sonnet-5-5: 10 pages, 10 fail, 54 findings, $3.99 ($0.40/page), 41 s/page.

Column "Ovi" is filled in the review session: **agree** (Ovi saw it too), **miss** is a row Ovi adds, **false alarm** (Ovi says it is fine or a taste choice), **taste** (real, but a taste change not a defect).

## Findings per page

### /about/alumni (drafts.page-about-alumni, 7 sections, captured 2026-11-09T09:23)

Deterministic layer: axe color-contrast; hydration. Desktop 6592px tall, phone 10808px.

Sections: 1 innerHero, 2 storyFeature, 3 stackedFeatureRows, 4 featureCards, 5 storyFeature, 6 quoteWall, 7 ctaBanner.

#### opus-5-5: fail (confidence 0.55), 126 s, $1.38

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 1 | innerHero | both | plan-mismatch | major | 0.6 | The hero's main button 'Stay in touch' opens a blank email (mailto:info@setebaidservices.org). The plan says it should jump to the Stay in touch section on this page, which lists the details to send. A blank email skips that guidance, and on a computer with no mail app the button does nothing. | desktop/aria.yml (link 'Stay in touch' /url mailto:) vs ref/page-plan.md §6 Hero and §8 Buttons | plan-comparison | |
| 2 | 0 | page | both | copy-or-placeholder | major | 0.55 | Internal review notes show as visitor-facing copy in six places: two hero stat labels, the 'Today camp runs…' line, the reunion bullet, card 01 'Come back as staff' and Liz's story, all with '(Setebaid to confirm …)'. They read as placeholders and must not ship. They may be intended for client review on a draft. | desktop/sections/01-innerHero.png, 02-storyFeature.png, 03-stackedFeatureRows.png, 04-featureCards.png, 05-storyFeature.png; text.txt | screenshot | |
| 3 | 5 | storyFeature | both | contrast-or-color | minor | 0.9 | axe flags the 'From camper to counselor' eyebrow: green #1a7f52 on beige #f1e7ce at 14px gives a contrast of 4.06:1. WCAG AA needs 4.5:1. | axe:color-contrast (#story-feature-liz … .text-eyebrow) | deterministic | |
| 4 | 0 | page | both | console-or-hydration | minor | 0.6 | A React hydration mismatch error appears on both viewports: some server-rendered attributes differ from the client and are not patched up. On desktop, Next/Image also warns twice that a 'fill' image sits inside a parent with position 'sticky', which comes from the storyFeature photos. | deterministic.json hydration + consoleErrorsAndWarnings | deterministic | |
| 5 | 3 | stackedFeatureRows | both | plan-mismatch | minor | 0.7 | The reunion bullet says 'Follow Setebaid on Facebook and Instagram', but neither name is a link. The plan lists Facebook and Instagram as links on this page. | desktop/aria.yml (paragraph at line 60, no social links); ref/page-plan.md §8 | plan-comparison | |
| 6 | 4 | featureCards | both | copy-or-placeholder | minor | 0.55 | The section intro repeats word for word the closing banner's sentences 'Donors cover most of the cost, so families pay far less than the full cost. Financial help is available.' In the plan this line belongs to card 2 and the closing banner. 'Financial help is available' speaks to parents, not to alumni being asked to give. | desktop/sections/04-featureCards.png, desktop/sections/07-ctaBanner.png, text.txt | aria-or-text | |
| 7 | 6 | quoteWall | both | copy-or-placeholder | minor | 0.5 | Two quotes are credited as 'Former CIT': quote 1 as its role, quote 3 as its name. Quote 3's role 'Counselor-in-training' then repeats its name. Readers may think both quotes come from the same person. | desktop/sections/06-quoteWall.png | screenshot | |
| 8 | 4 | featureCards | desktop | layout-break | minor | 0.5 | Card 02's title wraps to 'Give the next kid a / week', leaving 'week' alone on the second line. That pushes card 02's text and link lower than the cards beside it. | desktop/sections/04-featureCards.png | screenshot | |
| 9 | 5 | storyFeature | both | image-fit-or-quality | minor | 0.45 | The crop cuts through the people in Liz's photo. A girl's head sits on the bottom edge and the adult on the left is cut off. The photo does not clearly show Liz or a former camper on staff, which is what the plan asked for. | desktop/sections/05-storyFeature.png, phone/sections/05-storyFeature.png | screenshot | |
| 10 | 2 | storyFeature | desktop | image-fit-or-quality | minor | 0.4 | On desktop, the left edge of the tall crop cuts through the front-left people in the group photo, and the bottom 40% is empty grass. | desktop/sections/02-storyFeature.png | screenshot | |

Taste suggestions:

- s1 (0.5) Turn the hero stats into plain statements once Setebaid confirms them, or drop the 1977 and 1,600+ stats until then. A stat that hedges reads weaker than no stat.
- s4 (0.5) Card 02 says 'as a guest in Camp Brain'. That is the name of the donation tool, and most visitors won't know it. Say 'online' instead.
- s3 (0.3) On desktop the left column of each row holds only the row title, so the rows feel sparse. When the alumni update form is built, it can take this slot.
- s4 (0.35) The heading 'Four ways to give back' adds little under 'Give the next kid what you got.' and could go.

#### sonnet-5-5: fail (confidence 0.75), 32 s, $0.42

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 5 | storyFeature | both | contrast-or-color | major | 0.85 | The eyebrow 'FROM CAMPER TO COUNSELOR' is green #1a7f52 on beige #f1e7ce, ratio 4.06 (needs 4.5) at 14px normal weight. Axe reports it as serious. | axe:color-contrast (deterministic.json), desktop/sections/05-storyFeature.png | deterministic | |
| 2 | 0 | page | both | copy-or-placeholder | major | 0.8 | Internal draft notes '(Setebaid to confirm …)' are visible to visitors in the hero stats, in the camp-sites paragraph, in the stay-in-touch list, in the 'Come back as staff' card and in Liz's story. The deterministic placeholder check missed them. | text.txt; desktop/sections/01-innerHero.png, 02-storyFeature.png, 03-stackedFeatureRows.png, 04-featureCards.png, 05-storyFeature.png; phone/sections/01-innerHero.png | aria-or-text | |
| 3 | 0 | page | both | console-or-hydration | minor | 0.5 | A hydration mismatch error is logged on both viewports. Desktop also logs next/image warnings: 'fill' image inside a parent with position sticky (storyFeature photos). | deterministic.json hydration and consoleErrorsAndWarnings | deterministic | |
| 4 | 1 | innerHero | desktop | typography-or-legibility | minor | 0.4 | The hero paragraph and stat captions sit over the campers' bodies and faces. The overlay is darkened but busy, so the thin small-grey stat captions read weakly. | desktop/sections/01-innerHero.png | screenshot | |
| 5 | 3 | stackedFeatureRows | both | plan-mismatch | minor | 0.4 | The plan's main action is a 'Stay in touch' form. The page uses an email-the-office fallback, which the plan allows until Ovi decides. The hero 'Stay in touch' button must anchor to this section. Reunions are folded into this section, as the rules allow. | ref/page-plan.md; desktop/sections/03-stackedFeatureRows.png | plan-comparison | |

Taste suggestions:

- s6 (0.3) The quote cards have uneven heights, leaving a gap below the shorter two on desktop. Equalising them or using a tighter section bottom would look neater.
- s4 (0.3) The 'Four ways to give back' subheading repeats the section's idea under the h2. Consider dropping it.
- s3 (0.3) The check-mark list in the stay-in-touch section mixes instructions, the privacy line and event copy under one 'Send us your update' row. Separate rows or a plain paragraph would scan better.

#### Ovi

# /about/alumni — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fabout%2Falumni&perspective=drafts

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /parents/guide (drafts.page-parents-guide, 8 sections, captured 2026-11-09T09:27)

Deterministic layer: hydration; duplicate sections. Desktop 8015px tall, phone 11406px.

Sections: 1 innerHero, 2 parentsGuideForm, 3 stackedFeatureRows, 4 benefitCards, 5 quoteWall, 6 stackedFeatureRows, 7 stackedFeatureRows, 8 ctaBanner.

#### opus-5-5: fail (confidence 0.7), 97 s, $1.06

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 8 | ctaBanner | both | plan-mismatch | major | 0.75 | The plan's closing is 'the form again' with the button 'Send me the guide'. The page ends instead with 'Ask about camp', which the plan names as the second choice. The guide form, the page's main action, appears only once (section 2), and the last ask points somewhere else. | desktop/sections/08-ctaBanner.png, phone/sections/08-ctaBanner.png, ref/page-plan.md (Outline: Closing) | plan-comparison | |
| 2 | 6 | stackedFeatureRows | both | section-order-rule | major | 0.6 | Sections 6 and 7 use the same stackedFeatureRows look next to each other: a check icon, text and an arrow link in every row. Section 3 uses that look too, so three of the eight sections look alike. 'What happens next' is a set of ordered steps, which is the job of stackedTimeline (timeline). | deterministic:sectionRules.duplicateAdjacentTypes 6+7; desktop/sections/06-stackedFeatureRows.png, desktop/sections/07-stackedFeatureRows.png | deterministic | |
| 3 | 4 | benefitCards | both | plan-mismatch | minor | 0.65 | The plan's proof for 'Who wrote it' is 2–3 staff faces with first names and roles, plus a link to /about/team. The section has three icon cards, no faces or photo slots, and no /about/team link. | desktop/sections/04-benefitCards.png, desktop/aria.yml (no /about/team link), ref/page-plan.md | plan-comparison | |
| 4 | 5 | quoteWall | both | plan-mismatch | minor | 0.6 | The plan asks for one first-year parent's quote about the nights or the first week away, with a link to the full story on /stories. The section reuses four general testimonials: a grandparent, a camper and two parents. None mentions nights or a first week, and there is no /stories link, so the heading 'after the first week' promises more than the quotes give. | desktop/sections/05-quoteWall.png, text.txt, ref/page-plan.md (A parent's voice) | plan-comparison | |
| 5 | 0 | page | both | copy-or-placeholder | minor | 0.55 | Seven editorial notes '(Setebaid to confirm)' show as visible copy in sections 1, 3, 4 and 6. In the hero they make the stat label read 'to read (Setebaid to confirm)'. They may be meant for client review, but a visitor would see them. | desktop/sections/01-innerHero.png, desktop/sections/03-stackedFeatureRows.png, desktop/sections/04-benefitCards.png, desktop/sections/06-stackedFeatureRows.png | aria-or-text | |
| 6 | 0 | page | both | console-or-hydration | minor | 0.6 | React logged a hydration error on both viewports: attributes in the server HTML did not match the client. It is likely in a client component such as the new guide form. | deterministic:hydration | deterministic | |
| 7 | 2 | parentsGuideForm | both | plan-mismatch | minor | 0.45 | The plan's form has two optional fields, the child's age and a phone number 'if you would like a call', and promises 'a call only if she asked for one'. The form asks only for name and email, and section 6 says 'No phone calls'. The fields were an open decision for Ovi, so this may be intended. | phone/sections/02-parentsGuideForm.png, desktop/sections/06-stackedFeatureRows.png, ref/page-plan.md | plan-comparison | |
| 8 | 1 | innerHero | both | accessibility | minor | 0.5 | The hero stats list puts the term and the definition the wrong way round: the term is the small caption ('to read …') and the definition is the value ('About 20 minutes'). A screen reader hears the caption before the value. | desktop/aria.yml lines 9-14 | aria-or-text | |
| 9 | 5 | quoteWall | desktop | spacing-or-alignment | minor | 0.45 | On desktop, four quotes in three columns leave a lone fourth card under column 1 and a large empty dark area to its right, about two-thirds of the width. | desktop/sections/05-quoteWall.png | screenshot | |

Taste suggestions:

- s1 (0.5) On desktop the hero fills the first screen with no button or cue, so the form starts below the fold. Add a 'Send me the guide' button that scrolls to the form, or move the form into the hero as the plan's 'Hero: the guide and the form' describes.
- s1 (0.4) On phone the three stats wrap 2+1, which leaves 'Free' alone on a second row. A single column or three short rows would look tidier.
- s7 (0.5) The plan ends 'Not ready to leave your email?' with 'Ask about camp' for the parent who prefers a person. Fold that into section 7 so the closing band can carry the guide form again.
- s2 (0.35) Add the guide's cover as a small picture beside the form once it is designed, as the plan proposes.

#### sonnet-5-5: fail (confidence 0.75), 31 s, $0.38

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0 | page | both | copy-or-placeholder | major | 0.85 | Internal note "(Setebaid to confirm)" shows as public copy in the hero stat (1), chapters 4 and 5 (3), the "Who wrote it" cards 01 and 02 (4), and both "What happens next" rows 1 and 2 (6). Visitors will read it. | text.txt; desktop/sections/01-innerHero.png; desktop/sections/03-stackedFeatureRows.png; desktop/sections/04-benefitCards.png; desktop/sections/06-stackedFeatureRows.png | screenshot | |
| 2 | 0 | page | both | console-or-hydration | minor | 0.6 | The console reports a React hydration mismatch error on desktop and phone. It may come from draft mode or from the form, but it should be traced. | deterministic.json hydration / consoleErrorsAndWarnings | deterministic | |
| 3 | 6 | stackedFeatureRows | both | section-order-rule | minor | 0.5 | Sections 6 and 7 are the same section type back to back, with the same row look. Only the background colour changes. The section-order check flags it. The content is distinct, so this is minor. | deterministic.json sectionRules.duplicateAdjacentTypes; desktop/sections/07-stackedFeatureRows.png | deterministic | |
| 4 | 4 | benefitCards | both | plan-mismatch | minor | 0.5 | The plan asks for 2–3 staff faces with first names and roles and a link to /about/team, and no photos appear. The plan allows an empty slot as an expected gap, but the cards have no /about/team link. The parent quote section also lacks the link to the full story on /stories. | desktop/sections/04-benefitCards.png; desktop/sections/05-quoteWall.png; ref/page-plan.md | plan-comparison | |
| 5 | 2 | parentsGuideForm | both | plan-mismatch | minor | 0.4 | The plan puts the form in the hero with the guide cover picture beside it. Here the form sits in its own band under the hero with no guide cover image, and the optional child's age and phone fields are missing. This may be a deliberate decision. | desktop/sections/02-parentsGuideForm.png; ref/page-plan.md | plan-comparison | |

Taste suggestions:

- s1 (0.4) On desktop the hero paragraph sits over the counselor's face and the busy photo. A stronger overlay or a shifted crop would help legibility.
- s5 (0.35) The desktop quote wall leaves a large empty area bottom-right under the 3-column masonry. A balanced layout or a link to /stories would fill it.
- s7 (0.35) Sections 6 and 7 look very alike. Folding the "Not ready to leave your email" content into a different section look would break the rhythm.
- s3 (0.2) Chapters 8 and 9 have no link, so the right column is empty on desktop. Add links or leave as is.

#### Ovi

# /parents/guide — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fparents%2Fguide&perspective=drafts

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /get-involved (page-get-involved, 7 sections, captured 2026-11-09T09:29)

Deterministic layer: hydration; two asks. Desktop 7445px tall, phone 12458px.

Sections: 1 innerHero, 2 featureCards, 3 ctaBanner, 4 stackedFeatureRows, 5 quoteWall, 6 directorCta, 7 ctaBanner.

#### opus-5-5: fail (confidence 0.85), 96 s, $1.05

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 6 | directorCta | both | section-order-rule | major | 0.9 | The directorCta ("Not sure which way fits? Mark will help you choose") sits directly before the closing ctaBanner. The rules forbid two asks in a row and require proof or content right before the closing band. This gives two primary buttons back to back and a false ending. | deterministic.json sectionRules.adjacentAsks "6:directorCta + 7:ctaBanner"; desktop/sections/06-directorCta.png, 07-ctaBanner.png | deterministic | |
| 2 | 4 | stackedFeatureRows | both | copy-or-placeholder | minor | 0.95 | Typo in the "Run your own fundraiser" row: "another fund you would like to suppport" (three p's). | desktop/sections/04-stackedFeatureRows.png; text.txt line 72 | screenshot | |
| 3 | 6 | directorCta | both | copy-or-placeholder | minor | 0.95 | The body copy ends with a double period: "A real person answers during normal office hours..". It is also vaguer than the hero, which gives the exact hours (Mon–Fri 10 AM–3 PM). | desktop/sections/06-directorCta.png; phone/sections/06-directorCta.png; text.txt line 156 | screenshot | |
| 4 | 1 | innerHero | phone | layout-break | minor | 0.85 | In the hero stats on phone, the phone number breaks across two lines as "(570) 524-" / "9090". A phone number should not wrap; it needs a non-breaking hyphen/nowrap or a full-width stat. | phone/sections/01-innerHero.png | screenshot | |
| 5 | 4 | stackedFeatureRows | both | plan-mismatch | minor | 0.7 | The Alumni row says "Follow Setebaid on Facebook and Instagram" but links to neither. The plan's links out include the Facebook and Instagram pages; the row's only button is "Volunteer at camp". | desktop/aria.yml lines 121-130; ref/page-plan.md §8 Links out | plan-comparison | |
| 6 | 0 | page | both | console-or-hydration | minor | 0.6 | A React hydration attribute mismatch is logged as a console error on desktop and phone ("A tree hydrated but some attributes ... didn't match"). It may come from draft mode, but it should be traced. | deterministic.json hydration / consoleErrorsAndWarnings | deterministic | |
| 7 | 1 | innerHero | phone | console-or-hydration | minor | 0.55 | Next.js warns that the hero photo is the phone LCP image but is not loaded eagerly/with priority. | deterministic.json phone.consoleErrorsAndWarnings (LCP warning, 2526158955b2...-1152x864.png) | deterministic | |
| 8 | 5 | quoteWall | both | copy-or-placeholder | minor | 0.55 | Two quotes put a role in the name slot instead of a name: "Former CIT / Counselor-in-training" (the role repeats itself) and "Setebaid alum / Former CIT". They read as unfinished attributions next to named quotes like "Beth S." | desktop/sections/05-quoteWall.png | screenshot | |
| 9 | 4 | stackedFeatureRows | both | typography-or-legibility | minor | 0.6 | The Spread the word row uses straight double quotes ("bring a friend"), which render as inch marks. The rest of the page uses curly quotes (e.g. the quote wall). | desktop/sections/04-stackedFeatureRows.png; desktop/aria.yml line 104 | screenshot | |
| 10 | 4 | stackedFeatureRows | both | plan-mismatch | minor | 0.45 | The "Help in the office or on a committee" row has no way to offer help. Its only link is "Board and governance" (/about/board). The plan's action here was the form, choice "Office or committee"; the other owned rows got "Email the office" or "Call the office". | desktop/aria.yml lines 111-119; ref/page-plan.md §6 Help in the office | plan-comparison | |

Taste suggestions:

- s6 (0.7) To fix the adjacent-asks rule, move the quoteWall (proof) between directorCta and the closing band, or fold the "Call the office" line into the closing ctaBanner and drop the directorCta.
- s2 (0.5) The h3 "What fits what you can give" right after the h2 "Six ways to help" and its intro says the same thing a third time. Consider removing the h3.
- s2 (0.45) The card photos are generic camp scenes that don't match their path (e.g. Sponsor shows kids outside a hall, Give shows campers). Card 04 also reuses the hero's watermelon shoot with the same people. Swap these in the photo pass.
- s5 (0.45) The plan asked for one volunteer or alumnus quote that answers "is my help worth it". Half the wall is parent/grandparent quotes about their own child's week. Trim to the volunteer and alumni voices so the heading "Why people come back" fits.
- s3 (0.3) The CIT nudge card has noticeably more space below it than above on desktop. Balance the padding so it reads as a line under the cards, as the plan intends.

#### sonnet-5-5: fail (confidence 0.8), 29 s, $0.36

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 6 | directorCta | both | section-order-rule | major | 0.9 | directorCta (6) sits directly before the closing ctaBanner (7). Rules forbid two CTA sections adjacent; the section before the closing band must be proof or content. Both offer competing call buttons. Plan lists 'Not sure which way fits' as its own section, but the rule says to fold it into a content section. | deterministic.json sectionRules.adjacentAsks; desktop/sections/06-directorCta.png, 07-ctaBanner.png | rules | |
| 2 | 4 | stackedFeatureRows | both | copy-or-placeholder | minor | 0.9 | Typo 'suppport' in the fundraiser row text. | desktop/sections/04-stackedFeatureRows.png; text.txt | aria-or-text | |
| 3 | 6 | directorCta | both | copy-or-placeholder | minor | 0.9 | Body copy ends with a double period ('normal office hours..'). | desktop/sections/06-directorCta.png; text.txt | aria-or-text | |
| 4 | 4 | stackedFeatureRows | both | copy-or-placeholder | minor | 0.6 | Garbled sentence: 'a thank-you when a family comes to camp or the program you invited them to attend'. | desktop/sections/04-stackedFeatureRows.png | aria-or-text | |
| 5 | 0 | page | both | console-or-hydration | minor | 0.5 | Hydration mismatch error in the console on both viewports; the LCP image warning appears on phone. | deterministic.json hydration | deterministic | |

Taste suggestions:

- s6 (0.6) Fold the 'call the office' line into section 5 or the closing banner and drop directorCta. Alternatively, move the quoteWall directly before the closing ctaBanner.
- s2 (0.4) Cards 04-06 say 'See how it works below' but link to office contact; consider anchor links to the rows below.

#### Ovi

# /get-involved — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fget-involved&perspective=published

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /donate/impact (drafts.page-donate-impact, 12 sections, captured 2026-11-09T09:31)

Deterministic layer: axe color-contrast; hydration; placeholders; duplicate sections. Desktop 11207px tall, phone 17027px.

Sections: 1 innerHero, 2 impactNumbers, 3 stackedFeatureRows, 4 impactSpotlight, 5 benefitCards, 6 imageCollageFeature, 7 storyFeature, 8 quoteWall, 9 storyFeature, 10 stackedFeatureRows, 11 stackedFeatureRows, 12 ctaBanner.

#### opus-5-5: fail (confidence 0.88), 126 s, $1.34

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 4 | impactSpotlight | phone | overflow-or-clipping | major | 0.85 | In the 'Who paid for camp in 2026' bar, the '26%' label runs straight into 'Donors, grants and sponsors covered 74%', and the donor label spills over the green Families segment. The text collides and is hard to read. | phone/sections/04-impactSpotlight.png | screenshot | |
| 2 | 1 | innerHero | both | copy-or-placeholder | major | 0.9 | The hero says 'Over 92% of the cost was covered by donors', but section 4 says 74% was covered by donors and families paid 26%. A donor sees two different numbers for the same fact, which is the doubt the plan names ('a count she cannot trust'). | desktop/sections/01-innerHero.png, desktop/sections/04-impactSpotlight.png | screenshot | |
| 3 | 11 | stackedFeatureRows | both | copy-or-placeholder | major | 0.7 | Visible placeholder copy: section 11 is all '[Proposed placeholder: …]' text, sections 2, 4 and 9 show '[N]' and '[number]' as big stats, and '(Setebaid to confirm)' notes run through most sections. Some sections have no real content. | deterministic:placeholders; desktop/sections/11-stackedFeatureRows.png, 02-impactNumbers.png, 09-storyFeature.png | deterministic | |
| 4 | 8 | quoteWall | both | copy-or-placeholder | major | 0.8 | The quote wall repeats both Jann K. quotes that section 7, just above, already shows word for word. Jann K. fills two of the six cards, so the story and the wall feel duplicated. | desktop/sections/07-storyFeature.png, desktop/sections/08-quoteWall.png | aria-or-text | |
| 5 | 7 | storyFeature | both | section-order-rule | major | 0.75 | Sections 7 and 9 each have a primary 'Donate' button. The plan says 'a proof page with one ask at the end' and 'one Donate button at the end', and the site rule is one ask at a time. The page now asks three times. | desktop/sections/07-storyFeature.png, desktop/sections/09-storyFeature.png, ref/page-plan.md | plan-comparison | |
| 6 | 1 | innerHero | both | plan-mismatch | major | 0.65 | The page shows camper counts as fact ('About 50', '50', '48 of 50') in the hero and section 2. The plan says to publish no camper count until Setebaid gives one (C14), and section 4 itself calls these counts examples. | desktop/sections/01-innerHero.png, desktop/sections/02-impactNumbers.png, ref/page-plan.md | plan-comparison | |
| 7 | 7 | storyFeature | both | contrast-or-color | major | 0.85 | The eyebrow text in sections 7 and 9 ('The stories behind the numbers', 'Your gift trains the next doctors') fails WCAG AA contrast: 4.06:1, green #1a7f52 on #f1e7ce at 14px. | axe:color-contrast | deterministic | |
| 8 | 6 | imageCollageFeature | both | spacing-or-alignment | minor | 0.8 | The third line of the heading, ' of their own care.', starts indented about one space to the right of the lines above. A leading space in the heading text is the likely cause. | desktop/sections/06-imageCollageFeature.png, phone/sections/06-imageCollageFeature.png | screenshot | |
| 9 | 4 | impactSpotlight | both | copy-or-placeholder | minor | 0.65 | The same stats repeat three times: campers 'About 50' (hero, sections 2 and 4), '48 of 50' (hero, section 2) and campers on a campership (sections 2 and 4, once as '[N]' and once as '[number]'). Section 4 partly duplicates section 2. | text.txt; desktop/sections/02-impactNumbers.png, 04-impactSpotlight.png | aria-or-text | |
| 10 | 12 | ctaBanner | both | plan-mismatch | minor | 0.6 | The closing band has the email and phone as plain text, not links. The plan asks for a 'Call the office' tel: link, a /contact link and the line on monthly giving. The phone number also breaks across two lines ('524-' / '9090' on desktop). | desktop/sections/12-ctaBanner.png, desktop/aria.yml, ref/page-plan.md | plan-comparison | |
| 11 | 4 | impactSpotlight | both | plan-mismatch | minor | 0.5 | Section 4 shows '$3,700' as a stat card. The plan says never to put $3,700 in the hero, the cards or the buttons. It belongs only in the long-form cost section (section 3). | desktop/sections/04-impactSpotlight.png, ref/page-plan.md | plan-comparison | |
| 12 | 7 | storyFeature | both | plan-mismatch | minor | 0.5 | The plan asks for two or three story cards (a camper, a family, a staff member), each with 'Read the story' linking to its story page. The page has one storyFeature with 'Read more stories' linking to /stories. | desktop/sections/07-storyFeature.png, ref/page-plan.md | plan-comparison | |
| 13 | 9 | storyFeature | both | image-fit-or-quality | minor | 0.5 | The training photo is a first-aid kit on asphalt. The adult's head is cropped out and the girl's face is cut at the edge. The plan asks for a trainee with a camper, and this photo does not show the training program. | desktop/sections/09-storyFeature.png, phone/sections/09-storyFeature.png | screenshot | |
| 14 | 0 | page | both | console-or-hydration | minor | 0.6 | There is a hydration mismatch console error on both viewports. On desktop, two Next Image 'fill' warnings say the parent is position: sticky; these are the storyFeature photos. | deterministic:hydration, deterministic:consoleErrorsAndWarnings | deterministic | |
| 15 | 3 | stackedFeatureRows | both | accessibility | minor | 0.35 | In the aria snapshot, the h3 row titles in stackedFeatureRows (sections 3, 10, 11) and benefitCards (section 5) have no accessible name. The text links 'See dates and prices', 'Board and governance' and 'Meet our team' have none either. axe link-name did not fire, so this may be a snapshot artifact. | desktop/aria.yml | aria-or-text | |

Taste suggestions:

- s1 (0.6) Drop the stat row from the hero, or limit it to non-numeric facts. The numbers then appear first in section 2 and there is one source of truth.
- s11 (0.5) Sections 10 and 11 use the same stackedFeatureRows look back to back, also used in section 3. Give the thank-you list a different look, such as a simple name list or logo grid, once real names arrive.
- s8 (0.55) Swap the two Jann K. cards for donor or parent thank-you notes once Setebaid sends them, as the plan's 'What donors say' asks.
- s9 (0.4) Drop the stray '(…in 2027)' confirmation note, or change it to 2026 to match the 'Trained at camp in 2026' list.
- s4 (0.4) On phone, add a gap between the '[number]' and 'About 50' stat tiles; the big numerals sit almost touching.

#### sonnet-5-5: fail (confidence 0.8), 48 s, $0.48

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 4 | impactSpotlight | phone | layout-break | major | 0.85 | In the 'Who paid for camp in 2026' bar, the '26%' label and 'Donors, grants and sponsors covered 74%' collide and overlap on the narrow bar. | phone/sections/04-impactSpotlight.png | screenshot | |
| 2 | 2 | impactNumbers | both | copy-or-placeholder | major | 0.9 | Placeholder values '[N]' show as large numbers (campers on a campership, doctors and nurses trained). Inline '(Setebaid to confirm)' notes and an editor-facing intro ('Setebaid to confirm every value before the page goes live') appear in public copy. | desktop/sections/02-impactNumbers.png | deterministic | |
| 3 | 4 | impactSpotlight | both | copy-or-placeholder | major | 0.85 | '[number]' placeholder shown as a big figure, plus 'counts below are examples until Setebaid sends the real ones' and '(Setebaid to confirm)' labels in visitor-facing text. | desktop/sections/04-impactSpotlight.png | deterministic | |
| 4 | 9 | storyFeature | both | copy-or-placeholder | major | 0.9 | Four '[number]' placeholders in the trainee list, and a '(Setebaid to confirm the program runs this way in 2027)' note in the body copy. | desktop/sections/09-storyFeature.png | deterministic | |
| 5 | 11 | stackedFeatureRows | both | copy-or-placeholder | major | 0.92 | The whole donor list is '[Proposed placeholder: ...]' text and 'And [number] donors who chose to stay anonymous'. No real content in the section. | desktop/sections/11-stackedFeatureRows.png | deterministic | |
| 6 | 1 | innerHero | both | copy-or-placeholder | major | 0.8 | The hero says 'Over 92%' of the cost was covered by donors. Section 4 says 74%, and section 3 says families pay 26%. The numbers contradict each other. Hero stat labels also carry '(Setebaid to confirm)'. | desktop/sections/01-innerHero.png vs desktop/sections/04-impactSpotlight.png | aria-or-text | |
| 7 | 11 | stackedFeatureRows | both | section-order-rule | minor | 0.6 | Sections 10 and 11 are both stackedFeatureRows with the same look, back to back. The deterministic check flags it. The thank-you list reads as a repeat of the nonprofit block. | deterministic.json sectionRules.duplicateAdjacentTypes | deterministic | |
| 8 | 7 | storyFeature | both | copy-or-placeholder | minor | 0.7 | Jann K.'s quote appears in the story pull quote (section 7) and again in the quote wall (section 8), so the same words repeat on the next screen. The second quote ('camp staff was accepting...') is also in the section 7 body and appears twice in the wall. | desktop/sections/07-storyFeature.png, desktop/sections/08-quoteWall.png | screenshot | |
| 9 | 7 | storyFeature | both | contrast-or-color | minor | 0.75 | Axe reports serious color-contrast failure (4.06:1, needs 4.5) on the green eyebrows of both storyFeature sections (#1a7f52 on #f1e7ce). | axe:color-contrast | deterministic | |
| 10 | 0 | page | both | console-or-hydration | minor | 0.6 | A hydration mismatch error is logged on both viewports. On desktop, next/image warns that sticky parents are invalid for fill images (story sections). | deterministic.json hydration, consoleErrorsAndWarnings | deterministic | |
| 11 | 6 | imageCollageFeature | both | typography-or-legibility | minor | 0.5 | The heading's third line ('of their own care.') starts with a visible leading space, so it is indented against the lines above. | desktop/sections/06-imageCollageFeature.png | screenshot | |

Taste suggestions:

- s12 (0.5) The closing copy folds the phone number into the paragraph, so it breaks across lines ('524-' / '9090'). A non-breaking number or its own line reads better.
- s1 (0.4) The hero stat row repeats the numbers in section 2 (50 campers, 48 of 50). Consider a shorter hero.
- s6 (0.3) On phone the photo collage lands after the 'How kids learn at camp' link and the small photo overlaps the edge. Put the photo earlier.

#### Ovi

# /donate/impact — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fdonate%2Fimpact&perspective=drafts

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /donate/memorial (page-donate-memorial, 7 sections, captured 2026-11-09T09:33)

Deterministic layer: axe color-contrast; hydration. Desktop 5971px tall, phone 8513px.

Sections: 1 innerHero, 2 stackedTimeline, 3 memorialCardForm, 4 ctaBanner, 5 stackedFeatureRows, 6 storyFeature, 7 ctaBanner.

#### opus-5-5: fail (confidence 0.8), 106 s, $1.15

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 5 | stackedFeatureRows | both | copy-or-placeholder | major | 0.85 | The page gives two different mailing times. Step 03 of the timeline (section 2) says the card goes out 'the next business day'. The Questions answer says 'Within three-business days after we have both your card details and your gift'. One of the two is wrong. Also, 'three-business days' should not have a hyphen. | desktop/sections/02-stackedTimeline.png, desktop/sections/05-stackedFeatureRows.png, text.txt lines 42 and 79 | aria-or-text | |
| 2 | 2 | stackedTimeline | both | copy-or-placeholder | minor | 0.7 | Each step shows its number twice: the large '01/02/03' and a small '01/02/03' label above the step title. The item's small label is filled with the number, which repeats it. It should be empty or hold a real label. | desktop/sections/02-stackedTimeline.png, phone/sections/02-stackedTimeline.png | screenshot | |
| 3 | 2 | stackedTimeline | both | spacing-or-alignment | minor | 0.55 | The text column in step 01 starts about 9 px further left than in steps 02 and 03 (x≈899 vs x≈908 on desktop). The column follows the width of the large number, so the three cards do not line up. | desktop/sections/02-stackedTimeline.png | screenshot | |
| 4 | 2 | stackedTimeline | both | contrast-or-color | minor | 0.9 | The 'HOW IT WORKS' eyebrow fails WCAG AA contrast: 4.06:1 (#1a7f52 on #f1e7ce, 14px normal), below the required 4.5:1. | axe:color-contrast (.stacked-timeline-module__intro > .text-eyebrow.text-cedar) | deterministic | |
| 5 | 4 | ctaBanner | both | typography-or-legibility | minor | 0.6 | In the mail band, the ZIP+4 breaks at the hyphen: 'PA 17889-' ends one line and '0196.' sits alone on the next, on both viewports. That makes the mailing address harder to copy. A non-breaking hyphen would fix it. | desktop/sections/04-ctaBanner.png, phone/sections/04-ctaBanner.png | screenshot | |
| 6 | 5 | stackedFeatureRows | both | plan-mismatch | minor | 0.55 | The plan asks for Questions as a faqAccordion with four items. The page uses stackedFeatureRows instead, so the answers sit next to green check-mark bullets (a check beside 'No.' and 'This depends…'). That reads as a feature list, not a Q&A. | ref/page-plan.md outline 'Questions (faqAccordion, four items)'; desktop/sections/05-stackedFeatureRows.png | plan-comparison | |
| 7 | 0 | page | both | console-or-hydration | minor | 0.6 | There is a React hydration mismatch error on both viewports ('server rendered HTML didn't match the client properties'). Desktop also has a next/image warning: the storyFeature photo uses 'fill' inside a parent with position 'sticky'. | deterministic.json hydration, consoleErrorsAndWarnings | deterministic | |
| 8 | 5 | stackedFeatureRows | both | plan-mismatch | minor | 0.45 | A $30 minimum for a card appears only inside a Questions answer. The form's Gift amount field (section 3) and the hero do not mention it, so a donor who gives less learns it too late. The plan's worry 3 also assumes 'Every gift gets a card, whatever the amount'. | text.txt line 75; desktop/sections/03-memorialCardForm.png; ref/page-plan.md worries | plan-comparison | |
| 9 | 7 | ctaBanner | both | copy-or-placeholder | minor | 0.4 | The closing heading 'Questions about a memorial or honor gift?' nearly repeats the section 5 heading 'Questions about memorial and honor gifts'. The email address in the closing text is plain text, not a mailto link. | desktop/sections/07-ctaBanner.png, phone/aria.yml lines 111-112 | aria-or-text | |

Taste suggestions:

- s7 (0.4) On desktop, the two closing buttons are stacked with different widths and left-aligned in the right column, which looks unbalanced. Put them side by side, or give them the same width.
- s5 (0.4) Plain question-and-answer rows without the check-mark bullets would suit the sad context better.
- s3 (0.3) The left column under the form intro is empty on desktop. A short reassurance line, such as the privacy line or 'no account needed', could fill it, or the form could be centered.
- s4 (0.3) On desktop, the mail band has a wide empty middle between the text and the button. A wider text column would avoid the 4-line wrap.

#### sonnet-5-5: fail (confidence 0.6), 45 s, $0.38

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 5 | stackedFeatureRows | both | copy-or-placeholder | major | 0.7 | The FAQ says the card goes out "within three-business days" (and adds a $30 minimum). Section 2 step 3 says "the next business day", and the plan says next business day. The page contradicts itself on timing. "three-business" is also a typo. | desktop/sections/05-stackedFeatureRows.png vs desktop/sections/02-stackedTimeline.png; text.txt | plan-comparison | |
| 2 | 2 | stackedTimeline | both | contrast-or-color | major | 0.75 | The eyebrow "HOW IT WORKS" (green #1a7f52 on #f1e7ce, 14px) has a contrast ratio of 4.06. That fails WCAG AA, which needs 4.5. | axe:color-contrast in deterministic.json | deterministic | |
| 3 | 0 | page | both | console-or-hydration | minor | 0.55 | A hydration mismatch error appears in the console on desktop and phone. The Next.js image warning ("fill" with a sticky parent, desktop only) is likely the section 6 photo. | deterministic.json hydration, consoleErrorsAndWarnings | deterministic | |
| 4 | 2 | stackedTimeline | both | copy-or-placeholder | minor | 0.4 | Each step card shows its number twice: a large "01" and a small "01" label above the title. The small one is redundant. | desktop/sections/02-stackedTimeline.png | screenshot | |
| 5 | 5 | stackedFeatureRows | both | plan-mismatch | minor | 0.35 | The plan asks for a faqAccordion for "Questions". The page uses stackedFeatureRows, which shows all answers open. The content is delivered, so the mismatch is small. | ref/page-plan.md outline; desktop/sections/05-stackedFeatureRows.png | plan-comparison | |

Taste suggestions:

- s1 (0.35) On desktop the hero paragraph and the trust facts sit over the busy crowd of people. A stronger left-side scrim would help readability.
- s2 (0.3) The desktop left column is empty under the intro while the three cards run down the right. A sticky intro or a tighter layout would balance it.
- s4 (0.3) The mail band's only button is "Call the office", which is not the mail action. Consider adding or rewording the button.
- s5 (0.25) Tighten the long "Many people will give..." answer.

#### Ovi

# /donate/memorial — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fdonate%2Fmemorial&perspective=published

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /donate/camperships (page-donate-camperships, 6 sections, captured 2026-11-09T09:35)

Deterministic layer: axe color-contrast; hydration. Desktop 5085px tall, phone 6911px.

Sections: 1 innerHero, 2 storyFeature, 3 benefitCards, 4 ctaBanner, 5 stackedFeatureRows, 6 ctaBanner.

#### opus-5-5: fail (confidence 0.6), 100 s, $1.08

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 3 | benefitCards | both | copy-or-placeholder | major | 0.7 | The first gift level reads "$150: a week of lodging". Mark told us on 2026-10-28 that these amounts are out of date and that a week of lodging is about $500. The plan also says the levels must come from Setebaid. The page still shows the old figure. | desktop/sections/03-benefitCards.png; wiki projects/stb-redesign-2026.md (client review 2026-10-28) | plan-comparison | |
| 2 | 2 | storyFeature | both | contrast-or-color | minor | 0.85 | The green eyebrow "WHAT A CAMPERSHIP DOES" (#1a7f52 on sand #f1e7ce, 14px) has a contrast of 4.06:1. WCAG AA needs 4.5:1 for text this size. | axe:color-contrast (.mb-5.text-eyebrow.text-cedar) | deterministic | |
| 3 | 0 | page | both | console-or-hydration | minor | 0.5 | A hydration attribute-mismatch error is logged on both viewports. No visible effect, and it may come from draft mode on the dev server, but it should be traced. | deterministic.json hydration / consoleErrorsAndWarnings | deterministic | |
| 4 | 2 | storyFeature | desktop | console-or-hydration | minor | 0.6 | Next/Image warns that the storyFeature photo uses fill inside a parent with position: sticky, which is not a valid parent position. The render looks correct; this is a component-level warning. | deterministic.json consoleErrorsAndWarnings (image fill / sticky parent) | deterministic | |
| 5 | 4 | ctaBanner | desktop | typography-or-legibility | minor | 0.4 | The small yellow eyebrow "CAMPERSHIP FUND" sits on a busy part of the photo, over a camper's lettered T-shirt, so it is hard to read. The heading and button read fine. | desktop/sections/04-ctaBanner.png | screenshot | |

Taste suggestions:

- s3 (0.5) The heading "Give a day, or more" is followed by a smaller first level (week of lodging), so heading and order disagree. Order the levels by amount from a day upward, or retitle the section once Setebaid confirms the new levels.
- s4 (0.45) "Every child gets the same camp" appears three times: the hero stat, the storyFeature body and this band's heading. The hero eyebrow "Campership Fund" also repeats here. Vary one of them.
- s2 (0.4) "About 9 in 10 families choose one of the two lowest tiers" is marked in the plan as "Setebaid to confirm we may say this". Check that it is approved before launch.
- s1 (0.35) "Give monthly" goes to the same generic Camp Brain URL as the one-time gift. If Camp Brain can preselect the monthly or Campership Fund option, link to that (open question in the plan).
- s1 (0.3) On desktop the headline covers the face of the boy on the left of the hero photo. Shifting the crop slightly would keep all three faces clear.

#### sonnet-5-5: fail (confidence 0.6), 35 s, $0.33

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2 | storyFeature | both | contrast-or-color | major | 0.7 | The eyebrow 'WHAT A CAMPERSHIP DOES' is green (#1a7f52) on cream (#f1e7ce) at 14px normal weight. Contrast is 4.06, below the 4.5 needed. axe flags it as serious on both viewports. | deterministic.json axe:color-contrast (.mb-5.text-eyebrow.text-cedar); desktop/sections/02-storyFeature.png | deterministic | |
| 2 | 3 | benefitCards | both | plan-mismatch | major | 0.5 | The page shows dollar levels ($150 week of lodging, $525 one day, $1,850 half a week). The plan says not to use amounts until Setebaid confirms new ones. The figures also sit oddly together: lodging for a week costs less than one day of camp. The cards are not in a clear order and have no give button. | desktop/sections/03-benefitCards.png; ref/page-plan.md sections 5 and 10 | plan-comparison | |
| 3 | 0 | page | both | console-or-hydration | minor | 0.45 | A React hydration mismatch error appears in the console on both viewports. On desktop there is also a next/image warning about a 'fill' image whose parent has position: sticky. | deterministic.json hydration and consoleErrorsAndWarnings | deterministic | |

Taste suggestions:

- s6 (0.3) On desktop, the buttons sit low and far right of the heading, with a large empty gap between them. Aligning them to the heading block or tightening the layout would read better.
- s3 (0.4) Add a give link or button to the amount cards, or reorder them by amount, so the 'choose an amount' step leads to the ask.
- s2 (0.25) The first-tile hero and section 2 both repeat the same 'Give to the Campership Fund' button. Sections 4 and 6 repeat it again, so the page makes four asks. Consider dropping one.

#### Ovi

# /donate/camperships — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fdonate%2Fcamperships&perspective=published

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /camps/family-camp (page-camps-family-camp, 5 sections, captured 2026-11-09T09:37)

Deterministic layer: hydration; ends with directorCta. Desktop 5353px tall, phone 7301px.

Sections: 1 innerHero, 2 benefitCards, 3 stackedTimeline, 4 stackedFeatureRows, 5 directorCta.

#### opus-5-5: fail (confidence 0.6), 88 s, $0.90

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 4 | stackedFeatureRows | both | plan-mismatch | major | 0.7 | The 'What it costs' row drops the plan's 'Financial help is available.' line and its text link to /dates-and-prices/financial-help. Only 'See dates and prices' is there. Cost is one of the reader's main doubts. | desktop/sections/04-stackedFeatureRows.png, desktop/aria.yml (only /dates-and-prices link), ref/page-plan.md §6 | plan-comparison | |
| 2 | 5 | directorCta | both | plan-mismatch | minor | 0.55 | The Questions section leaves out the plan's 'Call the office' button. The phone number (570) 524-9090 is plain text, not a tel: link, so phone users cannot tap to call from the closing section. | phone/sections/05-directorCta.png, desktop/aria.yml lines 100-104 | plan-comparison | |
| 3 | 5 | directorCta | both | missing-or-broken-element | minor | 0.45 | 'Talk to the director' and 'Ask about camp' both link to plain /ask-about-camp. The plan wants the director option preselected, but the URL has no parameter for it, so the two buttons do the same thing (the hero and section 2 director links have the same problem). | desktop/aria.yml (/url: /ask-about-camp x4), ref/page-plan.md §3 | aria-or-text | |
| 4 | 3 | stackedTimeline | both | copy-or-placeholder | minor | 0.7 | Typo in card 01: 'enjoy smores around the campfire' should be 's'mores'. | text.txt line 47, desktop/sections/03-stackedTimeline.png | aria-or-text | |
| 5 | 3 | stackedTimeline | both | copy-or-placeholder | minor | 0.5 | Each card shows its step number twice: the large '01' and again in the small label '01 · Friday evening'. The small label only needs the time of day. | desktop/sections/03-stackedTimeline.png, phone/sections/03-stackedTimeline.png | screenshot | |
| 6 | 3 | stackedTimeline | desktop | spacing-or-alignment | minor | 0.55 | The text column starts at a different x position in each card (about 898 px in card 01, 912 px in card 04) because it follows the width of the large number. The labels and titles do not line up down the stack. | desktop/sections/03-stackedTimeline.png | screenshot | |
| 7 | 1 | innerHero | both | plan-mismatch | minor | 0.45 | The plan's hero proof is 'a photo of a family at camp'. The hero shows an empty A-frame cabin with no people, so it does not show families together. | desktop/sections/01-innerHero.png, ref/page-plan.md §6 | plan-comparison | |
| 8 | 5 | directorCta | both | section-order-rule | minor | 0.4 | The page ends with a directorCta, not the closing ctaBanner the rules ask for ('A page ends with one ctaBanner (closing)'). There is still only one ask at the end and no empty colour before the footer. | sections.json, deterministic.json sectionRules.lastType, ref/section-rules.md | rules | |
| 9 | 0 | page | both | console-or-hydration | minor | 0.45 | A React hydration attribute-mismatch error appears on both viewports. It may come from dev or draft mode, but it should be checked on a production build. | deterministic.json hydration / consoleErrorsAndWarnings | deterministic | |

Taste suggestions:

- s3 (0.5) On desktop, the left column under the timeline heading stays empty for about 1000 px. A program photo there (the plan asks for 3–4 family photos for 'What you do') would fill the gap and add the missing proof.
- s2 (0.35) The 'Talk to the director →' link in benefitCards is a third director ask before the page's end (hero, section 2, section 5). It could be dropped to keep one ask at a time.
- s1 (0.4) The hero facts read as placeholders ('Dates to come / Dates will be posted ASAP', 'options available'). Tighten them once Setebaid confirms the facts.

#### sonnet-5-5: fail (confidence 0.55), 44 s, $0.39

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 5 | directorCta | both | section-order-rule | major | 0.6 | The page ends with a directorCta, not the one closing ctaBanner the rules require. The dark 'Until next summer, see you at camp' Register/Donate band follows it at once, so two asks sit side by side and compete (Talk to the director vs Register/Donate). | ref/section-rules.md; desktop/sections/05-directorCta.png; desktop/tiles/06-y5000.png; sections.json lastType=directorCta | rules | |
| 2 | 0 | page | both | console-or-hydration | minor | 0.6 | React hydration mismatch error appears in the console on both desktop and phone. Server HTML differs from client attributes. | deterministic.json hydration / consoleErrorsAndWarnings | deterministic | |
| 3 | 3 | stackedTimeline | both | spacing-or-alignment | minor | 0.5 | Title and body text indent shifts from card to card (e.g. desktop x about 898 vs 908 vs 912) because the big step number has different widths. The text columns do not line up down the list. The small label also repeats the number ('01 · Friday evening') beside the big '01'. | desktop/sections/03-stackedTimeline.png; phone/sections/03-stackedTimeline.png | screenshot | |
| 4 | 1 | innerHero | both | plan-mismatch | minor | 0.4 | The plan asks for a family-at-camp photo and a Register button, and the hero shows a cabin with no people. The family photo is in section 2. The plan also asks for 3-4 photos in 'What you do', and the timeline has none, though the photo rules allow an empty slot to be noted. | desktop/sections/01-innerHero.png; desktop/sections/03-stackedTimeline.png; ref/page-plan.md | plan-comparison | |
| 5 | 4 | stackedFeatureRows | both | plan-mismatch | minor | 0.35 | The plan asks for a 'Financial help' text link (/dates-and-prices/financial-help) and the line 'Financial help is available' in the cost row. Both are missing. | desktop/sections/04-stackedFeatureRows.png; text.txt | plan-comparison | |

Taste suggestions:

- s3 (0.4) On desktop the left column under the timeline heading is empty for about 1000px. A sticky heading or a photo there would balance the section.
- s1 (0.35) Hero stat captions (e.g. 'Dates will be posted ASAP') are small grey text over a photo. Make them a little larger or brighter.
- s2 (0.3) Both the hero and the benefit cards carry 'Talk to the director'. The text link in the benefit cards could go, since the page ends with the same ask.

#### Ovi

# /camps/family-camp — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fcamps%2Ffamily-camp&perspective=published

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /volunteer/positions (page-volunteer-positions, 8 sections, captured 2026-11-09T09:39)

Deterministic layer: axe color-contrast; hydration; duplicate sections. Desktop 7701px tall, phone 11639px.

Sections: 1 innerHero, 2 benefitCards, 3 storyFeature, 4 storyFeature, 5 storyFeature, 6 ctaBanner, 7 stackedTimeline, 8 ctaBanner.

#### opus-5-5: fail (confidence 0.7), 119 s, $1.09

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 3 | storyFeature | phone | image-fit-or-quality | major | 0.8 | On phone the counseling-team photo crops off the male counselor's face above the mouth, so only his torso and beard show. This is the G1 'male counselor at the top of the counseling team' proof photo, so losing his face defeats its job. | phone/sections/03-storyFeature.png | screenshot | |
| 2 | 4 | storyFeature | both | contrast-or-color | major | 0.85 | The 'HEALTH CARE TEAM' eyebrow (#1a7f52 on #f1e7ce, 14px) has a contrast of 4.06:1, below the 4.5:1 WCAG AA minimum. The plan requires WCAG 2.2 AA. | axe:color-contrast (#story-feature-health eyebrow), desktop/sections/04-storyFeature.png | deterministic | |
| 3 | 7 | stackedTimeline | both | copy-or-placeholder | minor | 0.8 | Each step card shows its number twice, as a large '01' and again as a small '01' label above the title (and the same for 02–04). The item label field duplicates the automatic number. | desktop/sections/07-stackedTimeline.png, phone/sections/07-stackedTimeline.png, text.txt | screenshot | |
| 4 | 7 | stackedTimeline | both | spacing-or-alignment | minor | 0.6 | The step titles and body text do not line up from card to card: the text column starts at about x=899, 908, 908 and 912 on desktop (126/134/134/137 on phone) because it follows the width of the big number. | desktop/sections/07-stackedTimeline.png, phone/sections/07-stackedTimeline.png | screenshot | |
| 5 | 4 | storyFeature | both | copy-or-placeholder | minor | 0.9 | Typo in the Dietitian line: 'a balance nutrition intake' should read 'a balanced nutrition intake'. | text.txt, desktop/sections/04-storyFeature.png | aria-or-text | |
| 6 | 4 | storyFeature | both | copy-or-placeholder | minor | 0.6 | The health care copy is uneven. 'Cares for the campers assigned to you' switches from third person to 'you' inside a third-person role line, and 'diabetes-care' has a stray hyphen. | text.txt | aria-or-text | |
| 7 | 2 | benefitCards | both | copy-or-placeholder | minor | 0.65 | The card title 'Three References & Three clearances' uses inconsistent capitalization and an ampersand, unlike every other card title, which is in sentence case ('Age 18 or older', 'Training before camp'). | desktop/sections/02-benefitCards.png | screenshot | |
| 8 | 7 | stackedTimeline | both | copy-or-placeholder | minor | 0.65 | The priority date is written two ways on one page: '1 February' in the hero stats and 'February 1st' in the How to apply intro. | text.txt, desktop/sections/01-innerHero.png, desktop/sections/07-stackedTimeline.png | aria-or-text | |
| 9 | 8 | ctaBanner | both | missing-or-broken-element | minor | 0.6 | The closing band is titled 'Questions about a role?' and names volunteer@setebaidservices.org, but the email is plain text, not a link. The buttons are 'Send the interest form' and 'Call the office'. The plan's second choice is to email. | phone/aria.yml (lines 173-179), desktop/sections/08-ctaBanner.png | plan-comparison | |
| 10 | 0 | page | both | console-or-hydration | minor | 0.45 | A React hydration mismatch error shows on both viewports: server-rendered attributes did not match the client. It may come from draft mode, but it should be checked on the published route. | deterministic.json hydration | deterministic | |
| 11 | 3 | storyFeature | desktop | console-or-hydration | minor | 0.5 | Next/Image warns three times that 'fill' images in the storyFeature sections sit in a parent with position: sticky, which is not a valid position. The images render correctly in the screenshots, but it is a component-level warning. | deterministic.json consoleErrorsAndWarnings | deterministic | |
| 12 | 0 | page | both | section-order-rule | minor | 0.45 | The same primary ask 'Send the interest form' comes three times in a row: the nudge band (6), the timeline button (7) and the closing band (8). The rule says the section before the closing band is content, never another ask, and the timeline carries the same primary button. | ref/section-rules.md 'One ask at a time', desktop/sections/06-ctaBanner.png, 07-stackedTimeline.png, 08-ctaBanner.png | rules | |

Taste suggestions:

- s7 (0.6) Drop the 'Send the interest form' button from the How to apply intro, so the closing band carries the single final ask.
- s8 (0.55) Make the closing band's secondary button 'Email us' (mailto), to match its 'Questions about a role?' heading and the plan's second choice. Alternatively, link the email address in the body.
- s4 (0.4) The plan suggests roles as cards or an accessible accordion. Three stacked storyFeatures with long bullet lists make sections 4 and 5 very tall (1311 px and 1123 px on desktop, 1867 px on phone). An accordion or card grid per team would shorten them.
- s5 (0.4) The admin photo is a snapshot of a bulletin-board poster with a lot of empty felt around it, and it shows staff first names. A real photo of leaders at work would be stronger proof.
- s4 (0.35) The plan asks for 'the medical team at work'. The current photo is a first-aid splint lesson, not diabetes care. A photo of a nurse or dietitian with campers would fit better.

#### sonnet-5-5: fail (confidence 0.6), 46 s, $0.38

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 4 | storyFeature | both | contrast-or-color | major | 0.75 | The eyebrow 'HEALTH CARE TEAM' (14px, green #1a7f52 on beige #f1e7ce) has a contrast ratio of 4.06, below the 4.5 needed for WCAG AA. Axe flags it as serious on both viewports. | deterministic.json axeViolations color-contrast (#story-feature-health eyebrow); desktop/sections/04-storyFeature.png | deterministic | |
| 2 | 7 | stackedTimeline | both | section-order-rule | major | 0.5 | The section right before the closing banner carries its own 'Send the interest form' button, and the closing banner repeats it. Section 6 (a banner with the same button) sits just before section 7. The rules say the section before the closing band must be content or proof, not another ask. The same primary button appears four times in three sections. | desktop/sections/07-stackedTimeline.png, desktop/sections/08-ctaBanner.png, desktop/sections/06-ctaBanner.png; ref/section-rules.md | rules | |
| 3 | 7 | stackedTimeline | both | copy-or-placeholder | minor | 0.6 | Each step card shows its number twice, a large '01' and a small '01' beside it. The small one is redundant. | desktop/sections/07-stackedTimeline.png; phone/sections/07-stackedTimeline.png; text.txt | screenshot | |
| 4 | 4 | storyFeature | both | copy-or-placeholder | minor | 0.5 | Copy slips: 'a balance nutrition intake' should be 'a balanced nutrition intake', and 'diabetes-care' has a stray hyphen. In section 2 the card heading 'Three References & Three clearances' has odd capitalization and repeats 'Three'. | text.txt; desktop/sections/02-benefitCards.png | aria-or-text | |
| 5 | 0 | page | both | console-or-hydration | minor | 0.5 | A hydration mismatch error is logged on both viewports. On desktop there are also three next/image warnings that the 'fill' parent has position: sticky. | deterministic.json hydration, consoleErrorsAndWarnings | deterministic | |

Taste suggestions:

- s6 (0.5) Fold the 'Roles we need most for 2027' line into the intro or the counseling section instead of a separate banner. Then only one interest-form ask remains before the closing band.
- s3 (0.3) Three storyFeature sections in a row alternate image side. Consider a different section for the admin team to break the rhythm.
- s7 (0.4) Drop the button in the timeline's left column. The closing banner already asks.
- s4 (0.3) On desktop the photo ends well above the end of the long copy column, leaving empty beige below it. Check the sticky behaviour.

#### Ovi

# /volunteer/positions — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fvolunteer%2Fpositions&perspective=published

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /dates-and-prices (page-dates-and-prices, 8 sections, captured 2026-11-09T09:41)

Deterministic layer: hydration; ends with directorCta. Desktop 8029px tall, phone 12242px.

Sections: 1 innerHero, 2 benefitCards, 3 storyFeature, 4 pricingTiers, 5 ctaBanner, 6 stackedFeatureRows, 7 benefitCards, 8 directorCta.

#### opus-5-5: fail (confidence 0.8), 89 s, $1.02

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 8 | directorCta | both | copy-or-placeholder | major | 0.9 | Closing line reads 'Register by December 31, 2027, to lock in camp at 2026's prices..' The deadline falls after the July 11–17, 2027 camp, so the date is clearly wrong (likely 2026), and the sentence ends with a double period. | desktop/sections/08-directorCta.png, phone/sections/08-directorCta.png, text.txt line 182 | screenshot | |
| 2 | 6 | stackedFeatureRows | both | copy-or-placeholder | major | 0.8 | The 'Alumni & Young Adult Weekend' row links to 'About Family Camp' (/camps/family-camp). The link label and target do not match the program the row describes. The plan allows a Family Camp line only if Family Camp runs. | desktop/sections/06-stackedFeatureRows.png, desktop/aria.yml line 146-156 | screenshot | |
| 3 | 0 | page | both | section-order-rule | major | 0.5 | The page ends with a directorCta, not with the one closing ctaBanner the rules require ('A page ends with one ctaBanner (closing)'). The ctaBanner on the page is the mid-page nudge in section 5. | deterministic.json sectionRules.lastType=directorCta; ref/section-rules.md 'One ask at a time' | rules | |
| 4 | 6 | stackedFeatureRows | both | copy-or-placeholder | minor | 0.7 | Legacy copy is left in the dates rows: '(Camper must be 13 by June 1st).' (parenthesis plus period, and a different style from the HDYC line), hyphens in ranges ('ages 16-17', 'July 11-17', 'June 11-13') where the other rows use en dashes, and 'Fees to be Determined' in title case. | desktop/sections/06-stackedFeatureRows.png, text.txt lines 127-150 | screenshot | |
| 5 | 1 | innerHero | both | plan-mismatch | minor | 0.7 | The plan asks for a 'Financial help' text link under the hero buttons (to /dates-and-prices/financial-help). The hero shows only the Register and Ask about camp buttons. | desktop/sections/01-innerHero.png, desktop/aria.yml lines 10-13, ref/page-plan.md Outline/Hero | plan-comparison | |
| 6 | 3 | storyFeature | phone | spacing-or-alignment | minor | 0.6 | On the phone, the heading's last line ' per camper' starts with a visible leading space, so it sits indented from the left edge of the lines above it. | phone/sections/03-storyFeature.png | screenshot | |
| 7 | 4 | pricingTiers | both | accessibility | minor | 0.45 | The plan asks for an accessible tier table. In the accessibility tree, each tier is one run of flat text ('Tier I Full cost Full cost, no subsidy $3,700') with no table, row or heading structure. | desktop/aria.yml lines 69-85; ref/page-plan.md 'Choose your tier' | aria-or-text | |
| 8 | 0 | page | both | console-or-hydration | minor | 0.6 | There is a hydration attribute mismatch error on both viewports. Two Next/Image warnings also appear: a fill image whose parent is position sticky (desktop, storyFeature photo), and a missing eager loading on the LCP image (phone). | deterministic.json hydration, consoleErrorsAndWarnings | deterministic | |

Taste suggestions:

- s6 (0.4) Move the 2027 dates nearer the top, or link to them from the hero stats strip. Dates are the reader's first question ('When is camp?'), and they now sit below the tiers and a CTA band.
- s6 (0.35) Drop the Diabetes Family Conference row, or shorten it to one line, until a date is set. 'Please check back' adds length without helping.
- s4 (0.4) Add a 3–4 line 'Which tier is for me?' guide once Setebaid confirms the wording, as the plan asks. The per-tier lines partly cover this today.
- s3 (0.3) Add the parent value quote from the plan's proof list near the cost explanation once Setebaid supplies it.

#### sonnet-5-5: fail (confidence 0.6), 44 s, $0.40

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 8 | directorCta | both | copy-or-placeholder | major | 0.7 | Closing line reads "Register by December 31, 2027, to lock in camp at 2026's prices.." It ends in a double period. The deadline falls after the July 2027 camp, and "2026's prices" contradicts the 2027 fee page. It looks like carried-over or filler copy. The plan says only 'one line on limited places and the early-bird date, if set'. | desktop/sections/08-directorCta.png; text.txt last paragraph | screenshot | |
| 2 | 6 | stackedFeatureRows | both | copy-or-placeholder | minor | 0.6 | The "Alumni & Young Adult Weekend" row links to "About Family Camp", a label that does not match the row title. The row also appears under '2027 dates' as a June weekend, although the plan lists Family Camp, not an alumni weekend. Camp Setebaid carries an awkward duplicate age rule in parentheses: "(Camper must be 13 by June 1st)." | desktop/sections/06-stackedFeatureRows.png | screenshot | |
| 3 | 8 | directorCta | both | section-order-rule | minor | 0.45 | The rules say a page ends with one ctaBanner (closing). This page ends with a directorCta, and a separate ctaBanner (financial help) sits mid-page at section 5. The CTAs are not adjacent, so the 'no two CTA sections adjacent' rule holds. The mid-page ctaBanner serves as a nudge between content sections. | sections.json; ref/section-rules.md | rules | |
| 4 | 0 | page | both | console-or-hydration | minor | 0.5 | A React hydration mismatch error appears on both viewports. There is also a Next Image warning: fill image with a sticky parent on desktop, and an LCP image without eager loading on phone. | deterministic.json hydration / consoleErrorsAndWarnings | deterministic | |
| 5 | 1 | innerHero | both | plan-mismatch | minor | 0.4 | The plan asks for a 'Financial help' text link under the hero buttons. The hero has only Register and Ask about camp. | desktop/sections/01-innerHero.png; ref/page-plan.md outline | plan-comparison | |

Taste suggestions:

- s6 (0.4) The plan puts the 2027 dates before the cost story and tiers. Here they come after the tiers. Consider moving them up, or confirm the job statement ('tiers and the dates') is the intended order.
- s1 (0.3) On desktop the hero paragraph and buttons sit over the campers' faces in the canoe. Consider shifting the crop or the text block.
- s6 (0.3) Six rows with repeated checkmark bullets is long. Consider a simple table of program, ages, dates and place, as the plan describes.

#### Ovi

# /dates-and-prices — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fdates-and-prices&perspective=published

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-


### /parents/medical-care (page-parents-medical-care, 9 sections, captured 2026-11-09T09:43)

Deterministic layer: axe color-contrast; hydration; ends with directorCta. Desktop 11369px tall, phone 16181px.

Sections: 1 innerHero, 2 stackedFeatureRows, 3 storyFeature, 4 stackedTimeline, 5 storyFeature, 6 stackedFeatureRows, 7 benefitCards, 8 imageCollageFeature, 9 directorCta.

#### opus-5-5: fail (confidence 0.6), 102 s, $1.37

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 9 | directorCta | both | section-order-rule | major | 0.6 | The page ends with a directorCta, not the one closing ctaBanner that the rules require. Its buttons are 'Call the office' (tel:) and 'Write a Message' (/contact), but the plan's closing step asks for 'Ask about camp' as the main button and 'Register' as the second. | desktop/sections/09-directorCta.png; desktop/aria.yml lines 250-258; ref/section-rules.md 'One ask at a time'; ref/page-plan.md 'Note and next step' | rules | |
| 2 | 3 | storyFeature | both | plan-mismatch | minor | 0.7 | 'Our medical team' has no faces with names and roles. The plan's C2 proof asks for 2–3 medical team faces with names and roles. The section shows one photo of a first-aid kit, with the camper's face partly hidden, plus a 'Meet our team' link. | desktop/sections/03-storyFeature.png; ref/page-plan.md 'Our medical team' Proof | plan-comparison | |
| 3 | 5 | storyFeature | both | contrast-or-color | minor | 0.9 | The 'AT NIGHT' eyebrow (green #1a7f52 on cream #f1e7ce, 14px) has a contrast ratio of 4.06:1, below WCAG AA's 4.5:1. | axe:color-contrast (#story-feature-night eyebrow); desktop/sections/05-storyFeature.png | deterministic | |
| 4 | 0 | page | both | console-or-hydration | minor | 0.7 | React logs a hydration error on both viewports: server HTML attributes did not match the client properties. | deterministic.json hydration / consoleErrorsAndWarnings | deterministic | |
| 5 | 1 | innerHero | phone | layout-break | minor | 0.75 | In the phone hero stats, '12 AM and 3 AM' wraps so 'AM' sits alone on its own line, and '3 clearances' breaks after the '3'. The 2-column stat grid is too narrow for these labels at 390px. | phone/sections/01-innerHero.png | screenshot | |
| 6 | 9 | directorCta | both | copy-or-placeholder | minor | 0.75 | Stray capitals across the page: 'Got Questions', 'Write a Message' and '15 minute call' in section 9 (should be '15-minute'), 'Blood Glucose checks' in section 2, 'at Midnight' in section 5, and 'the Dietitians will provide' in section 7. | text.txt; desktop/sections/09-directorCta.png, 02-stackedFeatureRows.png, 05-storyFeature.png, 07-benefitCards.png | aria-or-text | |
| 7 | 2 | stackedFeatureRows | both | copy-or-placeholder | minor | 0.6 | Some bullets read like pasted internal notes, not page copy. In section 2: '(If applicable. If camper's CGM is not compatible with our system, we may offer an alternative.)'. In section 6: the '(The Medical Director reserves the right… not FDA approved).' parenthetical, which ends in ').' | desktop/sections/02-stackedFeatureRows.png; desktop/sections/06-stackedFeatureRows.png | screenshot | |
| 8 | 4 | stackedTimeline | both | copy-or-placeholder | minor | 0.5 | Each timeline card shows its step number twice: the large '01' and again in the small label '01 · 7:00 AM'. | desktop/sections/04-stackedTimeline.png; text.txt lines 79-147 | screenshot | |

Taste suggestions:

- s3 (0.5) On phone, the first-aid-kit photo is cropped so the camper's head is cut at the top. A crop that keeps her face, or a photo of medical staff with campers, would show the 'people who care' better.
- s6 (0.4) The 'Your child's own doctor decides' row and the 'Ask about camp' link inside 'When we call you' could move to the closing section. The pumps/lows section would then stay purely informational.
- s3 (0.3) The hospital list would scan faster for Beth (the nurse reader) as two columns or a smaller logo-style list. The full-width bullet list makes the section long.
- s5 (0.4) The plan's optional nurse or parent quote about nights would strengthen the 'At night' section, if Setebaid supplies one.

#### sonnet-5-5: fail (confidence 0.65), 55 s, $0.47

| # | Sec | Type | View | Class | Sev | Conf | Finding | Evidence | Source | Ovi |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 5 | storyFeature | both | contrast-or-color | major | 0.8 | The "AT NIGHT" eyebrow is green (#1a7f52) on cream (#f1e7ce) at 14px. Contrast is 4.06:1, below the 4.5:1 minimum for small text. | axe:color-contrast (deterministic.json, desktop and phone); desktop/sections/05-storyFeature.png | deterministic | |
| 2 | 9 | directorCta | both | section-order-rule | minor | 0.45 | The page ends with a directorCta, but the section rules say a page ends with one closing ctaBanner. The closing ask offers Call the office and Write a Message. The plan's second choice, Register, is missing from the end. Hero and section 6 do carry Ask about camp and Register. | ref/section-rules.md; deterministic.json sectionRules.lastType=directorCta; desktop/sections/09-directorCta.png | rules | |
| 3 | 0 | page | both | console-or-hydration | minor | 0.4 | A hydration mismatch error appears in the console on both viewports. The storyFeature images also warn about a parent with position sticky. This is visually harmless. | deterministic.json hydration and consoleErrorsAndWarnings | deterministic | |
| 4 | 9 | directorCta | both | copy-or-placeholder | minor | 0.35 | The heading and button use inconsistent capitalization: "Got Questions" and "Write a Message", while other headings and buttons use sentence case. | desktop/sections/09-directorCta.png; text.txt | screenshot | |
| 5 | 3 | storyFeature | both | plan-mismatch | minor | 0.35 | The plan asks for 2–3 faces with names and roles of the medical team. The section shows a photo of campers and a first-aid kit, with no named faces. The nurse or parent quote is also absent, though the plan says "if Setebaid has one". | desktop/sections/03-storyFeature.png; ref/page-plan.md | plan-comparison | |

Taste suggestions:

- s4 (0.3) On desktop the timeline has a large empty dark area to the left of the cards, above and below the heading. This is the sticky heading design. A shorter list or a photo could fill the space.
- s6 (0.4) This is a very long single feature-rows section (about 2000px desktop, 2890px phone) with a lot of text. Splitting out "When we call you" or the doctor note would help scanning.
- s2 (0.3) Section 2 and section 6 are both stackedFeatureRows with the same look. Varying one of them would help the page rhythm.
- s1 (0.3) On phone the hero stat "3 clearances" wraps to two lines and the stat grid feels cramped. Shorter stat labels would help.
- s2 (0.3) The parenthetical in the CGM bullet ("If applicable. If camper's CGM is not compatible...") reads as pasted legacy copy. Tighten it.

#### Ovi

# /parents/medical-care — Ovi's verdict

Judge it the usual way, in Studio Presentation, before you read the agent's findings:
https://setebaid.sanity.studio/presentation?preview=%2Fparents%2Fmedical-care&perspective=published

Verdict: pass / fail
Minutes spent:

Defects (things you would send back; one per line, with the section and desktop/phone):
-

Taste changes (things you would change yourself; one per line):
-

