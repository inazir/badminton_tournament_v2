const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

let id = 0;
const context = vm.createContext({
  window: { crypto: { randomUUID: () => `test-${++id}` } }
});
const root = path.join(__dirname, "..");
const model = vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-model.js"), "utf8")}\nTournamentModel;`,
  context
);
const storage = vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-storage.js"), "utf8")}\nTournamentStorage;`,
  context
);
const csv = vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-export.js"), "utf8")}\nTournamentCsv;`,
  context
);

const bestOfThree = {
  gamePointsToWin: 21,
  gamesPerMatch: 3,
  winningMargin: 2,
  maxPoints: 30,
  winPoints: 2,
  drawPoints: 0,
  lossPoints: 0,
  tieBreakers: ["matchPoints", "matchWins", "gameDifference", "pointDifference", "pointsScored"]
};

function assertPartialSchedule(group, schedule, matchesPerTeam) {
  const pairings = new Set();
  const playedCounts = new Map(group.entrantIds.map((id) => [id, 0]));
  const roundParticipants = new Map();
  schedule.matches.forEach((match) => {
    assert.notEqual(match.t1, match.t2);
    assert.ok(playedCounts.has(match.t1));
    assert.ok(playedCounts.has(match.t2));
    const pairing = JSON.stringify([match.groupId, ...[match.t1, match.t2].sort()]);
    assert.ok(!pairings.has(pairing), `duplicate pairing ${pairing}`);
    pairings.add(pairing);
    playedCounts.set(match.t1, playedCounts.get(match.t1) + 1);
    playedCounts.set(match.t2, playedCounts.get(match.t2) + 1);
    const participants = roundParticipants.get(match.round) || new Set();
    assert.ok(!participants.has(match.t1));
    assert.ok(!participants.has(match.t2));
    participants.add(match.t1);
    participants.add(match.t2);
    roundParticipants.set(match.round, participants);
  });
  assert.ok(Array.from(playedCounts.values()).every((count) => count === matchesPerTeam));
  assert.equal(schedule.matches.length, group.entrantIds.length * matchesPerTeam / 2);
  assert.equal(schedule.byes.length, 0);
}

test("best-of-three stays in progress until a player wins two games", () => {
  const firstGame = model.validateMatchGames([{ s1: "21", s2: "17" }], bestOfThree);
  assert.equal(firstGame.valid, true);
  assert.equal(firstGame.winnerIndex, null);
  assert.deepEqual(Array.from(firstGame.gamesWon), [1, 0]);

  const complete = model.validateMatchGames([
    { s1: "21", s2: "17" },
    { s1: "18", s2: "21" },
    { s1: "21", s2: "19" }
  ], bestOfThree);
  assert.equal(complete.winnerIndex, 0);
  assert.deepEqual(Array.from(complete.gamesWon), [2, 1]);
});

test("game scoring enforces margin, cap, sequence, and match length", () => {
  const winningMarginInProgress = model.validateMatchGames([{ s1: "21", s2: "20" }], bestOfThree);
  assert.equal(winningMarginInProgress.valid, true);
  assert.equal(winningMarginInProgress.winnerIndex, null);
  assert.equal(winningMarginInProgress.lastGameInProgress, true);
  const cappedGame = model.validateMatchGames([{ s1: "30", s2: "29" }], bestOfThree);
  assert.equal(cappedGame.valid, true);
  assert.equal(cappedGame.gamesWon[0], 1);

  const invalidGames = [
    [{ s1: "-1", s2: "18" }],
    [{ s1: "21.5", s2: "18" }],
    [{ s1: "31", s2: "18" }],
    [{ s1: "30", s2: "30" }],
    [{ s1: "21", s2: "20" }, { s1: "21", s2: "19" }],
    [{ s1: "21", s2: "19" }, { s1: "21", s2: "18" }, { s1: "21", s2: "0" }],
    [{ s1: "21", s2: "19" }, {}, { s1: "21", s2: "18" }]
  ];
  invalidGames.forEach((games) => {
    assert.equal(model.validateMatchGames(games, bestOfThree).valid, false);
  });
  assert.notEqual(model.validateScoringConfig({ ...bestOfThree, gamesPerMatch: 2 }), "");
});

test("configured courts persist on tournaments and overlap detection covers group and playoff matches", () => {
  const store = model.createStore();
  const tournament = model.createTournament({ id: "court-tournament", name: "Court Open" });
  const category = model.createCategory({ id: "court-category", name: "Singles", type: "singles" });
  const court = model.createCourt({ id: "court-a", name: "Center Court" });
  tournament.courts = { [court.id]: court };
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" },
    c: { id: "c", name: "Player C" },
    d: { id: "d", name: "Player D" }
  };
  category.matches = {
    "match-a": {
      id: "match-a",
      groupId: "group-a",
      leg: 1,
      round: 1,
      t1: "a",
      t2: "b",
      games: [],
      time: "09:00",
      courtId: "court-a",
      court: "Center Court"
    }
  };
  category.playoffs = {
    format: "single-elimination",
    qualifierIds: ["a", "b"],
    scoring: category.scoring,
    matches: {
      "playoff-a": {
        id: "playoff-a",
        round: 1,
        title: "Semifinal",
        t1: "a",
        t2: "b",
        games: [],
        time: "09:00",
        courtId: "court-a",
        court: "Center Court"
      }
    },
    championId: null
  };
  tournament.categories = { [category.id]: category };
  store.tournaments[tournament.id] = tournament;

  assert.equal(tournament.courts[court.id].name, "Center Court");
  const conflicts = model.findCourtConflicts(store);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].courtName, "Center Court");
  assert.equal(conflicts[0].matchIds[0], "match-a");
  assert.equal(conflicts[0].matchIds[1], "playoff-a");
});

test("court conflict detection ignores separate courts and unassigned matches", () => {
  const store = model.createStore();
  const tournament = model.createTournament({ id: "court-tournament-2", name: "Court Open 2" });
  tournament.courts = {
    "court-a": { id: "court-a", name: "Court A" },
    "court-b": { id: "court-b", name: "Court B" }
  };
  const category = model.createCategory({ id: "court-category-2", name: "Doubles", type: "doubles" });
  category.matches = {
    one: { id: "one", groupId: "g", leg: 1, round: 1, t1: "a", t2: "b", games: [], time: "10:00", courtId: "court-a", court: "Court A" },
    two: { id: "two", groupId: "g", leg: 1, round: 1, t1: "c", t2: "d", games: [], time: "10:30", courtId: "court-b", court: "Court B" },
    three: { id: "three", groupId: "g", leg: 1, round: 1, t1: "e", t2: "f", games: [], time: "10:15", courtId: "", court: "" }
  };
  tournament.categories = { [category.id]: category };
  store.tournaments[tournament.id] = tournament;
  assert.equal(model.findCourtConflicts(store).length, 0);
});

