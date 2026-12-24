# Single League – Fixed Matches

Status: implemented on development branch `phase-2/fixed-match-league`.
Not merged, deployed, or applied to production Supabase.

## Data model

- `category.format` is `group-round-robin` or
  `single-league-fixed-matches`. Absent format means a legacy traditional
  category.
- Fixed categories store `fixedLeague.matchesPerEntrant`, an entrant-ID
  snapshot, exact `targetDegrees`, confirmed adjustment, generation metadata,
  and `cancelledResolutionConfirmed`.
- Singles entrants are player IDs; Doubles entrants are team IDs.
- Fixed matches stay in `category.matches` with `groupId: "league"`. In
  Supabase they keep table stage `group`; no `league` stage is introduced.
- Match `status` is separate from `resultType`:
  `scheduled`, `in-progress`, `suspended`, `completed`, or `cancelled`;
  result is `win`, `draw`, or `no-result`.
- `officialScore` is boolean. True means entered games are official rally
  scores. False covers administrative draws and retained partial scores from
  suspended/cancelled matches.

## Scheduling

Safety limits: 2–64 entrants, 1–32 requested matches per entrant, at most 512
fixtures and 64 rounds, default global search budget 200,000 nodes (maximum
1,000,000).

The deterministic scheduler targets the mathematical round lower bound
`max(maximum target degree, ceil(fixtures / floor(entrants / 2)))` directly:

- Even entrant counts use repeated circle-method 1-factorisation cycles.
  Each full cycle is `entrants - 1` perfect-matching rounds covering every
  pair once, so total rounds equal the target degree and repeated opponents
  are balanced across cycles.
- Odd entrant counts decompose target degrees into complete-graph cycles
  (circle method with a dummy bye entrant; every pair once per cycle) plus a
  remainder. The remainder is built by bye quota: in `R` rounds an entrant
  with target degree `d` is bye exactly `R - d` times, with balanced
  odd-sized bye groups. Each round's playing entrants are perfectly matched
  with Edmonds' blossom maximum-matching algorithm, first avoiding pairs
  that have already met and only then progressively allowing repeats.

Exact target degrees and the lower-bound round count therefore hold by
construction when generation succeeds. Rounds are then permuted (greedy
choice plus pairwise-swap improvement) to minimise completed-entrant byes;
this changes round order only, never pairings or degrees.

Generation runs bounded deterministic attempts with different seeded
permutations and retains the best complete schedule by repeated opponents,
rounds, completed-entrant byes, then bye variance. A search node is one
construction/evaluation step (one round matching search, complete-graph
cycle, or ordering pass). The budget counter is checked before incrementing,
so `searchNodesUsed <= searchBudget` always holds. Exhaustion before any
complete schedule returns `budget-exhausted` with no fixtures; a partial
schedule is never returned. Metadata records seed, repeats, byes, lower
bounds, nodes used, budget exhaustion, and whether
minimum-round/minimum-rematch optimality is actually proven by reaching the
mathematical lower bound. Completed-entrant-bye optimality is not claimed
unless separately established; the value is reported for review.

When entrants × requested matches is odd, generation requires an explicit
organizer-confirmed `one-fewer` or `one-extra` adjustment for a selected
entrant. Degrees then differ by no more than one. Regeneration requires a new
confirmation.

## Scoring and tie-breakers

New categories use scoring policy v2: win 2, draw 1, loss 0. Existing saved
categories keep legacy scoring until an organizer explicitly adopts policy v2
in Standings.

Policy-v2 order: match points are fixed first, then a permutation of
rally-point difference, head-to-head, total rally points and wins, then
persisted manual resolution. The default permutation is rally-point
difference, head-to-head, total rally points, wins. A tournament may save
its own default permutation (`tournament.tieBreakers`, optional; absent
means the universal default) in Settings. Each policy-v2 category stores
its effective order in `category.scoring.tieBreakers` plus
`tieBreakerSource`: `"tournament"` follows the tournament default,
`"category"` is the category's own order, and a missing source (all older
saves) means tournament and is preserved as missing on save. New categories
inherit the tournament default; saving a new tournament default lists and
updates the following categories only. Legacy policy-v1 categories keep
their saved order and are never changed by the tournament default.

Ranking splits tied blocks criterion by criterion: a step only separates
entrants still tied after every earlier step. Head-to-head (aggregated over
all direct meetings: match points, rally-point difference, rally points)
applies only when the block reaching its step contains exactly two
entrants; three-or-more ties skip any mini-table, and a block that shrinks
to two at a later step does not go back to head-to-head. Entrants still
tied after every criterion need manual resolution. Changing an order that
moves standings or qualifiers requires confirmation and clears the affected
playoff bracket. Manual resolution changes ranking only. Its deterministic
fingerprint includes scope, entrants, relevant match IDs/results/official
rally scores, and the tie-breaker order only when it is not the universal
default; it excludes names, courts, times, unrelated groups, organizer,
and timestamps.

Suspended/in-progress/scheduled matches are unresolved and score nothing.
Cancelled matches score zero, are not played, and contribute no rally points.
They can be rescheduled; otherwise completion/playoffs require explicit
confirmation that they will not be rescheduled. Administrative draws award one
point each with zero rally points; scored draws use official rally scores.

## Persistence and privacy

LocalStorage and Firebase private snapshots are whole-store JSON. Browser and
Firebase Functions model copies are kept identical; storage copies retain only
their pre-existing empty-playoff validation difference.

Supabase needs no table/column/RLS change because fixed fields round-trip in
JSONB. Migration `20261217000000_fixed_match_league.sql` replaces semantic
functions for validation, standings, public projection, league champion, and
scorer submission. Public projection exposes format, overall standings, match
status/result/official score, and qualification, but not adjustment/generation
metadata, entrant IDs, scorer metadata, or tie signatures. Partial scores from
suspended/cancelled matches are suppressed publicly and in CSV export.

Assigned scorers can submit completed wins for scheduled/in-progress fixed
matches. Draw, suspend, cancel, and reschedule remain organizer workflows
unless product policy changes.

## Exports

CSV includes category format, League standings, status, result type, official
score marker, qualification, and official games/points only. The printable
A4 fixture sheet shows format, League fixtures, status/result, overall
standings, and retains blank score boxes for handwriting.

## Verification

Use Node 20.19.5 (`.nvmrc`):

```sh
npm ci
npm test
npm run test:e2e
supabase start
supabase test db
supabase stop --no-backup
```

The pgTAP suite plans 82 assertions. It must be run through Supabase CLI/CI;
a disposable Postgres function check is not a substitute for pgTAP or live
Auth/RLS/Realtime verification.

## Bulk player CSV import
Singles template:
```csv
player
Alice Example
Ben Example
```
Doubles template:
```csv
player,partner,team
Alice Example,Ben Example,Alice + Ben
Carl Example,David Example,Carl + David
```
Preview validates duplicates/missing fields with row errors; nothing is imported until confirmed.
