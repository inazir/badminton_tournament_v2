const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("../v2-model.js");

function ids(count) {
  return Array.from({ length: count }, (_, index) => `e${index + 1}`);
}

function assertSchedule(result, entrantIds, targetDegrees) {
  assert.equal(result.status, "ready");
  assert.equal(model.validateFixedLeagueSchedule(entrantIds, targetDegrees, result.matches).valid, true);
  assert.equal(new Set(result.matches.map((match) => match.id)).size, result.matches.length);
  assert.ok(result.matches.every((match) => match.t1 !== match.t2 && match.status === "scheduled"));
}

test("fixed-match scheduler covers required entrant and match combinations", () => {
  const cases = [
    [5, 2, null],
    [5, 3, { mode: "one-fewer", entrantId: "e5", confirmed: true }],
    [6, 3, null],
    [7, 4, null],
    [8, 3, null],
    [2, 1, null],
    [3, 2, null]
  ];
  cases.forEach(([count, matchesPerEntrant, adjustment]) => {
    const entrantIds = ids(count);
    const result = model.generateFixedLeagueSchedule(entrantIds, matchesPerEntrant, {
      adjustment,
      seed: 11
    });
    assertSchedule(result, entrantIds, result.targetDegrees);
    assert.equal(result.metadata.repeatCount, 0);
    assert.equal(result.metadata.minimumRematchesProven, true);
    assert.equal(result.metadata.minimumRoundsProven, true);
  });
});

test("odd degree totals require an explicit fair adjustment", () => {
  const entrantIds = ids(5);
  const plan = model.planFixedLeagueSchedule(entrantIds, 3);
  assert.equal(plan.status, "adjustment-required");
  assert.deepEqual(plan.options.map((option) => option.mode), ["one-fewer", "one-extra"]);

  const unconfirmed = model.generateFixedLeagueSchedule(entrantIds, 3, {
    adjustment: { mode: "one-fewer", entrantId: "e5" }
  });
  assert.equal(unconfirmed.status, "adjustment-required");
  assert.equal(unconfirmed.matches.length, 0);

  const fewer = model.generateFixedLeagueSchedule(entrantIds, 3, {
    adjustment: { mode: "one-fewer", entrantId: "e5", confirmed: true }
  });
  assert.deepEqual(Object.values(fewer.targetDegrees), [3, 3, 3, 3, 2]);
  assert.equal(fewer.matches.length, 7);
  assert.deepEqual(fewer.adjustment, { mode: "one-fewer", entrantId: "e5", confirmed: true });

  const extra = model.generateFixedLeagueSchedule(entrantIds, 3, {
    adjustment: { mode: "one-extra", entrantId: "e2", confirmed: true }
  });
  assert.deepEqual(Object.values(extra.targetDegrees), [3, 4, 3, 3, 3]);
  assert.equal(extra.matches.length, 8);
});

test("repeated opponents are allowed and minimised when unavoidable", () => {
  const result = model.generateFixedLeagueSchedule(ids(5), 6, { seed: 3 });
  assertSchedule(result, ids(5), result.targetDegrees);
  assert.equal(result.metadata.repeatCount, 5);
  assert.equal(result.metadata.repeatLowerBound, 5);
  assert.equal(result.metadata.minimumRematchesProven, true);
});

test("scheduler validates limits, invalid input and global search budget", () => {
  assert.equal(model.planFixedLeagueSchedule(["only"], 1).status, "invalid");
  assert.equal(model.planFixedLeagueSchedule(ids(65), 1).status, "invalid");
  assert.equal(model.planFixedLeagueSchedule(ids(4), 0).status, "invalid");
  assert.equal(model.planFixedLeagueSchedule(ids(4), 33).status, "invalid");
  assert.equal(model.planFixedLeagueSchedule(ids(64), 32).status, "invalid");
  assert.equal(model.planFixedLeagueSchedule(["a", "a"], 1).status, "invalid");
  const exhausted = model.generateFixedLeagueSchedule(ids(6), 3, { searchBudget: 1 });
  assert.equal(exhausted.status, "budget-exhausted");
  assert.equal(exhausted.matches.length, 0);
  assert.equal(exhausted.budgetExhausted, true);
});

test("scheduler is deterministic for a given seed apart from fixture IDs", () => {
  const strip = (result) => result.matches.map(({ round, t1, t2 }) => ({ round, t1, t2 }));
  const first = model.generateFixedLeagueSchedule(ids(7), 4, { seed: 42 });
  const second = model.generateFixedLeagueSchedule(ids(7), 4, { seed: 42 });
  assert.deepEqual(strip(first), strip(second));
  assert.deepEqual(first.byes, second.byes);
});