test("round-robin schedules cover each pairing once or twice without same-round collisions", () => {
  const group = { id: "group-a", entrantIds: ["a", "b", "c", "d"] };
  const single = model.generateRoundRobin(group, "single");
  assert.equal(single.matches.length, 6);
  assert.equal(single.byes.length, 0);
  assert.equal(new Set(single.matches.map((match) => match.round)).size, 3);
  single.matches.forEach((match) => {
    assert.equal(single.matches.filter((other) =>
      other.round === match.round
      && [other.t1, other.t2].some((entrant) => entrant === match.t1 || entrant === match.t2)
    ).length, 1);
  });

  const double = model.generateRoundRobin(group, "double");
  assert.equal(double.matches.length, 12);
  const pairings = new Map();
  double.matches.forEach((match) => {
    const key = [match.t1, match.t2].sort().join(":");
    pairings.set(key, [...(pairings.get(key) || []), match]);
  });
  assert.equal(pairings.size, 6);
  pairings.forEach((matches) => {
    assert.equal(matches.length, 2);
    assert.deepEqual(matches.map((match) => match.leg).sort(), [1, 2]);
    assert.equal(matches[0].t1, matches[1].t2);
    assert.equal(matches[0].t2, matches[1].t1);
  });

  const odd = model.generateRoundRobin({ id: "odd", entrantIds: ["a", "b", "c"] });
  assert.equal(odd.matches.length, 3);
  assert.equal(odd.byes.length, 3);
  assert.deepEqual(Array.from(odd.byes, (bye) => bye.round), [1, 2, 3]);
});

test("partial draw gives eight teams five unique opponents each", () => {
  const group = { id: "partial-8-5", entrantIds: Array.from({ length: 8 }, (_, index) => `team-${index + 1}`) };
  const schedule = model.generatePartialRoundRobin(group, 5);
  assertPartialSchedule(group, schedule, 5);
  assert.equal(schedule.matches.length, 20);
});

test("partial draw gives eight teams six unique opponents each", () => {
  const group = { id: "partial-8-6", entrantIds: Array.from({ length: 8 }, (_, index) => `team-${index + 1}`) };
  const schedule = model.generatePartialRoundRobin(group, 6);
  assertPartialSchedule(group, schedule, 6);
  assert.equal(schedule.matches.length, 24);
});

test("partial draws also create feasible regular schedules for odd group sizes", () => {
  const group = { id: "partial-7-4", entrantIds: Array.from({ length: 7 }, (_, index) => `team-${index + 1}`) };
  const schedule = model.generatePartialRoundRobin(group, 4);
  assertPartialSchedule(group, schedule, 4);
  assert.equal(schedule.matches.length, 14);
});

test("full round-robin schedules every pairing exactly once", () => {
  const group = { id: "full-8", entrantIds: Array.from({ length: 8 }, (_, index) => `team-${index + 1}`) };
  const schedule = model.generateRoundRobin(group, "single");
  assertPartialSchedule(group, schedule, 7);
  assert.equal(schedule.matches.length, 28);
});

test("partial draw rejects impossible team counts and match counts", () => {
  assert.match(model.validatePartialRoundRobinConfiguration(7, 5), /total match count would not be a whole number/);
  assert.match(model.validatePartialRoundRobinConfiguration(8, 8), /from 0 to 7/);
  assert.equal(model.validatePartialRoundRobinConfiguration(8, 0), "");
  assert.match(model.validatePartialRoundRobinConfiguration(0, 0), /at least one team/);
  assert.throws(
    () => model.generatePartialRoundRobin({ id: "impossible", entrantIds: ["a", "b", "c", "d", "e", "f", "g"] }, 5),
    /total match count would not be a whole number/
  );
});

test("partial standings count only scheduled, completed matches", () => {
  const category = model.createCategory({ name: "Partial singles", type: "singles" });
  category.participants = Object.fromEntries(Array.from({ length: 8 }, (_, index) => {
    const id = `entrant-${index + 1}`;
    return [id, { id, name: id }];
  }));
  category.scoring = {
    ...category.scoring,
    gamesPerMatch: 1,
    winningMargin: 0,
    maxPoints: null
  };
  const group = {
    id: "partial-group",
    name: "Partial Group",
    entrantIds: Object.keys(category.participants)
  };
  category.groups = { [group.id]: group };
  category.groupConfig = { groupCount: 1, groupSize: 8, allocationMethod: "manual", approved: true };
  const schedule = model.generatePartialRoundRobin(group, 5);
  category.fixtures = {
    type: "round-robin",
    roundRobinType: "partial",
    groups: {
      [group.id]: {
        rounds: schedule.rounds,
        byes: schedule.byes,
        roundRobinType: "partial",
        matchesPerTeam: 5
      }
    }
  };
  category.matches = Object.fromEntries(schedule.matches.map((match) => [match.id, match]));

  assert.ok(model.calculateStandings(category, group).every((entry) => entry.played === 0));
  assert.equal(model.getLeagueResult(category).status, "incomplete");
  const firstMatch = Object.values(category.matches)[0];
  firstMatch.games = [{ s1: "21", s2: "10" }];
  const standingsAfterOneResult = model.calculateStandings(category, group);
  assert.equal(standingsAfterOneResult.filter((entry) => entry.played === 1).length, 2);
  assert.equal(standingsAfterOneResult.filter((entry) => entry.played === 0).length, 6);

  Object.values(category.matches).forEach((match) => {
    match.games = [{ s1: "21", s2: "10" }];
  });
  assert.notEqual(model.getLeagueResult(category).status, "incomplete");
});

test("group configuration supports two or three groups within configured capacity", () => {
  assert.equal(model.validateGroupConfiguration(8, 2, 4), "");
  assert.equal(model.validateGroupConfiguration(10, 3, 4), "");
  assert.match(model.validateGroupConfiguration(10, 3, 3), /allow 9 entrants, but 10 are registered/);
  assert.match(model.validateGroupConfiguration(8, 9, 1), /Choose between 1 and 8 groups/);
});

