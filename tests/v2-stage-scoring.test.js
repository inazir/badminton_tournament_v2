const assert = require("node:assert/strict");
const test = require("node:test");
const model = require("../v2-model.js");

const base = { gamesPerMatch: 1, gamePointsToWin: 21, winningMargin: 1, maxPoints: 21,
  winPoints: 2, drawPoints: 1, lossPoints: 0, policyVersion: 2,
  tieBreakers: ["matchPoints", "pointDifference", "headToHead", "pointsScored", "matchWins"],
  stageFormats: {
    group: { gamesPerMatch: 1, gamePointsToWin: 21, winningMargin: 1, maxPoints: 21 },
    semifinal: { gamesPerMatch: 1, gamePointsToWin: 21, winningMargin: 2, maxPoints: 30 },
    final: { gamesPerMatch: 3, gamePointsToWin: 15, winningMargin: 2, maxPoints: 30 },
    thirdPlace: { gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 2, maxPoints: 30 }
  } };
const g = (s1, s2) => [{ s1: String(s1), s2: String(s2) }];

test("group margin-1 cap-21 examples", () => {
  assert.equal(model.validateMatchGames(g(21, 19), base, "group").winnerIndex, 0);
  assert.equal(model.validateMatchGames(g(21, 20), base, "group").winnerIndex, 0);
  const cont = model.validateMatchGames(g(20, 20), base, "group");
  assert.equal(cont.valid, true); assert.equal(cont.winnerIndex, null);
  assert.equal(model.validateMatchGames(g(21, 21), base, "group").valid, false);
  assert.equal(model.validateMatchGames(g(22, 20), base, "group").valid, false);
});

test("semifinal/final margin-2 cap-30 examples", () => {
  assert.equal(model.validateMatchGames(g(21, 19), base, "semifinal").winnerIndex, 0);
  assert.equal(model.validateMatchGames(g(21, 20), base, "semifinal").winnerIndex, null);
  assert.equal(model.validateMatchGames(g(22, 20), base, "semifinal").winnerIndex, 0);
  assert.equal(model.validateMatchGames(g(30, 29), base, "semifinal").winnerIndex, 0);
  assert.equal(model.validateMatchGames(g(30, 30), base, "semifinal").valid, false);
  assert.equal(model.validateMatchGames(g(23, 20), base, "semifinal").valid, false);
  assert.equal(model.validateMatchGames(g(15, 14), base, "thirdPlace").winnerIndex, null);
  assert.equal(model.validateMatchGames(g(16, 14), base, "thirdPlace").winnerIndex, 0);
});

test("best-of-3 final stops when decided and rejects extra games", () => {
  const win = model.validateMatchGames([...g(15, 10), ...g(15, 12)], base, "final");
  assert.equal(win.winnerIndex, 0); assert.deepEqual(win.gamesWon, [2, 0]);
  assert.equal(model.validateMatchGames([...g(15, 10), ...g(15, 12), ...g(15, 1)], base, "final").valid, false);
  const decider = model.validateMatchGames([...g(15, 10), ...g(10, 15), ...g(17, 15)], base, "final");
  assert.equal(decider.winnerIndex, 0);
});

test("stage derived from match and config validated", () => {
  assert.equal(model.stageForMatch({ id: "SF1", title: "Semifinal 1" }), "semifinal");
  assert.equal(model.stageForMatch({ id: "FINAL", title: "Final" }), "final");
  assert.equal(model.stageForMatch({ id: "THIRD", title: "Third-place match" }), "thirdPlace");
  assert.equal(model.stageForMatch({ id: "m1", groupId: "g1" }), "group");
  assert.equal(model.validateScoringConfig(base), "");
  const bad = JSON.parse(JSON.stringify(base)); bad.stageFormats.final.maxPoints = 10;
  assert.match(model.validateScoringConfig(bad), /final maximum/);
  const bad2 = JSON.parse(JSON.stringify(base)); bad2.stageFormats.group.gamesPerMatch = 5;
  assert.match(model.validateScoringConfig(bad2), /group games/);
});