function fixedCategory(entrantIds = ["a", "b", "c", "d"]) {
  const category = model.createCategory({
    name: "Fixed League",
    type: "singles",
    format: "single-league-fixed-matches",
    matchesPerEntrant: 3
  });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = Object.fromEntries(entrantIds.map((id) => [id, { id, name: id.toUpperCase() }]));
  category.fixedLeague.entrantIds = entrantIds.slice();
  category.fixedLeague.targetDegrees = Object.fromEntries(entrantIds.map((id) => [id, 3]));
  category.fixedLeague.generation = { seed: 1, rounds: 3, fixtureCount: 6, repeatCount: 0 };
  category.fixtures = { type: "single-league-fixed-matches", rounds: 3, byes: [] };
  return category;
}

function leagueMatch(id, t1, t2, games, status = "completed", resultType = "win", officialScore = true) {
  return {
    id,
    groupId: "league",
    leg: 1,
    round: 1,
    t1,
    t2,
    games,
    time: "",
    court: "",
    status,
    resultType,
    officialScore
  };
}

test("policy v2 standings separate status from result and exclude unresolved/cancelled scores", () => {
  const category = fixedCategory();
  category.matches = {
    win: leagueMatch("win", "a", "b", [{ s1: "21", s2: "10" }]),
    adminDraw: leagueMatch("adminDraw", "a", "c", [], "completed", "draw", false),
    scoredDraw: leagueMatch("scoredDraw", "b", "c", [{ s1: "18", s2: "18" }], "completed", "draw", true),
    suspended: leagueMatch("suspended", "a", "d", [{ s1: "20", s2: "0" }], "suspended", "no-result", false),
    cancelled: leagueMatch("cancelled", "b", "d", [{ s1: "21", s2: "0" }], "cancelled", "no-result", false)
  };
  const standings = Object.fromEntries(model.calculateStandings(category).map((entry) => [entry.id, entry]));
  assert.equal(standings.a.matchPoints, 3);
  assert.equal(standings.a.played, 2);
  assert.equal(standings.a.pointsFor, 21);
  assert.equal(standings.b.matchPoints, 1);
  assert.equal(standings.b.played, 2);
  assert.equal(standings.b.losses, 1);
  assert.equal(standings.b.draws, 1);
  assert.equal(standings.c.matchPoints, 2);
  assert.equal(standings.c.pointsFor, 18);
  assert.equal(standings.d.played, 0);
  assert.equal(standings.d.matchPoints, 0);
  assert.equal(model.getMatchResult(category.matches.suspended, category.scoring).unresolved, true);
  assert.equal(model.getMatchResult(category.matches.cancelled, category.scoring).cancelled, true);
});

test("head-to-head aggregates direct matches before total rally points", () => {
  const category = fixedCategory(["a", "b", "c", "d", "e"]);
  category.matches = {
    ab1: leagueMatch("ab1", "a", "b", [{ s1: "21", s2: "19" }]),
    ab2: leagueMatch("ab2", "b", "a", [], "completed", "draw", false),
    ac: leagueMatch("ac", "a", "c", [{ s1: "21", s2: "21" }], "completed", "draw", true),
    bd: leagueMatch("bd", "b", "d", [{ s1: "21", s2: "17" }]),
    be: leagueMatch("be", "b", "e", [], "completed", "draw", false)
  };
  const standings = model.calculateStandings(category);
  assert.deepEqual(standings.slice(0, 2).map((entry) => entry.id), ["a", "b"]);
  assert.equal(standings[0].matchPoints, standings[1].matchPoints);
  assert.equal(standings[0].pointDifference, standings[1].pointDifference);
  assert.ok(model.headToHeadComparison(category, null, "a", "b") < 0);
});

test("three-way ties skip head-to-head mini-table and support manual resolution", () => {
  const category = fixedCategory(["a", "b", "c"]);
  category.matches = {
    ab: leagueMatch("ab", "a", "b", [{ s1: "21", s2: "18" }]),
    bc: leagueMatch("bc", "b", "c", [{ s1: "21", s2: "18" }]),
    ca: leagueMatch("ca", "c", "a", [{ s1: "21", s2: "18" }])
  };
  const tie = model.getStandingsTieGroups(category, null)[0];
  assert.deepEqual(tie.entrantIds.slice().sort(), ["a", "b", "c"]);
  assert.equal(tie.resolved, false);
  model.setManualTieResolution(category, null, ["c", "a", "b"]);
  assert.deepEqual(model.calculateStandings(category).map((entry) => entry.id), ["c", "a", "b"]);

  category.participants.a.name = "Renamed";
  category.matches.ab.court = "Court 9";
  category.matches.ab.time = "19:00";
  category.matches = { ca: category.matches.ca, ab: category.matches.ab, bc: category.matches.bc };
  assert.equal(model.getStandingsTieGroups(category, null)[0].resolved, true);

  category.matches.ab.games = [{ s1: "21", s2: "17" }];
  category.matches.bc.games = [{ s1: "21", s2: "17" }];
  category.matches.ca.games = [{ s1: "21", s2: "17" }];
  assert.equal(model.getStandingsTieGroups(category, null)[0].resolved, false);
});