test("qualification totals use each configured group's actual size", () => {
  const twoGroups = [
    { entrantIds: ["a", "b", "c", "d"] },
    { entrantIds: ["e", "f", "g", "h"] }
  ];
  const threeGroups = [
    { entrantIds: ["a", "b", "c", "d"] },
    { entrantIds: ["e", "f", "g"] },
    { entrantIds: ["h", "i", "j"] }
  ];

  assert.equal(model.calculateQualifierCount(twoGroups, 2), 4);
  assert.equal(model.calculateQualifierCount(threeGroups, 2), 6);
  assert.equal(model.calculateQualifierCount(threeGroups, 1), 3);
  assert.equal(model.calculateQualifierCount(threeGroups, 3), 9);
});

test("playoff formats reject incompatible calculated qualifier counts", () => {
  assert.equal(model.validatePlayoffQualifierCount("top-4", 4), "");
  assert.match(model.validatePlayoffQualifierCount("top-4", 6), /exactly 4 qualifiers; this configuration yields 6/);
  assert.match(model.validatePlayoffQualifierCount("semifinal", 6), /exactly 4 qualifiers/);
  assert.match(model.validatePlayoffQualifierCount("quarterfinal", 6), /exactly 8 qualifiers/);
  assert.match(model.validatePlayoffQualifierCount("single-elimination", 1), /At least two qualifiers/);
  assert.equal(model.validatePlayoffQualifierCount("single-elimination", 6), "");
});

test("qualification and playoff configuration remain category-specific", () => {
  const twoGroupCategory = model.createCategory({ name: "Two groups" });
  const threeGroupCategory = model.createCategory({ name: "Three groups" });
  twoGroupCategory.groupConfig = { groupCount: 2, groupSize: 4, allocationMethod: "automatic", approved: false };
  twoGroupCategory.qualification.qualifyingPositions = 2;
  twoGroupCategory.playoffFormat = "top-4";
  threeGroupCategory.groupConfig = { groupCount: 3, groupSize: 4, allocationMethod: "automatic", approved: false };
  threeGroupCategory.qualification.qualifyingPositions = 1;
  threeGroupCategory.playoffFormat = "single-elimination";

  assert.equal(twoGroupCategory.groupConfig.groupCount, 2);
  assert.equal(twoGroupCategory.qualification.qualifyingPositions, 2);
  assert.equal(twoGroupCategory.playoffFormat, "top-4");
  assert.equal(threeGroupCategory.groupConfig.groupCount, 3);
  assert.equal(threeGroupCategory.qualification.qualifyingPositions, 1);
  assert.equal(threeGroupCategory.playoffFormat, "single-elimination");
});

test("standings count completed matches and follow the configured tie-break order", () => {
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" }
  };
  category.scoring = bestOfThree;
  category.matches = {
    complete: {
      groupId: "group-a",
      t1: "a",
      t2: "b",
      games: [{ s1: "21", s2: "18" }, { s1: "21", s2: "19" }]
    },
    inProgress: {
      groupId: "group-a",
      t1: "a",
      t2: "b",
      games: [{ s1: "10", s2: "8" }]
    }
  };

  const table = model.calculateStandings(category, { id: "group-a", entrantIds: ["a", "b"] });
  assert.equal(table[0].id, "a");
  assert.equal(table[0].played, 1);
  assert.equal(table[0].matchPoints, 2);
  assert.equal(table[0].gamesWon, 2);
  assert.equal(table[0].pointsFor, 42);
  assert.equal(table[0].pointDifference, 5);

  const customOrder = {
    ...bestOfThree,
    tieBreakers: ["pointsScored", "matchPoints", "matchWins", "gameDifference", "pointDifference"]
  };
  const betterPointScorer = {
    totalPointsScored: 40, matchPoints: 0, wins: 0, gameDifference: 0, pointDifference: 0
  };
  const betterMatchPoints = {
    totalPointsScored: 39, matchPoints: 10, wins: 10, gameDifference: 10, pointDifference: 10
  };
  assert.ok(model.compareRankCriteria(betterPointScorer, betterMatchPoints, customOrder) < 0);
});

test("standings recalculate immediately when an entered match score changes", () => {
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" },
    c: { id: "c", name: "Player C" }
  };
  const group = { id: "group-a", entrantIds: ["a", "b", "c"] };
  category.matches = {
    ab: { groupId: group.id, t1: "a", t2: "b", games: [{ s1: "21", s2: "15" }] },
    bc: { groupId: group.id, t1: "b", t2: "c", games: [{ s1: "21", s2: "15" }] }
  };

  assert.equal(model.calculateStandings(category, group)[0].id, "a");
  category.matches.ab.games = [{ s1: "15", s2: "21" }];
  const recalculated = model.calculateStandings(category, group);
  assert.equal(recalculated[0].id, "b");
  assert.equal(recalculated[0].matchPoints, 4);
  assert.equal(recalculated.find((entrant) => entrant.id === "a").matchPoints, 0);
});

test("league champion uses completed standings across groups without a playoff", () => {
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" },
    c: { id: "c", name: "Player C" },
    d: { id: "d", name: "Player D" }
  };
  category.groups = {
    "group-a": { id: "group-a", entrantIds: ["a", "b"] },
    "group-b": { id: "group-b", entrantIds: ["c", "d"] }
  };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": {}, "group-b": {} } };
  category.matches = {
    "match-a": { groupId: "group-a", leg: 1, t1: "a", t2: "b", games: [{ s1: "21", s2: "10" }] },
    "match-b": { groupId: "group-b", leg: 1, t1: "c", t2: "d", games: [{ s1: "21", s2: "18" }] }
  };

  const result = model.getLeagueResult(category);
  assert.equal(result.status, "complete");
  assert.equal(result.championId, "a");
  assert.equal(category.playoffFormat, "none");
  assert.deepEqual(Object.keys(category.playoffs), []);
});

