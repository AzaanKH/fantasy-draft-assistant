# Assistant and draft workspace: refinements

Reviewed against the live demo (`/assistant`, `/draft`, 2026-12-15). The canvas in this folder (`index.html`) shows each change. Sources: Sleeper's draft room (`../sleeper-draft`) for how it looks. FantasyPros Draft Assistant for how it advises.

The layout stays as it is: the call at the top, the stat strip, suggestions, best available, roster needs. Nothing here rebuilds it.

## Keep

- **The call.** "Draft Jahmyr Gibbs" in Barlow 700 with cyan on the verb is the best thing on the screen. Sleeper has nothing like it. FantasyPros shows a ranked list without a single answer.
- **The stat strip.** % / +pts / Tier is the FantasyPros pick-predictor idea, but shorter.
- **Verdict tags** ("Can wait", "Likely available"), the lineup grid and the bye-week strip.
- **Position colours** used the same way on the board, tags and roster slots. Sleeper uses two sets (cells `#4aeacc` and tags `#27e757` are both RB). Your single set is better.

## Refine (in priority order)

1. **Show the #1 pick once.** Gibbs currently appears in the call, as suggestion #1 and in the "Viewing player" panel, all above the fold. Start the suggestions at #2 ("Other options") and have the side panel follow the row you hover or select. *Canvas: Signature, List row.*
2. **One framing for availability.** The call says "28% gone by 1.05". The rows say "72% available at 1.05". Use "% available at your next pick" everywhere, on one 0–100 track with a 50% tick. The "Likely there" bars are short fixed stubs right now, so 77% and 90% look almost the same. *Canvas: Signature, Meter.*
3. **Rename the lens switch.** "Ranked Fit / Best Pick / Best Player" read as synonyms. Use "Fits my roster / Best value / Best overall", with a tooltip sentence on each. Also drop "ECR anchor" and "legal roster" from visible copy. The full reasoning can keep them. *Canvas: Signature.*
4. **Give the call its action.** On the clock, the call's own button should be **Draft Gibbs**, the only cyan fill. Row buttons become outline "Queue", and Compare becomes secondary. Today the #1 row's cyan Queue competes with the call. *Canvas: Button, List row.*
5. **Replace "Before you: all 4 teams need every position. Context only…"** with the FantasyPros-style "Before your pick" grid: each team ahead of you, the starters it still needs, and a one-line takeaway ("All 4 need an RB. Expect a run."). *Canvas: Panel · teams picking before you.*
6. **Predict two picks ahead.** The FantasyPros pick predictor is useful because it answers "can I wait a round?". Add an "At 2.08" column next to "At 1.05". *Canvas: Meter.*
7. **Why this pick: three facts, one disclosure.** Value / Roster / Scarcity, each one sentence with a number. "Full reasoning" appears once, in the panel. Remove the "Full reasoning →" link from the row. *Canvas: Panel · why this pick.*
8. **Barlow only for the call and figures.** The roster-needs chips ("Jahmyr Gibbs RB · +325") set names in Barlow, which reads like a second headline. Use DM Sans 700 for names. *Rule 2.*
9. **One on-the-clock signal.** In the workspace, "YOU'RE ON THE CLOCK" (header), "Your turn · 2.08" (board chip), "R2 NOW" and the yellow cell all fire together. Keep the header banner and the yellow cell. Drop the chip. *Rule 3.*
10. **Table header.** "Available next pick" wraps onto two lines. Label it with the pick itself ("At 3.05"), as the Assistant's table already does.
11. **Orphan hint.** "Press 1–4" floats above the list on its own. Move it into the list header or the call's keyboard line.

## Add (FantasyPros has these; you don't yet)

- **Post-draft report card** (Draft Analyzer): a letter grade, league rank and the grade for each position group, plus your best value pick. This suits a keeper league well. *Canvas: Application.*
- **"Reach" verdict.** Flag a pick taken well before ADP, in lilac (tint plus word, no stripe). *Canvas: Tags.*

## Rules carried over

The existing bans stay in force: no pills, and no accent stripes (`agent/no-pill-shape`, `agent/no-accent-stripe`). Sleeper uses pills everywhere. This system deliberately doesn't.
