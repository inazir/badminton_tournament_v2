const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const model = require("../v2-model.js");
const storage = require("../v2-storage.js");

function tournamentWithCategories() {
  const tournament = model.createTournament({ id: "t1", name: "Cup" });
  const men = model.createCategory({ id: "men", name: "Men", type: "singles" });
  const kids = model.createCategory({ id: "kids", name: "Kids", type: "singles" });
  tournament.categories = { men, kids };
  return { tournament, men, kids };
}
function groupMatch(id, groupId, leg, round, t1, t2, extra = {}) {
  return { id, groupId, leg, round, t1, t2, games: [], time: "", court: "", ...extra };
}

test("numbers are tournament-wide sequential across categories and playoffs", () => {
  const { tournament, men, kids } = tournamentWithCategories();
  men.matches = {
    a: groupMatch("a", "g1", 1, 1, "p1", "p2"),
    b: groupMatch("b", "g1", 1, 1, "p3", "p4")
  };
  kids.matches = { c: groupMatch("c", "g2", 1, 1, "k1", "k2") };
  model.assignMatchNumbers(tournament);
  assert.deepEqual([men.matches.a.match_number, men.matches.b.match_number, kids.matches.c.match_number], [1, 2, 3]);
  men.playoffs = { matches: { SF1: { id: "SF1", round: 1, title: "Semifinal 1", t1: "p1", t2: "p3", games: [] } } };
  model.assignMatchNumbers(tournament);
  assert.equal(men.playoffs.matches.SF1.match_number, 4);
  assert.equal(model.matchLabel(men.playoffs.matches.SF1), "M4");
  assert.equal(tournament.nextMatchNumber, 5);
});

test("deleted and cancelled numbers are never reused", () => {
  const { tournament, men } = tournamentWithCategories();
  men.matches = {
    a: groupMatch("a", "g1", 1, 1, "p1", "p2"),
    b: groupMatch("b", "g1", 1, 1, "p3", "p4", { status: "cancelled" })
  };
  model.assignMatchNumbers(tournament);
  delete men.matches.a;
  men.matches.c = groupMatch("c", "g1", 1, 2, "p1", "p3");
  model.assignMatchNumbers(tournament);
  assert.equal(men.matches.b.match_number, 2);
  assert.equal(men.matches.c.match_number, 3);
});

test("backfill is deterministic by category, round, group, leg and preserves existing", () => {
  const { tournament, men, kids } = tournamentWithCategories();
  men.groups = { g1: { id: "g1", name: "A", entrantIds: [] }, g2: { id: "g2", name: "B", entrantIds: [] } };
  men.matches = {
    late: groupMatch("late", "g2", 1, 2, "p1", "p2"),
    kept: groupMatch("kept", "g1", 1, 1, "p3", "p4", { match_number: 40 }),
    first: groupMatch("first", "g1", 1, 1, "p1", "p2"),
    leg2: groupMatch("leg2", "g1", 2, 1, "p1", "p2")
  };
  kids.matches = { k: groupMatch("k", "g3", 1, 1, "k1", "k2") };
  model.assignMatchNumbers(tournament, { backfill: true });
  assert.equal(men.matches.kept.match_number, 40);
  assert.equal(men.matches.first.match_number, 41);
  assert.equal(men.matches.leg2.match_number, 42);
  assert.equal(men.matches.late.match_number, 43);
  assert.equal(kids.matches.k.match_number, 44);
  assert.equal(tournament.nextMatchNumber, 45);
});

test("duplicate numbers are repaired without renumbering the first", () => {
  const { tournament, men } = tournamentWithCategories();
  men.matches = {
    a: groupMatch("a", "g1", 1, 1, "p1", "p2", { match_number: 7 }),
    b: groupMatch("b", "g1", 1, 1, "p3", "p4", { match_number: 7 })
  };
  tournament.nextMatchNumber = 8;
  model.assignMatchNumbers(tournament);
  assert.equal(men.matches.a.match_number, 7);
  assert.equal(men.matches.b.match_number, 8);
});

test("regeneration preserves ID, number and score for unchanged group fixtures", () => {
  const existing = {
    old1: groupMatch("old1", "g1", 1, 1, "p1", "p2", {
      match_number: 12, games: [{ s1: "21", s2: "20" }], status: "completed", court: "Court 1"
    }),
    old2: groupMatch("old2", "g1", 1, 1, "p3", "p4", { match_number: 13 })
  };
  const generated = [
    groupMatch("newA", "g1", 1, 2, "p2", "p1"),
    groupMatch("newB", "g1", 1, 2, "p1", "p3")
  ];
  const result = model.reconcileMatches(existing, generated, model.groupMatchLogicalKey);
  assert.ok(result.matches.old1);
  assert.equal(result.matches.old1.match_number, 12);
  assert.deepEqual(result.matches.old1.games, [{ s1: "21", s2: "20" }]);
  assert.equal(result.matches.old1.t1, "p1");
  assert.equal(result.matches.old1.round, 2);
  assert.equal(result.added.length, 1);
  assert.equal(result.removedScored.length, 0);
  assert.deepEqual(result.removed.map((m) => m.id), ["old2"]);
});