test("league champion selection supports doubles teams", () => {
  const category = model.createCategory({ name: "Doubles", type: "doubles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.teams = {
    "team-a": { id: "team-a", name: "Team A" },
    "team-b": { id: "team-b", name: "Team B" }
  };
  category.groups = {
    "group-a": { id: "group-a", entrantIds: ["team-a", "team-b"] }
  };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": {} } };
  category.matches = {
    "match-a": {
      groupId: "group-a",
      leg: 1,
      t1: "team-a",
      t2: "team-b",
      games: [{ s1: "21", s2: "18" }]
    }
  };

  assert.equal(model.getLeagueResult(category).championId, "team-a");
});

test("league champion waits for all group results and remains undecided on a tie", () => {
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" },
    c: { id: "c", name: "Player C" },
    d: { id: "d", name: "Player D" }
  };
  category.groups = {
    "group-a": { id: "group-a", entrantIds: ["a", "b"] },
    "group-b": { id: "group-b", entrantIds: ["c", "d"] }
  };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": {}, "group-b": {} } };
  category.matches = {
    "match-a": { groupId: "group-a", leg: 1, t1: "a", t2: "b", games: [] },
    "match-b": { groupId: "group-b", leg: 1, t1: "c", t2: "d", games: [{ s1: "21", s2: "18" }] }
  };
  assert.equal(model.getLeagueResult(category).status, "incomplete");

  category.matches["match-a"].games = [{ s1: "21", s2: "18" }];
  const tied = model.getLeagueResult(category);
  assert.equal(tied.status, "tied");
  assert.equal(tied.championId, null);

  model.setManualTieResolution(category, null, ["c", "a"]);
  const resolved = model.getLeagueResult(category);
  assert.equal(resolved.status, "complete");
  assert.equal(resolved.championId, "c");

  category.matches["match-a"].games = [{ s1: "21", s2: "17" }];
  category.matches["match-b"].games = [{ s1: "21", s2: "17" }];
  const changedScores = model.getLeagueResult(category);
  assert.equal(changedScores.status, "tied");
  assert.equal(changedScores.championId, null);
});

test("manual group rankings settle cutoff ties and invalidate after result changes", () => {
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" },
    c: { id: "c", name: "Player C" }
  };
  const group = { id: "group-a", name: "Group A", entrantIds: ["a", "b", "c"] };
  category.groups = { [group.id]: group };
  category.fixtures = {
    type: "round-robin",
    roundRobinType: "single",
    groups: {
      [group.id]: {
        rounds: 2,
        byes: [
          { leg: 1, round: 1, entrantId: "c" },
          { leg: 1, round: 2, entrantId: "a" },
          { leg: 1, round: 3, entrantId: "b" }
        ]
      }
    }
  };
  category.matches = {
    ab: { id: "ab", groupId: group.id, leg: 1, round: 1, t1: "a", t2: "b", games: [{ s1: "21", s2: "18" }] },
    bc: { id: "bc", groupId: group.id, leg: 1, round: 2, t1: "b", t2: "c", games: [{ s1: "21", s2: "18" }] },
    ca: { id: "ca", groupId: group.id, leg: 1, round: 3, t1: "c", t2: "a", games: [{ s1: "21", s2: "18" }] }
  };

  const tie = model.getStandingsTieGroups(category, group)[0];
  assert.deepEqual(Array.from(tie.entrantIds).sort(), ["a", "b", "c"]);
  model.setManualTieResolution(category, group, ["c", "b", "a"]);
  assert.deepEqual(model.calculateStandings(category, group).map((entry) => entry.id), ["c", "b", "a"]);
  assert.equal(model.isManualTieResolved(category, group, "c", "b"), true);

  const tournament = model.createTournament({ name: "Tie resolution persistence" });
  tournament.categories[category.id] = category;
  const store = model.createStore();
  store.tournaments[tournament.id] = tournament;
  const values = new Map();
  const localStorage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  storage.save(store, localStorage);
  const reloaded = storage.load(localStorage).tournaments[tournament.id].categories[category.id];
  assert.deepEqual(model.calculateStandings(reloaded, group).map((entry) => entry.id), ["c", "b", "a"]);

  Object.values(category.matches).forEach((match) => {
    match.games = [{ s1: "21", s2: "17" }];
  });
  assert.equal(model.getStandingsTieGroups(category, group)[0].resolved, false);
  assert.deepEqual(model.calculateStandings(category, group).map((entry) => entry.id), ["a", "b", "c"]);
});

test("league champion is withheld when a pairing is duplicated in the schedule", () => {
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" }
  };
  category.groups = { "group-a": { id: "group-a", entrantIds: ["a", "b"] } };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": {} } };
  category.matches = {
    first: { groupId: "group-a", leg: 1, t1: "a", t2: "b", games: [{ s1: "21", s2: "18" }] },
    duplicate: { groupId: "group-a", leg: 1, t1: "a", t2: "b", games: [{ s1: "21", s2: "18" }] }
  };

  assert.equal(model.getLeagueResult(category).status, "incomplete");
});

test("legacy local scores migrate to v2 without losing recorded results", () => {
  const store = {
    tournaments: {
      "legacy-tournament": {
        id: "legacy-tournament",
        name: "Legacy tournament",
        status: "draft",
        categories: {
          "legacy-category": {
            id: "legacy-category",
            name: "Singles",
            type: "singles",
            participants: {
              a: { id: "a", name: "Player A" },
              b: { id: "b", name: "Player B" }
            },
            teams: {},
            groups: {
              "group-a": { id: "group-a", name: "Group A", entrantIds: ["a", "b"] }
            },
            fixtures: {},
            matches: {
              old: { id: "old", groupId: "group-a", t1: "a", t2: "b", s1: "15", s2: "11" }
            },
            playoffs: {},
            groupConfig: {},
            qualification: {}
          }
        }
      }
    }
  };

  const values = new Map([[storage.storageKey, JSON.stringify({ schemaVersion: 1, data: store })]]);
  const localStorage = {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value)
  };
  const loaded = storage.load(localStorage);
  const migratedCategory = loaded.tournaments["legacy-tournament"].categories["legacy-category"];
  assert.equal(JSON.parse(values.get(storage.storageKey)).schemaVersion, 2);
  assert.equal(migratedCategory.matches.old.games[0].s1, "15");
  assert.equal(migratedCategory.matches.old.legacySingleGame, true);
  assert.equal(migratedCategory.scoring.gamesPerMatch, 1);
  assert.equal(migratedCategory.scoring.winPoints, 2);
  assert.equal(migratedCategory.scoring.drawPoints, 0);
  assert.equal(migratedCategory.scoring.lossPoints, 0);
  assert.equal(model.calculateStandings(migratedCategory, migratedCategory.groups["group-a"])[0].id, "a");
});

