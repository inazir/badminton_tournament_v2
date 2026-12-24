"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const model = require("../v2-model.js");
const storage = require("../v2-storage.js");

const DEFAULT = ["matchPoints", "pointDifference", "headToHead", "pointsScored", "matchWins"];
const CRITERIA = ["pointDifference", "headToHead", "pointsScored", "matchWins"];

function permutations(items) {
  if (items.length < 2) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)])
      .map((rest) => [item, ...rest]));
}

function categoryWith(order, ids, matches, draws = []) {
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.scoring = {
    ...category.scoring,
    gamesPerMatch: 1,
    tieBreakers: order.slice(),
    tieBreakerSource: "category"
  };
  category.participants = Object.fromEntries(ids.map((id) => [id, { id, name: id.toUpperCase() }]));
  category.groups = { g: { id: "g", name: "Group", entrantIds: ids.slice() } };
  category.matches = {};
  matches.forEach(([t1, t2, s1, s2], index) => {
    category.matches[`m${index}`] = {
      id: `m${index}`, groupId: "g", t1, t2,
      games: [{ s1: String(s1), s2: String(s2) }]
    };
  });
  draws.forEach(([t1, t2], index) => {
    category.matches[`d${index}`] = {
      id: `d${index}`, groupId: "g", t1, t2, games: [],
      status: "completed", resultType: "draw", officialScore: false
    };
  });
  return category;
}

// Rich fixture: several match-point pools where every criterion, including
// head-to-head at different steps and wins, can move the order.
const RICH_IDS = "abcdefghijklmnopq".split("");
const RICH_MATCHES = [
  ["a", "b", 21, 19], ["b", "c", 21, 19], ["c", "a", 25, 23],
  ["d", "e", 21, 10], ["e", "f", 21, 19], ["f", "d", 21, 19],
  ["g", "h", 21, 5], ["h", "g", 21, 19],
  ["i", "j", 21, 19], ["j", "k", 21, 19],
  ["l", "m", 21, 10], ["m", "n", 21, 19], ["n", "o", 21, 5], ["o", "p", 21, 19]
];
const RICH_DRAWS = [
  ["i", "k"], ["l", "p"], ["l", "q"], ["m", "p"],
  ["m", "q"], ["n", "p"], ["n", "q"], ["o", "q"]
];

// Independent reference: stats and head-to-head recomputed from the raw
// fixture, blocks split criterion by criterion.
function referenceRanking(order, ids, matches, draws) {
  const stats = Object.fromEntries(ids.map((id) => [id, {
    id, matchPoints: 0, pointDifference: 0, pointsScored: 0, matchWins: 0
  }]));
  const meetings = [];
  matches.forEach(([t1, t2, s1, s2]) => {
    const winner = s1 > s2 ? t1 : t2;
    stats[winner].matchPoints += 2;
    stats[winner].matchWins += 1;
    stats[t1].pointDifference += s1 - s2;
    stats[t2].pointDifference += s2 - s1;
    stats[t1].pointsScored += s1;
    stats[t2].pointsScored += s2;
    meetings.push({ t1, t2, s1, s2, p1: s1 > s2 ? 2 : 0, p2: s2 > s1 ? 2 : 0 });
  });
  draws.forEach(([t1, t2]) => {
    stats[t1].matchPoints += 1;
    stats[t2].matchPoints += 1;
    meetings.push({ t1, t2, s1: 0, s2: 0, p1: 1, p2: 1 });
  });
  const headToHead = (left, right) => {
    const totals = { [left]: [0, 0, 0], [right]: [0, 0, 0] };
    let played = 0;
    meetings.forEach((match) => {
      if (!((match.t1 === left && match.t2 === right)
          || (match.t1 === right && match.t2 === left))) return;
      played += 1;
      totals[match.t1][0] += match.p1;
      totals[match.t2][0] += match.p2;
      totals[match.t1][1] += match.s1 - match.s2;
      totals[match.t2][1] += match.s2 - match.s1;
      totals[match.t1][2] += match.s1;
      totals[match.t2][2] += match.s2;
    });
    if (!played) return 0;
    for (let index = 0; index < 3; index += 1) {
      if (totals[left][index] !== totals[right][index]) {
        return totals[right][index] - totals[left][index];
      }
    }
    return 0;
  };
  let blocks = [ids.slice().sort()];
  for (const criterion of order) {
    const next = [];
    for (const block of blocks) {
      if (block.length < 2) {
        next.push(block);
      } else if (criterion === "headToHead") {
        if (block.length !== 2) next.push(block);
        else {
          const comparison = headToHead(block[0], block[1]);
          if (comparison === 0) next.push(block);
          else if (comparison < 0) next.push([block[0]], [block[1]]);
          else next.push([block[1]], [block[0]]);
        }
      } else {
        const sorted = block.slice().sort((left, right) =>
          (stats[right][criterion] - stats[left][criterion]) || left.localeCompare(right));
        let start = 0;
        while (start < sorted.length) {
          let end = start + 1;
          while (end < sorted.length
              && stats[sorted[end]][criterion] === stats[sorted[start]][criterion]) end += 1;
          next.push(sorted.slice(start, end));
          start = end;
        }
      }
    }
    blocks = next;
  }
  return {
    order: blocks.flat(),
    ties: blocks.filter((block) => block.length > 1)
      .map((block) => block.slice().sort().join(""))
  };
}