test("qualification cutoff tie is detected until manually resolved", () => {
  const category = fixedCategory(["a", "b", "c", "d"]);
  category.matches = {
    ab: leagueMatch("ab", "a", "b", [{ s1: "21", s2: "10" }]),
    ac: leagueMatch("ac", "a", "c", [{ s1: "21", s2: "10" }]),
    bc: leagueMatch("bc", "b", "c", [], "completed", "draw", false)
  };
  const tie = model.getQualificationTie(category, null, 2);
  assert.ok(tie);
  assert.equal(tie.resolved, false);
  model.setManualTieResolution(category, null, tie.entrantIds.slice().reverse());
  assert.equal(model.getQualificationTie(category, null, 2).resolved, true);
});

test("legacy scoring remains unchanged while policy v2 gives one draw point", () => {
  const legacy = model.createCategory({ name: "Legacy", type: "singles" });
  legacy.scoring = {
    gamePointsToWin: 21,
    gamesPerMatch: 1,
    winningMargin: 0,
    maxPoints: null,
    winPoints: 2,
    drawPoints: 0,
    lossPoints: 0,
    tieBreakers: ["matchPoints", "matchWins", "gameDifference", "pointDifference", "pointsScored"]
  };
  legacy.participants = { a: { id: "a", name: "A" }, b: { id: "b", name: "B" } };
  legacy.matches = {
    draw: { id: "draw", groupId: "g", leg: 1, round: 1, t1: "a", t2: "b", games: [{ s1: "21", s2: "21" }], legacySingleGame: true }
  };
  assert.equal(model.calculateStandings(legacy)[0].matchPoints, 0);
  assert.equal(model.validateScoringConfig(legacy.scoring), "");

  const current = fixedCategory(["a", "b"]);
  current.matches = {
    draw: leagueMatch("draw", "a", "b", [], "completed", "draw", false)
  };
  assert.equal(model.calculateStandings(current)[0].matchPoints, 1);
  assert.notEqual(model.validateScoringConfig({ ...current.scoring, drawPoints: 0 }), "");
});

test("fixed league data round-trips through validated local storage", () => {
  const storage = require("../v2-storage.js");
  const tournament = model.createTournament({ name: "Storage" });
  const category = fixedCategory(["a", "b", "c", "d", "e"]);
  const generated = model.generateFixedLeagueSchedule(
    category.fixedLeague.entrantIds,
    3,
    { adjustment: { mode: "one-fewer", entrantId: "e", confirmed: true }, seed: 9 }
  );
  category.fixedLeague.targetDegrees = generated.targetDegrees;
  category.fixedLeague.adjustment = generated.adjustment;
  category.fixedLeague.generation = generated.metadata;
  category.fixtures = {
    type: "single-league-fixed-matches",
    rounds: generated.metadata.rounds,
    byes: generated.byes
  };
  category.matches = Object.fromEntries(generated.matches.map((match) => [match.id, match]));
  tournament.categories[category.id] = category;
  const store = { tournaments: { [tournament.id]: tournament } };
  const values = new Map();
  const localStorage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  storage.save(store, localStorage);
  const loaded = storage.load(localStorage).tournaments[tournament.id].categories[category.id];
  assert.equal(loaded.format, "single-league-fixed-matches");
  assert.deepEqual(loaded.fixedLeague.adjustment, generated.adjustment);
  assert.equal(Object.keys(loaded.matches).length, 7);

  const invalid = JSON.parse(JSON.stringify(store));
  const invalidCategory = invalid.tournaments[tournament.id].categories[category.id];
  invalidCategory.fixedLeague.adjustment.confirmed = false;
  assert.throws(() => storage.validateStore(invalid), /adjustment confirmation/);

  const duplicateRound = JSON.parse(JSON.stringify(store));
  const duplicateCategory = duplicateRound.tournaments[tournament.id].categories[category.id];
  Object.values(duplicateCategory.matches).forEach((match) => { match.round = 1; });
  assert.throws(() => storage.validateStore(duplicateRound), /plays twice|Invalid Fixed-Match League schedule/);
});