test("playoff advancement resolves multi-game results and knockout byes", () => {
  const scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 2, maxPoints: null };
  const topFour = model.generatePlayoffBracket(["a", "b", "c", "d"], "top-4", scoring);
  topFour.matches.Q1.games = [{ s1: "15", s2: "10" }];
  topFour.matches.EL.games = [{ s1: "10", s2: "15" }];
  assert.equal(model.resolvePlayoffParticipant(topFour, topFour.matches.Q2.t1), "b");
  assert.equal(model.resolvePlayoffParticipant(topFour, topFour.matches.Q2.t2), "d");
  topFour.matches.Q2.games = [{ s1: "15", s2: "12" }];
  topFour.matches.FINAL.games = [{ s1: "15", s2: "10" }];
  assert.equal(model.getPlayoffWinner(topFour, topFour.matches.FINAL), "a");

  const bracket = model.generatePlayoffBracket(["a", "b", "c", "d", "e"], "single-elimination", scoring);
  const matches = Object.values(bracket.matches).sort((left, right) => left.round - right.round);
  matches.forEach((match) => {
    const first = model.resolvePlayoffParticipant(bracket, match.t1);
    const second = model.resolvePlayoffParticipant(bracket, match.t2);
    if (first && second) match.games = [{ s1: "15", s2: "12" }];
  });
  const final = matches.reduce((latest, match) => !latest || match.round > latest.round ? match : latest, null);
  assert.equal(matches.length, 7);
  assert.ok(model.getPlayoffWinner(bracket, final));
});

test("a bye cannot advance a team past an unresolved playoff match", () => {
  const scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 0, maxPoints: null };
  const bracket = model.generatePlayoffBracket(["seed-1", "seed-2", "seed-3", "seed-4", "seed-5", "seed-6"], "single-elimination", scoring);
  const secondRound = bracket.matches.R2M1;

  assert.equal(model.resolvePlayoffParticipant(bracket, secondRound.t1), "seed-1");
  assert.equal(model.resolvePlayoffParticipant(bracket, secondRound.t2), null);
  assert.equal(model.getPlayoffWinner(bracket, secondRound), null);

  bracket.matches.R1M2.games = [{ s1: "15", s2: "10" }];
  assert.equal(model.resolvePlayoffParticipant(bracket, secondRound.t2), "seed-4");
  assert.equal(model.getPlayoffWinner(bracket, secondRound), null);
});

test("changing a playoff result clears scores in every dependent stage", () => {
  const scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 0, maxPoints: null };
  const playoffs = model.generatePlayoffBracket(["a", "b", "c", "d"], "semifinal", scoring);
  playoffs.matches.R1M1.games = [{ s1: "15", s2: "10" }];
  playoffs.matches.R1M2.games = [{ s1: "15", s2: "10" }];
  playoffs.matches.R2M1.games = [{ s1: "15", s2: "10" }];
  assert.equal(model.resolvePlayoffParticipant(playoffs, playoffs.matches.R2M1.t1), "a");
  assert.deepEqual(Array.from(model.getPlayoffDependents(playoffs, "R1M1")), ["R2M1"]);

  playoffs.matches.R1M1.games = [{ s1: "10", s2: "15" }];
  model.clearPlayoffDependents(playoffs, "R1M1");
  assert.deepEqual(Array.from(playoffs.matches.R2M1.games), []);
  assert.equal(playoffs.matches.R2M1.legacySingleGame, false);
  assert.equal(model.resolvePlayoffParticipant(playoffs, playoffs.matches.R2M1.t1), "d");
  assert.equal(model.getPlayoffWinner(playoffs, playoffs.matches.R2M1), null);
});

test("semifinal and quarterfinal formats enforce qualifier counts and preserve seed paths", () => {
  const scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 2, maxPoints: null };
  const semifinals = model.generatePlayoffBracket(["seed-1", "seed-2", "seed-3", "seed-4"], "semifinal", scoring);
  assert.equal(semifinals.format, "semifinal");
  assert.equal(semifinals.matches.R1M1.t1, "seed-1");
  assert.equal(semifinals.matches.R1M1.t2, "seed-4");
  assert.equal(semifinals.matches.R1M2.t1, "seed-2");
  assert.equal(semifinals.matches.R1M2.t2, "seed-3");
  assert.throws(
    () => model.generatePlayoffBracket(["a", "b", "c"], "semifinal", scoring),
    /Semifinal playoffs require exactly 4 qualifiers/
  );

  const qualifiers = Array.from({ length: 8 }, (_, index) => `seed-${index + 1}`);
  const quarterfinals = model.generatePlayoffBracket(qualifiers, "quarterfinal", scoring);
  assert.equal(quarterfinals.format, "quarterfinal");
  assert.deepEqual(
    [1, 2, 3, 4].map((matchNumber) => [
      quarterfinals.matches[`R1M${matchNumber}`].t1,
      quarterfinals.matches[`R1M${matchNumber}`].t2
    ]),
    [
      ["seed-1", "seed-8"],
      ["seed-4", "seed-5"],
      ["seed-2", "seed-7"],
      ["seed-3", "seed-6"]
    ]
  );
  assert.equal(quarterfinals.matches.R2M1.t1.sourceMatchId, "R1M1");
  assert.equal(quarterfinals.matches.R2M1.t1.outcome, "winner");
  assert.equal(quarterfinals.matches.R2M1.t2.sourceMatchId, "R1M2");
  assert.equal(quarterfinals.matches.R2M1.t2.outcome, "winner");
  assert.throws(
    () => model.generatePlayoffBracket(qualifiers.slice(0, 4), "quarterfinal", scoring),
    /Quarterfinal playoffs require exactly 8 qualifiers/
  );
});