test("all 24 policy-v2 permutations validate and rank by block splitting", () => {
  const orders = permutations(CRITERIA).map((permutation) => ["matchPoints", ...permutation]);
  assert.equal(orders.length, 24);
  const outcomes = new Set();
  for (const order of orders) {
    assert.equal(model.isValidTieBreakerOrder(order), true, order.join(","));
    const category = categoryWith(order, RICH_IDS, RICH_MATCHES, RICH_DRAWS);
    assert.equal(model.validateScoringConfig(category.scoring), "", order.join(","));
    const expected = referenceRanking(order, RICH_IDS, RICH_MATCHES, RICH_DRAWS);
    const standings = model.calculateStandings(category, category.groups.g);
    assert.deepEqual(standings.map((entry) => entry.id), expected.order, order.join(","));
    const ties = model.getStandingsTieGroups(category, category.groups.g)
      .map((tie) => tie.entrantIds.slice().sort().join(""));
    assert.deepEqual(ties, expected.ties, order.join(","));
    outcomes.add(`${expected.order.join("")}|${expected.ties.join(",")}`);
  }
  // The fixture really exercises the permutation, not one fixed order.
  assert.ok(outcomes.size >= 5, `only ${outcomes.size} distinct outcomes`);
});

test("invalid policy-v2 orders are rejected; match points stays first", () => {
  const base = model.createCategory({ name: "S", type: "singles" }).scoring;
  const invalid = [
    ["pointDifference", "matchPoints", "headToHead", "pointsScored", "matchWins"],
    ["matchPoints", "pointDifference", "pointDifference", "pointsScored", "matchWins"],
    ["matchPoints", "pointDifference", "headToHead", "pointsScored"],
    ["matchPoints", "pointDifference", "headToHead", "pointsScored", "gameDifference"],
    ["matchPoints", "matchWins", "gameDifference", "pointDifference", "pointsScored"],
    "matchPoints"
  ];
  invalid.forEach((tieBreakers) => {
    assert.equal(model.isValidTieBreakerOrder(tieBreakers), false);
    assert.notEqual(model.validateScoringConfig({ ...base, tieBreakers }), "");
  });
  assert.notEqual(
    model.validateScoringConfig({ ...base, tieBreakerSource: "league" }), "");
  assert.equal(model.validateScoringConfig({ ...base, tieBreakerSource: "category" }), "");
  const legacy = { ...base };
  delete legacy.policyVersion;
  legacy.winPoints = 2; legacy.drawPoints = 0; legacy.lossPoints = 0;
  legacy.tieBreakers = model.legacyTieBreakers();
  assert.equal(model.validateScoringConfig(legacy), "");
  assert.notEqual(model.validateScoringConfig(
    { ...legacy, tieBreakers: DEFAULT }), "");
});

