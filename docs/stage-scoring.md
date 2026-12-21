# Stage-specific match formats

Category scoring may carry `stageFormats` with `group`, `semifinal`, `final`
and `thirdPlace`, each `{ gamesPerMatch: 1|3, gamePointsToWin, winningMargin,
maxPoints }`. Categories without `stageFormats` (all pre-existing
tournaments) keep their saved base rules for every stage; nothing is migrated
or recalculated. Saving the Standings scoring form writes stage formats
(group format also becomes the base rules) and, as before, changing game
rules with saved scores asks for confirmation before clearing them.

Game completion is generic: a score is terminal when the leader reaches the
target with at least the winning margin, or reaches the maximum with a lead;
it is only valid if the previous rally state was not already terminal. So
group 21/margin 1/max 21 finishes 21-20 and rejects 21-21, while
semifinal/final 21/margin 2/max 30 continues at 21-20, finishes 22-20 and
30-29, and rejects 30-30 and unreachable scores such as 23-20.

Playoff matches carry a `stage` field (older brackets derive it from match
id/title). The bracket snapshots the category scoring including stage
formats. Organizer, scorer workspace, standings, export/PDF and the public
projection all resolve rules from the match stage. WO/RET/DISQ, draws,
suspended and cancelled handling are unchanged.

Supabase: `20261221000000_stage_scoring.sql` (repo only, not applied)
adds stage helpers and updates score validation, match outcome, store
validation, scorer workspace/submission and the public projection.
Apply only on staging first, after repairing production migration history;
never apply to production without explicit approval.

Manual check: Standings → set Group 1 game/21/margin 1/max 21, Semifinal
1/21/2/30, Final best of 3/15/2/30 → Save scoring. Enter group 21-20
(finished), semifinal 21-20 (in progress) then 22-20 (finished), final
15-10, 15-12 (finished in two games). Each match editor shows its stage
rules line.