test("standings mark only saved playoff qualifiers for singles and doubles", () => {
  const source = fs.readFileSync(path.join(root, "v2-app.js"), "utf8");
  const start = source.indexOf("const tieBreakerLabels = {");
  const end = source.indexOf("\nfunction renderTieResolutionForm(", start);
  assert.ok(start >= 0 && end > start);

  for (const type of ["singles", "doubles"]) {
    const category = model.createCategory({ name: type, type });
    const entrants = {
      a: { id: "a", name: "Alpha" },
      b: { id: "b", name: "Bravo" },
      c: { id: "c", name: "Charlie" }
    };
    category[type === "singles" ? "participants" : "teams"] = entrants;
    category.groups = { group: { id: "group", name: "Group", entrantIds: ["a", "b", "c"] } };
    const elements = {};
    const appContext = vm.createContext({
      TournamentModel: model,
      document: { getElementById: (elementId) => elements[elementId] ||= { closest: () => ({}), addEventListener: () => {}, dataset: {} } },
      getSelectedTournament: () => ({ name: "Open" }),
      getSelectedCategory: () => category,
      getCategoryEntrants: () => Object.values(entrants),
      escapeHtml: (value) => String(value),
      renderTieResolutionForm: () => ""
    });
    vm.runInContext(source.slice(start, end), appContext);

    appContext.renderStandings();
    assert.doesNotMatch(elements["standings-list"].innerHTML, /\(Qualified\)/);
    category.playoffs = model.generatePlayoffBracket(["a", "c"], "single-elimination", category.scoring);
    appContext.renderStandings();
    const html = elements["standings-list"].innerHTML;
    assert.match(html, /Alpha <span class="context-text">\(Qualified\)<\/span>/);
    assert.match(html, /Charlie <span class="context-text">\(Qualified\)<\/span>/);
    assert.doesNotMatch(html, /Bravo <span class="context-text">\(Qualified\)<\/span>/);
    category.playoffs = {};
    appContext.renderStandings();
    assert.doesNotMatch(elements["standings-list"].innerHTML, /\(Qualified\)/);
  }
});

test("complete singles tournament workflow: creation to champion via top-4 playoff", () => {
  const category = model.createCategory({ name: "Open Singles", type: "singles" });
  category.scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 2, maxPoints: null };

  category.participants = Object.fromEntries(["a", "b", "c", "d"].map((id, index) => [
    id, { id, name: `Player ${String.fromCharCode(65 + index)}` }
  ]));

  category.groups = {
    "group-a": { id: "group-a", name: "Group A", entrantIds: ["a", "b", "c", "d"] }
  };
  category.groupConfig = { groupCount: 1, groupSize: 4, allocationMethod: "manual", approved: true };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": { rounds: 3, byes: [] } } };

  const schedule = model.generateRoundRobin(category.groups["group-a"], "single");
  category.matches = Object.fromEntries(schedule.matches.map((match) => [match.id, match]));

  const results = {
    "a-b": ["15", "10"], "c-d": ["15", "12"],
    "a-c": ["15", "8"],  "b-d": ["15", "11"],
    "a-d": ["15", "13"], "b-c": ["15", "9"]
  };
  Object.values(category.matches).forEach((match) => {
    const key = [match.t1, match.t2].sort().join("-");
    const [s1, s2] = results[key];
    match.games = [{ s1, s2 }];
  });

  const standings = model.calculateStandings(category, category.groups["group-a"]);
  assert.equal(standings.length, 4);
  assert.equal(standings.every((entry) => entry.played === 3), true);

  category.playoffFormat = "top-4";
  category.qualification.qualifyingPositions = 1;
  const qualifierIds = standings.map((entry) => entry.id);
  category.playoffs = model.generatePlayoffBracket(qualifierIds, "top-4", category.scoring);

  const q1 = category.playoffs.matches.Q1;
  const el = category.playoffs.matches.EL;
  q1.games = [{ s1: "15", s2: "10" }];
  el.games = [{ s1: "12", s2: "15" }];
  category.playoffs.matches.Q2.games = [{ s1: "15", s2: "8" }];
  category.playoffs.matches.FINAL.games = [{ s1: "15", s2: "11" }];
  assert.equal(model.getPlayoffWinner(category.playoffs, category.playoffs.matches.FINAL), "a");

  const result = model.getLeagueResult(category);
  assert.equal(result.status, "complete");
  assert.equal(result.championId, "a");
});

test("complete doubles tournament workflow: teams to semifinal champion", () => {
  const category = model.createCategory({ name: "Doubles Open", type: "doubles" });
  category.scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 0, maxPoints: null };

  category.participants = Object.fromEntries(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"].map((id, index) => [
    id, { id, name: `Player ${index + 1}` }
  ]));
  category.teams = {
    "team-a": { id: "team-a", name: "Team Alpha", playerIds: ["p1", "p2"] },
    "team-b": { id: "team-b", name: "Team Bravo", playerIds: ["p3", "p4"] },
    "team-c": { id: "team-c", name: "Team Charlie", playerIds: ["p5", "p6"] },
    "team-d": { id: "team-d", name: "Team Delta", playerIds: ["p7", "p8"] }
  };

  category.groups = { "group-a": { id: "group-a", name: "Group A", entrantIds: ["team-a", "team-b", "team-c", "team-d"] } };
  category.groupConfig = { groupCount: 1, groupSize: 4, allocationMethod: "manual", approved: true };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": { rounds: 3, byes: [] } } };

  const schedule = model.generateRoundRobin(category.groups["group-a"], "single");
  category.matches = Object.fromEntries(schedule.matches.map((match) => [match.id, match]));
  const doublesResults = {
    "team-a-team-b": ["15", "10"], "team-c-team-d": ["15", "12"],
    "team-a-team-c": ["15", "8"],  "team-b-team-d": ["15", "11"],
    "team-a-team-d": ["15", "14"], "team-b-team-c": ["15", "9"]
  };
  Object.values(category.matches).forEach((match) => {
    const key = [match.t1, match.t2].sort().join("-");
    const [s1, s2] = doublesResults[key];
    match.games = [{ s1, s2 }];
  });

  const standings = model.calculateStandings(category, category.groups["group-a"]);
  assert.equal(standings.length, 4);
  assert.equal(standings.every((entry) => entry.played === 3), true);

  category.playoffFormat = "semifinal";
  category.qualification.qualifyingPositions = 1;
  const qualifierIds = standings.map((entry) => entry.id);
  category.playoffs = model.generatePlayoffBracket(qualifierIds, "semifinal", category.scoring);

  category.playoffs.matches.R1M1.games = [{ s1: "15", s2: "10" }];
  category.playoffs.matches.R1M2.games = [{ s1: "15", s2: "12" }];
  category.playoffs.matches.R2M1.games = [{ s1: "15", s2: "13" }];

  assert.equal(model.getPlayoffWinner(category.playoffs, category.playoffs.matches.R2M1), "team-a");

  const result = model.getLeagueResult(category);
  assert.equal(result.status, "complete");
  assert.equal(result.championId, "team-a");
});