test("bug: A/C stay a manual tie block under the default order", () => {
  // A>B 21-19, B>C 21-19, C>A 25-23, one game. All on 2 match points and
  // rally difference 0, so head-to-head is skipped for the three-way block;
  // total rally points then separate B, leaving A and C tied on wins too.
  // C beating A must not be applied after the block shrinks to two.
  const category = categoryWith(DEFAULT, ["a", "b", "c"],
    [["a", "b", 21, 19], ["b", "c", 21, 19], ["c", "a", 25, 23]]);
  const standings = model.calculateStandings(category, category.groups.g);
  assert.deepEqual(standings.map((entry) => entry.id), ["a", "c", "b"]);
  assert.deepEqual(
    standings.map((entry) => [entry.matchPoints, entry.pointDifference,
      entry.totalPointsScored, entry.wins]),
    [[2, 0, 44, 1], [2, 0, 44, 1], [2, 0, 40, 1]]);
  const ties = model.getStandingsTieGroups(category, category.groups.g);
  assert.equal(ties.length, 1);
  assert.deepEqual(ties[0].entrantIds.slice().sort(), ["a", "c"]);
  assert.equal(ties[0].resolved, false);
  // Manual resolution settles it and survives recalculation.
  model.setManualTieResolution(category, category.groups.g, ["c", "a"]);
  assert.deepEqual(
    model.calculateStandings(category, category.groups.g).map((entry) => entry.id),
    ["c", "a", "b"]);
  assert.equal(model.getStandingsTieGroups(category, category.groups.g)[0].resolved, true);
});

test("head-to-head decides only a two-entrant block at its own step", () => {
  const matches = [["a", "b", 21, 19], ["b", "c", 21, 19], ["c", "a", 25, 23]];
  // Points scored first shrinks the block to A/C, then head-to-head (C beat
  // A) decides: no manual tie.
  const pointsFirst = categoryWith(
    ["matchPoints", "pointsScored", "headToHead", "pointDifference", "matchWins"],
    ["a", "b", "c"], matches);
  assert.deepEqual(
    model.calculateStandings(pointsFirst, pointsFirst.groups.g).map((entry) => entry.id),
    ["c", "a", "b"]);
  assert.deepEqual(model.getStandingsTieGroups(pointsFirst, pointsFirst.groups.g), []);
  // Head-to-head first sees a three-way block and is skipped for good.
  const headFirst = categoryWith(
    ["matchPoints", "headToHead", "pointsScored", "pointDifference", "matchWins"],
    ["a", "b", "c"], matches);
  assert.deepEqual(
    model.getStandingsTieGroups(headFirst, headFirst.groups.g)[0].entrantIds.slice().sort(),
    ["a", "b", "c"].filter((id) => id !== "b"));
  // Head-to-head last still decides the A/C block left by the other steps.
  const headLast = categoryWith(
    ["matchPoints", "pointDifference", "pointsScored", "matchWins", "headToHead"],
    ["a", "b", "c"], matches);
  assert.deepEqual(
    model.calculateStandings(headLast, headLast.groups.g).map((entry) => entry.id),
    ["c", "a", "b"]);
  assert.deepEqual(model.getStandingsTieGroups(headLast, headLast.groups.g), []);
});