test("group standings use 21-20 group result; WO/RET/DISQ still work", () => {
  const cat = model.createCategory({ name: "S", type: "singles" });
  cat.scoring = JSON.parse(JSON.stringify(base));
  cat.participants = { a: { id: "a", name: "A" }, b: { id: "b", name: "B" } };
  cat.groups = { g1: { id: "g1", name: "G1", entrantIds: ["a", "b"] } };
  cat.matches = { m1: { id: "m1", groupId: "g1", leg: 1, round: 1, t1: "a", t2: "b",
    status: "completed", resultType: "win", officialScore: true, games: g(21, 20) } };
  const st = model.calculateStandings(cat, cat.groups.g1);
  assert.equal(st[0].id, "a"); assert.equal(st[0].matchPoints, 2); assert.equal(st[0].pointDifference, 1);
  for (const rt of ["walkover", "retirement", "disqualification"]) {
    const r = model.getMatchResult({ id: "FINAL", title: "Final", status: "completed",
      resultType: rt, winnerId: "a", t1: "a", t2: "b", games: [] }, base);
    assert.equal(r.valid, true); assert.equal(r.winnerIndex, 0);
  }
});

test("playoff bracket inherits stage formats and resolves with semifinal rules", () => {
  const b = model.generatePlayoffBracket(["a", "b", "c", "d"], "semifinal-third-place", base);
  assert.equal(b.matches.SF1.stage, "semifinal");
  assert.equal(b.matches.FINAL.stage, "final");
  assert.equal(b.matches.THIRD.stage, "thirdPlace");
  assert.equal(b.scoring.stageFormats.final.gamesPerMatch, 3);
  b.matches.SF1.games = g(22, 20); // invalid in group, valid semifinal
  b.matches.SF2.games = g(21, 19);
  assert.equal(model.resolvePlayoffParticipant(b, b.matches.FINAL.t1), "a");
  assert.equal(model.resolvePlayoffParticipant(b, b.matches.THIRD.t1), "d");
});

test("backward compatibility: no stageFormats keeps base rules everywhere", () => {
  const legacy = { ...base }; delete legacy.stageFormats;
  assert.equal(model.getMatchResult({ id: "FINAL", title: "Final", games: g(21, 20) }, legacy).winnerIndex, 0);
  assert.equal(model.scoringForStage(legacy, "final"), legacy);
});

test("scorer RPC-shaped matches use stage rules (regression)", () => {
  // get_assigned_tournaments returns stage:'playoff' + title + effective scoring
  const sfScoring = model.scoringForStage(base, "semifinal");
  const sf = { id: "SF1", stage: "playoff", title: "Semifinal 1" };
  const sfResult = model.validateMatchGames(g(22, 20), model.scoringForMatch(sf, sfScoring));
  assert.equal(sfResult.valid, true); assert.equal(sfResult.winnerIndex, 0);
  const finScoring = model.scoringForStage(base, "final");
  const fin = { id: "FINAL", stage: "playoff", title: "Final" };
  const finResult = model.validateMatchGames(
    [{ s1: "15", s2: "10" }, { s1: "15", s2: "12" }, { s1: "", s2: "" }],
    model.scoringForMatch(fin, finScoring));
  assert.equal(finResult.valid, true); assert.equal(finResult.winnerIndex, 0);
  assert.equal(finResult.games.length, 2);
  const grp = { id: "m1", stage: "group", title: "" };
  assert.equal(model.validateMatchGames(g(21, 20),
    model.scoringForMatch(grp, model.scoringForStage(base, "group"))).winnerIndex, 0);
});

test("SQL score_result does not re-apply group format (regression)", () => {
  const fs = require("node:fs");
  const sql = fs.readFileSync("supabase/migrations/20261221000000_stage_scoring.sql", "utf8");
  assert.ok(!sql.includes(`stage_scoring(p_scoring, '{"stage":"group"}'::jsonb)`),
    "score_result must not overwrite stage scoring with group format");
});