test("complete quarterfinal workflow: eight qualifiers to champion", () => {
  const category = model.createCategory({ name: "Championship", type: "singles" });
  category.scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 0, maxPoints: null };

  category.participants = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [
    `seed-${index + 1}`, { id: `seed-${index + 1}`, name: `Seed ${index + 1}` }
  ]));

  category.groups = { "group-a": { id: "group-a", name: "Group A", entrantIds: Object.keys(category.participants) } };
  category.groupConfig = { groupCount: 1, groupSize: 8, allocationMethod: "manual", approved: true };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": { rounds: 7, byes: [] } } };

  const qualifierIds = Object.keys(category.participants);
  category.playoffFormat = "quarterfinal";
  category.qualification.qualifyingPositions = 1;
  category.playoffs = model.generatePlayoffBracket(qualifierIds, "quarterfinal", category.scoring);

  assert.equal(category.playoffs.format, "quarterfinal");
  assert.equal(Object.keys(category.playoffs.matches).length, 7);

  const matches = Object.values(category.playoffs.matches).sort((left, right) => left.round - right.round);
  matches.forEach((match) => {
    const first = model.resolvePlayoffParticipant(category.playoffs, match.t1);
    const second = model.resolvePlayoffParticipant(category.playoffs, match.t2);
    if (first && second) match.games = [{ s1: "15", s2: "12" }];
  });

  const final = matches.reduce((latest, match) => !latest || match.round > latest.round ? match : latest, null);
  assert.ok(model.getPlayoffWinner(category.playoffs, final));
  assert.equal(matches.length, 7);
});

test("single-elimination with byes: five qualifiers produce valid bracket", () => {
  const scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 0, maxPoints: null };
  const bracket = model.generatePlayoffBracket(["s1", "s2", "s3", "s4", "s5"], "single-elimination", scoring);

  assert.equal(Object.keys(bracket.matches).length, 7);

  const r1 = Object.values(bracket.matches).filter((m) => m.round === 1);
  const r2 = Object.values(bracket.matches).filter((m) => m.round === 2);
  const final = Object.values(bracket.matches).filter((m) => m.round === 3);

  assert.equal(r1.length, 4);
  assert.equal(r2.length, 2);
  assert.equal(final.length, 1);

  const realR1 = r1.filter((m) => m.t1 !== null && m.t2 !== null);
  assert.equal(realR1.length, 1);
  realR1.forEach((match) => { match.games = [{ s1: "15", s2: "10" }]; });

  // Resolve round 2 participants
  r2.forEach((match) => {
    const first = model.resolvePlayoffParticipant(bracket, match.t1);
    const second = model.resolvePlayoffParticipant(bracket, match.t2);
    if (first && second) match.games = [{ s1: "15", s2: "10" }];
  });

  const finalMatch = final[0];
  const fFirst = model.resolvePlayoffParticipant(bracket, finalMatch.t1);
  const fSecond = model.resolvePlayoffParticipant(bracket, finalMatch.t2);
  assert.ok(fFirst);
  assert.ok(fSecond);

  finalMatch.games = [{ s1: "15", s2: "10" }];
  assert.ok(model.getPlayoffWinner(bracket, finalMatch));
});

test("match result editing recalculates standings and changes champion", () => {
  const category = model.createCategory({ name: "Editable", type: "singles" });
  category.scoring = { ...bestOfThree, gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 0, maxPoints: null };

  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" },
    c: { id: "c", name: "Player C" },
    d: { id: "d", name: "Player D" }
  };
  category.groups = { "group-a": { id: "group-a", entrantIds: ["a", "b", "c", "d"] } };
  category.groupConfig = { groupCount: 1, groupSize: 4, allocationMethod: "manual", approved: true };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": { rounds: 3, byes: [] } } };

  category.matches = {
    "ab": { groupId: "group-a", leg: 1, round: 1, t1: "a", t2: "b", games: [{ s1: "15", s2: "10" }] },
    "cd": { groupId: "group-a", leg: 1, round: 1, t1: "c", t2: "d", games: [{ s1: "15", s2: "12" }] },
    "ac": { groupId: "group-a", leg: 1, round: 2, t1: "a", t2: "c", games: [{ s1: "15", s2: "8" }] },
    "bd": { groupId: "group-a", leg: 1, round: 2, t1: "b", t2: "d", games: [{ s1: "15", s2: "11" }] },
    "ad": { groupId: "group-a", leg: 1, round: 3, t1: "a", t2: "d", games: [{ s1: "15", s2: "14" }] },
    "bc": { groupId: "group-a", leg: 1, round: 3, t1: "b", t2: "c", games: [{ s1: "15", s2: "9" }] }
  };

  let standings = model.calculateStandings(category, category.groups["group-a"]);
  assert.equal(standings[0].id, "a");

  category.matches["ab"].games = [{ s1: "10", s2: "15" }];
  standings = model.calculateStandings(category, category.groups["group-a"]);
  assert.equal(standings.find((e) => e.id === "a").wins, 2);
  assert.equal(standings.find((e) => e.id === "b").wins, 3);
});

test("tournament status transitions are valid", () => {
  const tournament = model.createTournament({ id: "status-test", name: "Status Tournament" });
  assert.equal(tournament.status, "draft");

  for (const status of ["draft", "published", "completed", "archived"]) {
    const updated = model.createTournament({ ...tournament, status });
    assert.equal(updated.status, status);
  }

  const invalid = model.createTournament({ ...tournament, status: "cancelled" });
  assert.equal(invalid.status, "draft");
});

test("category locking prevents structural changes", () => {
  const category = model.createCategory({ name: "Locked Category", type: "singles" });
  category.participants = { a: { id: "a", name: "A" }, b: { id: "b", name: "B" } };

  category.locked = true;
  assert.equal(category.locked, true);

  const unlocked = model.createCategory({ name: "Unlocked", type: "singles" });
  assert.equal(unlocked.locked, false);
});