test("tournament default is optional; new categories inherit it", () => {
  const plain = model.createTournament({ name: "Plain" });
  assert.equal("tieBreakers" in plain, false);
  assert.deepEqual(model.tournamentTieBreakers(plain), DEFAULT);
  const inherited = model.createCategory({
    name: "S", type: "singles",
    tournamentTieBreakers: model.tournamentTieBreakers(plain)
  });
  assert.deepEqual(inherited.scoring.tieBreakers, DEFAULT);
  assert.equal(inherited.scoring.tieBreakerSource, "tournament");

  const custom = ["matchPoints", "matchWins", "pointsScored", "headToHead", "pointDifference"];
  const tournament = model.createTournament({ name: "Custom", tieBreakers: custom });
  assert.deepEqual(tournament.tieBreakers, custom);
  const category = model.createCategory({
    name: "S", type: "singles",
    tournamentTieBreakers: model.tournamentTieBreakers(tournament)
  });
  assert.deepEqual(category.scoring.tieBreakers, custom);
  assert.equal(model.tieBreakerSource(category.scoring), "tournament");
  // Missing source means tournament default.
  assert.equal(model.tieBreakerSource({}), "tournament");
  assert.equal(model.tieBreakerSource({ tieBreakerSource: "category" }), "category");
});

test("saving a tournament default updates followers only, preserving missing source", () => {
  const tournament = model.createTournament({ name: "Cup" });
  const follower = model.createCategory({ name: "Follower", type: "singles" });
  const legacySave = model.createCategory({ name: "Legacy save", type: "singles" });
  delete legacySave.scoring.tieBreakerSource;
  const own = model.createCategory({ name: "Own", type: "singles" });
  own.scoring = {
    ...own.scoring,
    tieBreakers: ["matchPoints", "matchWins", "headToHead", "pointsScored", "pointDifference"],
    tieBreakerSource: "category"
  };
  const legacy = model.createCategory({ name: "Legacy", type: "singles" });
  legacy.scoring = {
    gamePointsToWin: 21, gamesPerMatch: 1, winningMargin: 2, maxPoints: 30,
    winPoints: 2, drawPoints: 0, lossPoints: 0,
    tieBreakers: model.legacyTieBreakers()
  };
  tournament.categories = {
    [follower.id]: follower, [legacySave.id]: legacySave,
    [own.id]: own, [legacy.id]: legacy
  };
  const next = ["matchPoints", "pointsScored", "matchWins", "pointDifference", "headToHead"];
  assert.deepEqual(
    model.tournamentTieBreakerFollowers(tournament, next).map((c) => c.name).sort(),
    ["Follower", "Legacy save"]);
  const affected = model.applyTournamentTieBreakers(tournament, next);
  assert.deepEqual(affected.map((c) => c.name).sort(), ["Follower", "Legacy save"]);
  assert.deepEqual(tournament.tieBreakers, next);
  assert.deepEqual(follower.scoring.tieBreakers, next);
  assert.deepEqual(legacySave.scoring.tieBreakers, next);
  assert.equal("tieBreakerSource" in legacySave.scoring, false);
  assert.deepEqual(own.scoring.tieBreakers,
    ["matchPoints", "matchWins", "headToHead", "pointsScored", "pointDifference"]);
  assert.deepEqual(legacy.scoring.tieBreakers, model.legacyTieBreakers());
  // Re-applying the same default affects nobody.
  assert.deepEqual(model.applyTournamentTieBreakers(tournament, next), []);
  storage.validateStore({ tournaments: { [tournament.id]: tournament } });
});

test("tie signature includes the order only when it is non-default", () => {
  const matches = [["a", "b", 21, 19], ["b", "c", 21, 19], ["c", "a", 25, 23]];
  const category = categoryWith(DEFAULT, ["a", "b", "c"], matches);
  model.setManualTieResolution(category, category.groups.g, ["c", "a"]);
  const signature = Object.values(category.tieResolutions.g)[0].signature;
  assert.equal(signature.includes("tieBreakers"), false);
  assert.equal(model.getStandingsTieGroups(category, category.groups.g)[0].resolved, true);

  // A different order that still leaves A/C tied invalidates the resolution.
  category.scoring = {
    ...category.scoring,
    tieBreakers: ["matchPoints", "headToHead", "pointDifference", "pointsScored", "matchWins"]
  };
  const tie = model.getStandingsTieGroups(category, category.groups.g)[0];
  assert.deepEqual(tie.entrantIds.slice().sort(), ["a", "c"]);
  assert.equal(tie.resolved, false);
  model.setManualTieResolution(category, category.groups.g, ["c", "a"]);
  const customSignature = Object.values(category.tieResolutions.g)[0].signature;
  assert.equal(customSignature.includes('"tieBreakers"'), true);
  assert.equal(model.getStandingsTieGroups(category, category.groups.g)[0].resolved, true);
  // Returning to the default order invalidates it again.
  category.scoring = { ...category.scoring, tieBreakers: DEFAULT.slice() };
  assert.equal(model.getStandingsTieGroups(category, category.groups.g)[0].resolved, false);
});