test("regeneration reports removed scored matches and fixed-league repeats match by occurrence", () => {
  const existing = {
    a: { id: "a", groupId: "league", leg: 1, round: 1, t1: "p1", t2: "p2", games: [{ s1: "21", s2: "10" }], match_number: 1 },
    b: { id: "b", groupId: "league", leg: 1, round: 3, t1: "p2", t2: "p1", games: [], match_number: 9 },
    c: { id: "c", groupId: "league", leg: 1, round: 2, t1: "p3", t2: "p4", games: [{ s1: "21", s2: "5" }], match_number: 5 }
  };
  const generated = [
    { id: "x", groupId: "league", leg: 1, round: 1, t1: "p1", t2: "p2", games: [] },
    { id: "y", groupId: "league", leg: 1, round: 4, t1: "p1", t2: "p2", games: [] }
  ];
  const result = model.reconcileMatches(existing, generated, model.fixedMatchLogicalKey);
  assert.deepEqual(Object.keys(result.matches).sort(), ["a", "b"]);
  assert.equal(result.removedScored.length, 1);
  assert.equal(result.removedScored[0].id, "c");
});

test("playoff regeneration preserves slot number", () => {
  const existing = { SF1: { id: "SF1", round: 1, title: "Semifinal 1", t1: "p1", t2: "p4", games: [], match_number: 57 } };
  const generated = [{ id: "SF1", round: 1, title: "Semifinal 1", t1: "p1", t2: "p4", games: [] }];
  const result = model.reconcileMatches(existing, generated, model.playoffMatchLogicalKey);
  assert.equal(result.matches.SF1.match_number, 57);
});

test("storage validates uniqueness and counter, import backfills legacy", () => {
  const { tournament, men } = tournamentWithCategories();
  men.participants = {
    p1: { id: "p1", name: "A" }, p2: { id: "p2", name: "B" },
    p3: { id: "p3", name: "C" }, p4: { id: "p4", name: "D" }
  };
  men.groups = { g1: { id: "g1", name: "A", entrantIds: ["p1", "p2", "p3", "p4"] } };
  men.groupConfig = { groupCount: 1, groupSize: 4, allocationMethod: "manual", approved: true };
  men.fixtures = { type: "round-robin", roundRobinType: "single", groups: { g1: { rounds: 1, byes: [] } } };
  men.matches = {
    a: groupMatch("a", "g1", 1, 1, "p1", "p2", { match_number: 3 }),
    b: groupMatch("b", "g1", 1, 1, "p3", "p4", { match_number: 3 })
  };
  delete tournament.categories.kids;
  assert.throws(() => storage.validateStore({ tournaments: { t1: tournament } }), /Duplicate match number M3/);
  delete men.matches.b.match_number;
  const backup = storage.exportBackup({ tournaments: { t1: tournament } });
  const imported = storage.parseBackup(backup);
  const matches = imported.tournaments.t1.categories.men.matches;
  assert.equal(matches.a.match_number, 3);
  assert.ok(matches.b.match_number > 3);
  assert.ok(imported.tournaments.t1.nextMatchNumber > matches.b.match_number);
});

test("archive and restore preserve numbers and counter", () => {
  const { tournament, men } = tournamentWithCategories();
  tournament.status = "published";
  men.matches = { a: groupMatch("a", "g1", 1, 1, "p1", "p2") };
  model.assignMatchNumbers(tournament);
  model.archiveTournament(tournament);
  assert.equal(men.matches.a.match_number, 1);
  model.restoreTournament(tournament);
  assert.equal(tournament.status, "published");
  assert.equal(men.matches.a.match_number, 1);
  assert.equal(tournament.nextMatchNumber, 2);
});

test("migration enforces uniqueness, counter lock and server allocation", () => {
  const sql = fs.readFileSync(path.join(__dirname,
    "../supabase/migrations/20261222000001_match_numbering.sql"), "utf8");
  assert.match(sql, /unique index if not exists matches_tournament_match_number_key/);
  assert.match(sql, /tournament_match_counters/);
  assert.match(sql, /for update/);
  assert.match(sql, /allocate_match_numbers\(p_store\)/);
  assert.match(sql, /existing_number is not null/);
  assert.match(sql, /refresh_published_tournaments\(app_private\.build_tournament_store\(\)\)/);
  assert.match(sql, /'match_code'/);
});

test("CSV and printable fixture sheet show permanent M numbers", () => {
  const vm = require("node:vm");
  const context = vm.createContext({ console });
  context.TournamentModel = model;
  const csvApi = vm.runInContext(
    `${fs.readFileSync(path.join(__dirname, "../v2-export.js"), "utf8")}\n({ TournamentCsv, TournamentFixturePdf });`,
    context);
  const { tournament, men } = tournamentWithCategories();
  men.participants = { p1: { id: "p1", name: "A" }, p2: { id: "p2", name: "B" } };
  men.groups = { g1: { id: "g1", name: "A", entrantIds: ["p1", "p2"] } };
  men.fixtures = { type: "round-robin", roundRobinType: "single", groups: { g1: { rounds: 1, byes: [] } } };
  men.matches = { a: groupMatch("a", "g1", 1, 1, "p1", "p2", { match_number: 37 }) };
  tournament.nextMatchNumber = 38;
  delete tournament.categories.kids;
  const csv = csvApi.TournamentCsv.toCsv(tournament);
  assert.match(csv, /"match_number","match_code"/);
  assert.match(csv, /"37","M37"/);
  const html = csvApi.TournamentFixturePdf.toHtml(tournament, "men");
  assert.match(html, /<td class="match-number">M37<\/td>/);
});