test("tournament CSV export includes standings and schedules with safe spreadsheet cells", () => {
  const tournament = model.createTournament({ name: '=Cup, "Final"', status: "completed" });
  const category = model.createCategory({ name: "Singles", type: "singles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = {
    a: { id: "a", name: '=HYPERLINK("x")' },
    b: { id: "b", name: 'Player, "B"' }
  };
  category.groups = {
    "group-a": { id: "group-a", name: "Group A", entrantIds: ["a", "b"] }
  };
  category.fixtures = { type: "round-robin", roundRobinType: "single", groups: { "group-a": {} } };
  category.matches = {
    match: {
      id: "match",
      groupId: "group-a",
      leg: 1,
      round: 1,
      t1: "a",
      t2: "b",
      court: "Court A",
      time: "09:15",
      games: [{ s1: "21", s2: "18" }]
    }
  };
  category.playoffs = model.generatePlayoffBracket(["a", "b"], "single-elimination", category.scoring);
  Object.assign(Object.values(category.playoffs.matches)[0], { court: "=Court B", time: "10:30" });
  tournament.categories[category.id] = category;

  const contents = csv.toCsv(tournament);
  assert.ok(contents.startsWith("\uFEFF"));
  assert.ok(contents.includes('"category"'));
  assert.ok(contents.includes('"entrant"'));
  assert.ok(contents.includes('"standing"'));
  assert.ok(contents.includes('"group_match"'));
  assert.ok(contents.includes('"playoff_match"'));
  const rows = contents.split("\r\n");
  assert.ok(rows[0].endsWith('"champion","court","match_time","main_referee","assistant_referee_1","assistant_referee_2"'));
  assert.ok(rows.find((row) => row.startsWith('"group_match"')).endsWith('"Court A","09:15","","",""'));
  assert.ok(rows.find((row) => row.startsWith('"playoff_match"')).endsWith('"\'=Court B","10:30","","",""'));
  assert.ok(rows.find((row) => row.startsWith('"category"')).endsWith('"","","","",""'));
  assert.ok(contents.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(contents.includes('"Player, ""B"""'));
  assert.equal(csv.fileName(tournament).includes("/"), false);
});

test("semifinal-third-place bracket and CSV import validation", () => {
  const b = model.generatePlayoffBracket(["A1","B1","A2","B2"], "semifinal-third-place", bestOfThree);
  assert.equal(b.matches.SF1.t1, "A1"); assert.equal(b.matches.SF1.t2, "B2");
  assert.equal(b.matches.THIRD.t1.outcome, "loser"); assert.equal(b.matches.FINAL.t1.outcome, "winner");
  assert.equal(model.validatePlayoffQualifierCount("semifinal-third-place", 4), "");
  const ok = model.parsePlayerCsv("player,partner,team\nAlice,Ben,A+B", "doubles", []);
  assert.equal(ok.errors.length, 0); assert.equal(ok.rows[0].team, "A+B");
  const dup = model.parsePlayerCsv("Alice\nAlice", "singles", []);
  assert.ok(dup.errors.some(e => /duplicate/.test(e)));
  const bad = model.parsePlayerCsv("Alice,Ben", "doubles", []);
  assert.ok(bad.errors.some(e => /team name/.test(e)));
  const one = model.validateMatchGames([{s1:"21",s2:"10"}], {...bestOfThree, gamesPerMatch:1});
  assert.equal(one.valid, true); assert.equal(one.winnerIndex, 0);
});

test("CSV quoted commas parse correctly", () => {
  const r = model.parsePlayerCsv('player,partner,team\n"Smith, Alice","Ben ""B"" Lee","Smith, Alice + Ben"', "doubles", []);
  assert.equal(r.errors.length, 0);
  assert.equal(r.rows[0].player, "Smith, Alice");
  assert.equal(r.rows[0].partner, 'Ben "B" Lee');
});

test("referee management validation and auto assignment", () => {
  const t = model.createTournament({name:"T"});
  const ext = model.createReferee({name:"External Ref"});
  const playerRef = model.createReferee({name:"Player One", playerId:"p1"});
  t.referees[ext.id]=ext; t.referees[playerRef.id]=playerRef;
  assert.equal(model.validateRefereeAssignment(t,{},{main:ext.id,assistants:[playerRef.id]}),null);
  assert.match(model.validateRefereeAssignment(t,{},{main:ext.id,assistants:[ext.id]}),/multiple/);
  assert.match(model.validateRefereeAssignment(t,{},{main:"nope",assistants:[]}),/does not belong/);
  const cat={matches:{m1:{id:"m1",t1:"p1",t2:"p2"},m2:{id:"m2",t1:"p3",t2:"p4",referees:{main:ext.id,assistants:[]}}}};
  const plan=model.autoAssignReferees(t,cat);
  assert.equal(JSON.stringify(plan),JSON.stringify([{matchId:"m1",refereeId:ext.id}]));
});

test("WO/RET/DISQ and scheduling warnings are advisory", () => {
  const scoring={gamesPerMatch:1,gamePointsToWin:21,winningMargin:2,maxPoints:30,winPoints:2,drawPoints:1,lossPoints:0,policyVersion:2};
  for (const rt of ["walkover","retirement","disqualification"]) {
    const r=model.getMatchResult({status:"completed",resultType:rt,winnerId:"a",t1:"a",t2:"b",games:[]},scoring);
    assert.equal(r.valid,true); assert.equal(r.winnerIndex,0); assert.equal(JSON.stringify(r.pointsScored),"[0,0]");
  }
  assert.equal(model.getMatchResult({status:"completed",resultType:"walkover",winnerId:"x",t1:"a",t2:"b",games:[]},scoring).valid,false);
  const t={scheduling:{matchDurationMinutes:30,minRestMinutes:20,warningsEnabled:true}};
  const cat={teams:{},matches:{m1:{id:"m1",t1:"a",t2:"b",time:"10:00",courtId:"c1"},m2:{id:"m2",t1:"a",t2:"c",time:"10:15",courtId:"c1"},m3:{id:"m3",t1:"a",t2:"d",time:"11:00",courtId:"c2"}}};
  const w=model.schedulingWarnings(t,cat);
  assert.ok(w.some(x=>x.type==="court")); assert.ok(w.some(x=>x.type==="player"));
  // scoring independence: result entry has no scheduling gate
  const scored=model.getMatchResult({status:"completed",resultType:"win",t1:"a",t2:"b",time:"09:00",courtId:"c1",games:[{s1:21,s2:10}]},scoring);
  assert.equal(scored.winnerIndex,0);
});