test("import/export round-trip preserves tournament default, source and missing source", () => {
  const custom = ["matchPoints", "matchWins", "pointsScored", "headToHead", "pointDifference"];
  const tournament = model.createTournament({ name: "Cup", tieBreakers: custom });
  const follower = model.createCategory({
    name: "Follower", type: "singles", tournamentTieBreakers: custom
  });
  const missingSource = model.createCategory({
    name: "Missing", type: "singles", tournamentTieBreakers: custom
  });
  delete missingSource.scoring.tieBreakerSource;
  const own = model.createCategory({ name: "Own", type: "singles" });
  own.scoring = { ...own.scoring, tieBreakerSource: "category" };
  const plainTournament = model.createTournament({ name: "Plain" });
  const plainCategory = model.createCategory({ name: "Plain cat", type: "singles" });
  delete plainCategory.scoring.tieBreakerSource;
  plainTournament.categories = { [plainCategory.id]: plainCategory };
  tournament.categories = {
    [follower.id]: follower, [missingSource.id]: missingSource, [own.id]: own
  };
  const store = { tournaments: { [tournament.id]: tournament, [plainTournament.id]: plainTournament } };
  const restored = storage.parseBackup(storage.exportBackup(store));
  const restoredTournament = restored.tournaments[tournament.id];
  assert.deepEqual(restoredTournament.tieBreakers, custom);
  assert.deepEqual(restoredTournament.categories[follower.id].scoring.tieBreakers, custom);
  assert.equal(restoredTournament.categories[follower.id].scoring.tieBreakerSource, "tournament");
  assert.equal("tieBreakerSource" in restoredTournament.categories[missingSource.id].scoring, false);
  assert.equal(restoredTournament.categories[own.id].scoring.tieBreakerSource, "category");
  assert.equal("tieBreakers" in restored.tournaments[plainTournament.id], false);
  assert.equal(
    "tieBreakerSource" in restored.tournaments[plainTournament.id]
      .categories[plainCategory.id].scoring, false);

  // Inconsistent or invalid saved orders are rejected on import.
  const inconsistent = JSON.parse(JSON.stringify(store));
  inconsistent.tournaments[tournament.id].categories[follower.id].scoring.tieBreakers = DEFAULT;
  assert.throws(() => storage.validateStore(inconsistent), /tournament tie-breaker default/);
  const invalidTournament = JSON.parse(JSON.stringify(store));
  invalidTournament.tournaments[tournament.id].tieBreakers =
    ["pointDifference", "matchPoints", "headToHead", "pointsScored", "matchWins"];
  assert.throws(() => storage.validateStore(invalidTournament), /tie-breaker/);
});

test("cloud round-trip mapping for tie_breakers is in the migration", () => {
  const migration = fs.readFileSync(path.join(
    __dirname, "..", "supabase", "migrations", "20261224000000_tie_breakers.sql"), "utf8");
  assert.match(migration, /add column if not exists tie_breakers jsonb/);
  assert.match(migration, /insert into public\.tournaments\([^)]*tie_breakers\)/s);
  assert.match(migration, /tournament->'tieBreakers'/);
  assert.match(migration, /'tieBreakers', tournament_row\.tie_breakers/);
  assert.match(migration, /valid_tie_breaker_order\(tournament->'tieBreakers'\)/);
  assert.match(migration, /create or replace function app_private\.group_standings/);
  assert.match(migration, /create or replace function app_private\.tie_resolution_signature/);
  assert.match(migration, /create or replace function app_private\.validate_fixed_match_store/);
});