test("scheduler achieves minimum rounds for review regression configurations", () => {
  const cases = [
    [12, 4, 4, 0],
    [18, 3, 3, 0],
    [20, 4, 4, 0],
    [20, 8, 8, 0],
    [12, 11, 11, 0],
    [5, 2, 3, 1],
    [6, 3, 3, 0],
    [7, 4, 5, 1],
    [8, 3, 3, 0]
  ];
  cases.forEach(([count, matchesPerEntrant, rounds, completedByes]) => {
    const entrantIds = ids(count);
    const result = model.generateFixedLeagueSchedule(entrantIds, matchesPerEntrant, { seed: 1 });
    assertSchedule(result, entrantIds, result.targetDegrees);
    assert.equal(result.metadata.rounds, rounds, `${count}x${matchesPerEntrant} rounds`);
    assert.equal(result.metadata.rounds, result.metadata.roundLowerBound);
    assert.equal(result.metadata.minimumRoundsProven, true);
    assert.equal(result.metadata.repeatCount, result.metadata.repeatLowerBound);
    assert.equal(result.metadata.minimumRematchesProven, true);
    assert.equal(result.metadata.completedEntrantByes, completedByes,
      `${count}x${matchesPerEntrant} completed-entrant byes`);
  });

  const adjusted = model.generateFixedLeagueSchedule(ids(5), 3, {
    adjustment: { mode: "one-fewer", entrantId: "e5", confirmed: true },
    seed: 1
  });
  assertSchedule(adjusted, ids(5), adjusted.targetDegrees);
  assert.equal(adjusted.metadata.rounds, 4);
  assert.equal(adjusted.metadata.completedEntrantByes, 1);
});

test("scheduler parameter sweep preserves degrees, rounds and repeat lower bounds", () => {
  for (let count = 2; count <= 24; count += 1) {
    for (let matchesPerEntrant = 1; matchesPerEntrant <= 12; matchesPerEntrant += 1) {
      const entrantIds = ids(count);
      const adjustments = (count * matchesPerEntrant) % 2 === 1
        ? [
          { mode: "one-fewer", entrantId: entrantIds[entrantIds.length - 1], confirmed: true },
          { mode: "one-extra", entrantId: entrantIds[entrantIds.length - 1], confirmed: true }
        ]
        : [null];
      adjustments.forEach((adjustment) => {
        const result = model.generateFixedLeagueSchedule(
          entrantIds,
          matchesPerEntrant,
          { adjustment, seed: 5 }
        );
        assertSchedule(result, entrantIds, result.targetDegrees);
        assert.equal(result.metadata.rounds, result.metadata.roundLowerBound,
          `${count}x${matchesPerEntrant} ${adjustment?.mode || ""} rounds`);
        assert.equal(result.metadata.repeatCount, result.metadata.repeatLowerBound,
          `${count}x${matchesPerEntrant} ${adjustment?.mode || ""} repeats`);
        assert.equal(result.metadata.minimumRoundsProven, true);
        assert.equal(result.metadata.minimumRematchesProven, true);
        assert.ok(result.metadata.searchNodesUsed <= result.metadata.searchBudget);
        const degrees = Object.fromEntries(entrantIds.map((id) => [id, 0]));
        const roundEntrants = new Map();
        result.matches.forEach((match) => {
          assert.notEqual(match.t1, match.t2);
          degrees[match.t1] += 1;
          degrees[match.t2] += 1;
          if (!roundEntrants.has(match.round)) roundEntrants.set(match.round, new Set());
          const inRound = roundEntrants.get(match.round);
          assert.equal(inRound.has(match.t1), false);
          assert.equal(inRound.has(match.t2), false);
          inRound.add(match.t1);
          inRound.add(match.t2);
        });
        assert.deepEqual(degrees, result.targetDegrees);
      });
    }
  }
});

test("search budget is never exceeded and exhaustion returns no partial schedule", () => {
  [1, 2, 3, 5, 10, 50].forEach((searchBudget) => {
    const result = model.generateFixedLeagueSchedule(ids(9), 4, {
      seed: 1,
      searchBudget
    });
    const used = result.metadata ? result.metadata.searchNodesUsed : result.searchNodesUsed;
    assert.ok(used <= searchBudget, `used ${used} <= budget ${searchBudget}`);
    if (result.status === "budget-exhausted") {
      assert.equal(result.matches.length, 0);
      assert.equal(result.byes.length, 0);
    }
  });
  const exhausted = model.generateFixedLeagueSchedule(ids(6), 3, { searchBudget: 1 });
  assert.equal(exhausted.status, "budget-exhausted");
  assert.equal(exhausted.searchNodesUsed, 1);
  assert.equal(exhausted.matches.length, 0);
});
