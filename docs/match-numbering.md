# Permanent tournament-wide match numbering

Every match has a permanent `match_number` (displayed `M1`, `M2`, …), unique
within its tournament and stable for the match's whole lifecycle. Internal
match IDs are unchanged.

## Allocation

- **Cloud (authoritative):** `save_tournament_store` allocates inside its
  transaction. The existing `tournament_state` row lock serialises saves and
  each tournament's row in `app_private.tournament_match_counters` is locked
  `FOR UPDATE`. Existing match IDs always keep their database number; new
  matches in an existing tournament ignore client-supplied numbers and take
  the next counter values (ordered by the client's provisional number, which
  reflects fixture creation order, then category/stage/round/group/leg/ID).
  The allocated store is returned to the client, which adopts it. A stale
  client therefore cannot renumber matches or rewind the counter; the
  optimistic revision check still rejects stale saves.
- **Local mode:** numbers are allocated from the persisted
  `tournament.nextMatchNumber` counter in the JSON store — never from
  `MAX(existing) + 1` during normal operation.
- **New tournament imported to cloud:** valid unique imported numbers are
  preserved and the counter is initialised above them; missing/duplicate
  numbers are allocated fresh values.
- Deleted match numbers are never reused (the counter table has no foreign
  key to `tournaments`, because sync deletes/reinserts tournament rows).
  Cancelled matches keep their numbers. Gaps are permitted.
- Playoffs are numbered when generated; no numbers are reserved in advance.
  Subsequent categories continue the same sequence.

## Regeneration

Regenerated fixtures are reconciled with existing records by logical identity
(group + leg + entrant pair; fixed-league entrant pair by occurrence; playoff
slot ID), never by array position. Unchanged fixtures keep their ID, number,
score, court/time and referee assignments. Only genuinely new matches receive
new numbers. Removing or changing a scored match requires explicit organizer
confirmation.

## Migration / backfill

`20261222000001_match_numbering.sql` adds `matches.match_number` (positive,
unique per tournament), `tournaments.next_match_number`, and the counter
table. Existing matches are backfilled deterministically by category order
(`sortOrder` if present, else name), group stage before playoffs, round,
group, leg, entrant names, then match ID. Already-assigned numbers are
preserved. Public projections are refreshed in the migration so published
tournaments expose `match_number`/`match_code` immediately. Historical scores,
IDs, standings, settings and scorer assignments are untouched.

**Before production migration:** export a JSON backup from the app first.
Production release requires explicit approval; the migration must be applied
before the new frontend is deployed.

## Display and search

The same `M<number>` is shown prominently in organizer fixtures and playoffs,
the scorer workspace, the public tournament page, CSV export
(`match_number`/`match_code` columns), and the printable fixture/scoresheet
PDF (replacing the old per-document sequence). Category, group, round, leg and
stage remain as secondary context. Organizer search (Fixtures tab) searches
all categories/stages of the selected tournament; scorer search filters the
assigned matches. `37`, `M37` and player names all match.

## Limitations

- Category/fixture creation order is not stored as an explicit sequence in the
  entity tables, so backfill tie-breakers use entrant names and match IDs.
- Player CSV import cannot create or overwrite matches, so it cannot affect
  match numbers. Backup import into an existing cloud tournament is governed
  by the server allocation rules above.
