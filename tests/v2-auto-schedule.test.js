"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const model = require("../v2-model.js");

// ---- Prototype planner cases (ported from .tmp-sched/schedule.test.js) ----

function roundRobin(category, groups, size, from = 0) {
  const out = [];
  for (let g = 0; g < groups; g++) for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) {
    const n = out.length + from;
    out.push({ key: category + n, order: n, category, players: [`${category}${g}-${i}`, `${category}${g}-${j}`] });
  }
  return out;
}
const opts = { courts: ["1", "2", "3", "4"], start: 540, duration: 12, rest: 12 };
const data = () => [...roundRobin("men", 4, 4), ...roundRobin("kids", 2, 4, 100)];
function check(matches, result, rest = 12) {
  assert.deepStrictEqual(result.unscheduled, []);
  const rows = matches.map((m) => ({ ...m, ...result.slots[m.key] }));
  rows.forEach((a, i) => rows.slice(i + 1).forEach((b) => {
    if (a.court === b.court) assert.ok(a.end <= b.start || b.end <= a.start, "court clash");
    if (a.players.some((p) => b.players.includes(p))) assert.ok(a.end + rest <= b.start || b.end + rest <= a.start, "rest");
  }));
}

test("planSchedule: shared courts, no clashes, rest respected, deterministic", () => {
  const m = data(), r = model.planSchedule(m, opts);
  check(m, r);
  assert.deepStrictEqual(r, model.planSchedule(data(), opts));
});

test("planSchedule: court use is spread", () => {
  const m = data(), r = model.planSchedule(m, opts), use = {};
  m.forEach((x) => x.players.forEach((p) => { (use[p] = use[p] || new Set()).add(r.slots[x.key].court); }));
  assert.ok(Object.values(use).every((s) => s.size >= 2));
});

test("planSchedule: fixed matches stay put and knockouts wait", () => {
  const m = data();
  m[0].fixed = { start: 540, end: 552, court: "3" };
  const final = { key: "F", order: 999, category: "men", players: [], pool: m[0].players, deps: m.filter((x) => x.category === "men").map((x) => x.key), gapAfterDeps: 24 };
  const r = model.planSchedule([...m, final], opts);
  assert.deepStrictEqual(r.slots[m[0].key], m[0].fixed);
  assert.ok(r.slots.F.start >= Math.max(...final.deps.map((k) => r.slots[k].end)) + 24);
});

test("planSchedule: 120 matches are fast", () => {
  const m = roundRobin("x", 8, 6), from = Date.now(), r = model.planSchedule(m, opts);
  assert.strictEqual(m.length, 120); check(m, r); assert.ok(Date.now() - from < 1000);
});

test("parseScheduleTime / formatScheduleTime", () => {
  assert.equal(model.parseScheduleTime("09:30"), 570);
  assert.equal(model.parseScheduleTime(" 23:59 "), 1439);
  assert.equal(model.parseScheduleTime("24:00"), null);
  assert.equal(model.parseScheduleTime("9:60"), null);
  assert.equal(model.parseScheduleTime(""), null);
  assert.equal(model.parseScheduleTime(null), null);
  assert.equal(model.formatScheduleTime(570), "09:30");
  assert.equal(model.formatScheduleTime(0), "00:00");
  assert.equal(model.formatScheduleTime(1439), "23:59");
  assert.equal(model.formatScheduleTime(1440), null);
  assert.equal(model.formatScheduleTime(-1), null);
});

// ---- Tournament-level auto-scheduling ----

let matchSeq = 0;
function singlesCategory(id, name, names) {
  const category = model.createCategory({ id, name, type: "singles" });
  names.forEach((playerName, index) => {
    category.participants[`${id}p${index}`] = { id: `${id}p${index}`, name: playerName };
  });
  const { matches } = model.generateRoundRobin(
    { id: `${id}g`, entrantIds: Object.keys(category.participants) }, "single");
  matches.forEach((match) => {
    match.id = `${id}m${matchSeq}`;
    match.match_number = ++matchSeq;
    category.matches[match.id] = match;
  });
  return category;
}

function tournamentWith(categories, courtCount = 4) {
  matchSeq = 0;
  const tournament = model.createTournament({ id: "t1", name: "Open" });
  for (let i = 1; i <= courtCount; i++) {
    tournament.courts[`c${i}`] = { id: `c${i}`, name: `Court ${i}` };
  }
  categories.forEach((category) => { tournament.categories[category.id] = category; });
  return tournament;
}

const baseOptions = {
  startTime: "09:00", matchDurationMinutes: 12, minRestMinutes: 12, knockoutGapMinutes: 24
};

function assertNoCourtClash(assignments) {
  assignments.forEach((a, i) => assignments.slice(i + 1).forEach((b) => {
    if (a.courtId === b.courtId) {
      assert.ok(a.end <= b.start || b.end <= a.start, `court clash ${a.key}/${b.key}`);
    }
  }));
}

function assignmentsForEntrant(plan, category, entrantId) {
  const ids = new Set(Object.values(category.matches)
    .filter((m) => m.t1 === entrantId || m.t2 === entrantId).map((m) => m.id));
  return plan.assignments.filter((a) => a.categoryId === category.id && ids.has(a.matchId));
}

function assertRest(assignments, rest) {
  const sorted = assignments.slice().sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(sorted[i].start >= sorted[i - 1].end + rest,
      `rest violated: ${sorted[i - 1].key} -> ${sorted[i].key}`);
  }
}

test("planAutoSchedule: two categories share courts, shared player rests", () => {
  const men = singlesCategory("men", "Men", ["Shared Player", "B", "C", "D", "E", "F", "G", "H"]);
  const kids = singlesCategory("kids", "Kids", [" shared player ", "I", "J", "K"]);
  const tournament = tournamentWith([men, kids]);
  const plan = model.planAutoSchedule(tournament, baseOptions);

  assert.deepEqual(plan.unscheduled, []);
  assert.equal(plan.assignments.length, 28 + 6);
  assertNoCourtClash(plan.assignments);
  assert.deepEqual(plan.sharedNames, ["Shared Player"]);
  assertRest([
    ...assignmentsForEntrant(plan, men, "menp0"),
    ...assignmentsForEntrant(plan, kids, "kidsp0")
  ], 12);
  Object.keys(men.participants).forEach((id) => assertRest(assignmentsForEntrant(plan, men, id), 12));
  // Deterministic, including the fingerprint.
  assert.deepEqual(model.planAutoSchedule(tournament, baseOptions), plan);
  assert.equal(plan.fingerprint, model.autoScheduleFingerprint(tournament, baseOptions));
});

test("planAutoSchedule: doubles player identity comes from team player names", () => {
  const category = model.createCategory({ id: "md", name: "Men Doubles", type: "doubles" });
  ["Alice", "Bob", "Carol", "Dan"].forEach((name, i) => {
    category.participants[`p${i}`] = { id: `p${i}`, name };
  });
  category.teams = {
    t1: { id: "t1", name: "Alice + Bob", playerIds: ["p0", "p1"] },
    t2: { id: "t2", name: "Carol + Dan", playerIds: ["p2", "p3"] }
  };
  category.matches = {
    m1: { id: "m1", round: 1, leg: 1, t1: "t1", t2: "t2", games: [], time: "", court: "" }
  };
  const singles = singlesCategory("ms", "Men Singles", ["alice", "Eve"]);
  const tournament = tournamentWith([category, singles], 2);
  const plan = model.planAutoSchedule(tournament, baseOptions);
  assert.deepEqual(plan.sharedNames, ["Alice"]);
  const [a, b] = plan.assignments;
  assert.ok(a.end + 12 <= b.start || b.end + 12 <= a.start, "Alice must rest between categories");
});

test("planAutoSchedule: odd-sized group (byes) schedules fully", () => {
  const category = singlesCategory("odd", "Odd", ["A", "B", "C", "D", "E"]);
  const tournament = tournamentWith([category], 2);
  const plan = model.planAutoSchedule(tournament, baseOptions);
  assert.equal(plan.assignments.length, 10);
  assert.deepEqual(plan.unscheduled, []);
  assertNoCourtClash(plan.assignments);
  Object.keys(category.participants).forEach((id) =>
    assertRest(assignmentsForEntrant(plan, category, id), 12));
});

test("planAutoSchedule: fixed-match league category", () => {
  const category = model.createCategory({
    id: "league", name: "League", type: "singles", format: "single-league-fixed-matches"
  });
  const ids = Array.from({ length: 8 }, (_, i) => `e${i + 1}`);
  ids.forEach((id, i) => { category.participants[id] = { id, name: `Player ${i + 1}` }; });
  const generated = model.generateFixedLeagueSchedule(ids, 3);
  assert.equal(generated.status, "ready");
  generated.matches.forEach((match, i) => {
    match.match_number = i + 1;
    category.matches[match.id] = match;
  });
  const tournament = tournamentWith([category]);
  const plan = model.planAutoSchedule(tournament, baseOptions);
  assert.equal(plan.assignments.length, generated.matches.length);
  assert.deepEqual(plan.unscheduled, []);
  assertNoCourtClash(plan.assignments);
  ids.forEach((id) => assertRest(assignmentsForEntrant(plan, category, id), 12));
});

test("planAutoSchedule: knockout reservations wait for groups plus gap, final waits for semis", () => {
  const men = singlesCategory("men", "Men", ["A", "B", "C", "D", "E", "F", "G", "H"]);
  const tournament = tournamentWith([men]);
  const options = { ...baseOptions, knockoutDurationMinutes: 20, playoffPlan: { men: { format: "semifinal", qualifiers: 4 } } };
  const plan = model.planAutoSchedule(tournament, options);

  const groupEnd = Math.max(...plan.assignments.filter((a) => a.stage === "group").map((a) => a.end));
  const semis = plan.assignments.filter((a) => a.reservation && a.matchId !== "R2M1");
  const final = plan.assignments.find((a) => a.reservation && a.matchId === "R2M1");
  assert.equal(semis.length, 2);
  semis.forEach((semi) => {
    assert.ok(semi.start >= groupEnd + 24, "semifinal after groups + knockout gap");
    assert.equal(semi.end - semi.start, 20, "knockout duration applies");
  });
  assert.ok(final.start >= Math.max(...semis.map((s) => s.end)), "final after semifinals");
  assert.equal(plan.reservations.men.format, "semifinal");
  assert.equal(plan.reservations.men.qualifiers, 4);
  assert.deepEqual(Object.keys(plan.reservations.men.slots).sort(), ["R1M1", "R1M2", "R2M1"]);
  assert.equal(plan.hallOverrun, false);
  assert.equal(model.planAutoSchedule(tournament, { ...options, hallEndTime: "10:00" }).hallOverrun, true);
});

test("planAutoSchedule: existing playoffs are ordered after groups and sources", () => {
  const men = singlesCategory("men", "Men", ["A", "B", "C", "D"]);
  men.playoffs = model.generatePlayoffBracket(["menp0", "menp1", "menp2", "menp3"], "semifinal");
  const tournament = tournamentWith([men], 2);
  const plan = model.planAutoSchedule(tournament, baseOptions);
  const groupEnd = Math.max(...plan.assignments.filter((a) => a.stage === "group").map((a) => a.end));
  const playoff = plan.assignments.filter((a) => a.stage === "playoff");
  assert.equal(playoff.length, 3);
  assert.ok(playoff.every((a) => !a.reservation));
  const semis = playoff.filter((a) => a.matchId !== "R2M1");
  semis.forEach((semi) => assert.ok(semi.start >= groupEnd + 24));
  assert.ok(playoff.find((a) => a.matchId === "R2M1").start
    >= Math.max(...semis.map((s) => s.end)));
});

test("locked, completed and in-progress matches stay fixed; apply leaves them unchanged", () => {
  const men = singlesCategory("men", "Men", ["A", "B", "C", "D", "E", "F"]);
  const matches = Object.values(men.matches);
  const completed = matches[0];
  Object.assign(completed, {
    status: "completed", games: [{ s1: 21, s2: 10 }],
    time: "09:00-09:20", courtId: "c3", court: "Court 3"
  });
  const locked = matches.find((m) => ![completed.t1, completed.t2].includes(m.t1)
    && ![completed.t1, completed.t2].includes(m.t2));
  Object.assign(locked, { scheduleLocked: true, time: "09:00", courtId: "c2", court: "Court 2" });
  const tournament = tournamentWith([men]);
  const plan = model.planAutoSchedule(tournament, baseOptions);

  const completedSlot = plan.assignments.find((a) => a.matchId === completed.id);
  assert.equal(completedSlot.fixed, true);
  assert.equal(completedSlot.start, 540);
  assert.equal(completedSlot.end, 560); // range end wins over duration
  assert.equal(completedSlot.courtId, "c3");
  const lockedSlot = plan.assignments.find((a) => a.matchId === locked.id);
  assert.equal(lockedSlot.fixed, true);
  assert.equal(lockedSlot.courtId, "c2");
  assertNoCourtClash(plan.assignments);

  const changed = model.applyAutoSchedule(tournament, plan, baseOptions);
  assert.ok(changed > 0);
  assert.equal(completed.time, "09:00-09:20");
  assert.equal(completed.courtId, "c3");
  assert.equal(locked.time, "09:00");
  assert.equal(locked.courtId, "c2");
  assert.deepEqual(completed.games, [{ s1: 21, s2: 10 }]);
});

test("re-plan fromTime: unfixed matches start at/after from, live court is kept", () => {
  const men = singlesCategory("men", "Men", ["A", "B", "C", "D", "E", "F", "G", "H"]);
  const live = Object.values(men.matches)[0];
  Object.assign(live, { status: "in-progress", time: "09:00", courtId: "c1", court: "Court 1" });
  const tournament = tournamentWith([men]);
  const plan = model.planAutoSchedule(tournament, { ...baseOptions, fromTime: "10:30" });
  plan.assignments.filter((a) => !a.fixed).forEach((a) =>
    assert.ok(a.start >= 630, `${a.key} starts before re-plan point`));
  const liveSlot = plan.assignments.find((a) => a.matchId === live.id);
  assert.equal(liveSlot.courtId, "c1");
  assert.ok(liveSlot.end >= 630, "live match keeps its court until the re-plan point");
  assertNoCourtClash(plan.assignments);
});

test("applyAutoSchedule: writes time/court and scheduling, stale preview is rejected", () => {
  const men = singlesCategory("men", "Men", ["A", "B", "C", "D"]);
  const tournament = tournamentWith([men], 2);
  const options = { ...baseOptions, hallEndTime: "18:00", playoffPlan: { men: { format: "semifinal", qualifiers: 4 } } };
  const plan = model.planAutoSchedule(tournament, options);

  // Any relevant change makes the preview stale.
  const someMatch = Object.values(men.matches)[0];
  someMatch.time = "12:00";
  assert.throws(() => model.applyAutoSchedule(tournament, plan, options), /stale/);
  someMatch.time = "";

  const numbersBefore = Object.values(men.matches).map((m) => m.match_number);
  const changed = model.applyAutoSchedule(tournament, plan, options);
  assert.equal(changed, plan.assignments.filter((a) => !a.reservation && !a.fixed).length);
  Object.values(men.matches).forEach((match) => {
    assert.match(match.time, /^\d{2}:\d{2}$/);
    assert.ok(tournament.courts[match.courtId]);
    assert.equal(match.court, tournament.courts[match.courtId].name);
    assert.deepEqual(match.games, []);
  });
  assert.deepEqual(Object.values(men.matches).map((m) => m.match_number), numbersBefore);
  assert.equal(tournament.scheduling.matchDurationMinutes, 12);
  assert.equal(tournament.scheduling.minRestMinutes, 12);
  assert.equal(tournament.scheduling.warningsEnabled, true);
  assert.equal(tournament.scheduling.startTime, "09:00");
  assert.equal(tournament.scheduling.hallEndTime, "18:00");
  assert.equal(tournament.scheduling.knockoutGapMinutes, 24);
  assert.equal(tournament.scheduling.knockoutDurationMinutes, undefined); // absent, not null
  assert.deepEqual(tournament.scheduling.playoffPlan, options.playoffPlan);
  assert.deepEqual(tournament.scheduling.reservations, plan.reservations);
});

test("fillPlayoffReservations: fills empty bracket slots, warns on mismatch", () => {
  const men = singlesCategory("men", "Men", ["A", "B", "C", "D", "E", "F", "G", "H"]);
  const tournament = tournamentWith([men]);
  const options = { ...baseOptions, playoffPlan: { men: { format: "semifinal", qualifiers: 4 } } };
  const plan = model.planAutoSchedule(tournament, options);
  model.applyAutoSchedule(tournament, plan, options);

  // No bracket yet.
  assert.equal(model.fillPlayoffReservations(tournament, men).filled, 0);
  assert.match(model.fillPlayoffReservations(tournament, men).warning, /No playoff bracket/);

  men.playoffs = model.generatePlayoffBracket(["menp0", "menp1", "menp2", "menp3"], "semifinal");
  const result = model.fillPlayoffReservations(tournament, men);
  assert.deepEqual(result, { filled: 3, warning: null });
  Object.entries(plan.reservations.men.slots).forEach(([matchId, slot]) => {
    assert.equal(men.playoffs.matches[matchId].time, slot.time);
    assert.equal(men.playoffs.matches[matchId].courtId, slot.courtId);
    assert.equal(men.playoffs.matches[matchId].court, slot.court);
  });
  // Idempotent: nothing empty left to fill, existing values untouched.
  assert.deepEqual(model.fillPlayoffReservations(tournament, men), { filled: 0, warning: null });

  // A different bracket shape must not receive the reserved slots.
  men.playoffs = model.generatePlayoffBracket(
    ["menp0", "menp1", "menp2", "menp3", "menp4", "menp5", "menp6", "menp7"], "quarterfinal");
  const mismatch = model.fillPlayoffReservations(tournament, men);
  assert.equal(mismatch.filled, 0);
  assert.match(mismatch.warning, /do not match/);
  assert.equal(men.playoffs.matches.R1M1.time, "");
});

test("planAutoSchedule: invalid inputs and past-midnight finishes throw", () => {
  const men = singlesCategory("men", "Men", ["A", "B", "C", "D"]);
  const noCourts = tournamentWith([men], 0);
  assert.throws(() => model.planAutoSchedule(noCourts, baseOptions), RangeError);
  const tournament = tournamentWith([men], 1);
  assert.throws(() => model.planAutoSchedule(tournament, { ...baseOptions, startTime: "25:00" }), RangeError);
  assert.throws(() => model.planAutoSchedule(tournament, { ...baseOptions, matchDurationMinutes: 0 }), RangeError);
  assert.throws(() => model.planAutoSchedule(tournament, { ...baseOptions, minRestMinutes: -1 }), RangeError);
  assert.throws(
    () => model.planAutoSchedule(tournament, { ...baseOptions, startTime: "23:30", matchDurationMinutes: 30 }),
    /after 23:59/);
  assert.throws(
    () => model.planAutoSchedule(tournament, { ...baseOptions, playoffPlan: { men: { format: "semifinal", qualifiers: 3 } } }),
    RangeError);
});

test("schedulingWarnings: across categories and playoffs, end-exclusive, by player name", () => {
  const men = singlesCategory("men", "Men", ["Shared", "B", "C", "D"]);
  const kids = singlesCategory("kids", "Kids", ["shared", "I", "J", "K"]);
  const tournament = tournamentWith([men, kids], 2);
  tournament.scheduling = { matchDurationMinutes: 30, minRestMinutes: 20, warningsEnabled: true };
  const menMatches = Object.values(men.matches);
  const kidsMatches = Object.values(kids.matches);
  const menShared = menMatches.find((m) => m.t1 === "menp0" || m.t2 === "menp0");
  const kidsShared = kidsMatches.find((m) => m.t1 === "kidsp0" || m.t2 === "kidsp0");
  Object.assign(menShared, { time: "10:00", courtId: "c1" });
  Object.assign(kidsShared, { time: "10:15", courtId: "c1" }); // court + player overlap
  const adjacent = menMatches.find((m) => m !== menShared);
  Object.assign(adjacent, { time: "10:45", courtId: "c1", t1: "menp1", t2: "menp2" }); // end-exclusive: no court warning
  men.playoffs = model.generatePlayoffBracket(["menp0", "menp1", "menp2", "menp3"], "semifinal");
  Object.assign(men.playoffs.matches.R1M1, { time: "11:00", courtId: "c2" }); // 15 min rest for Shared
  Object.assign(menShared, { time: "10:00" });

  const warnings = model.schedulingWarnings(tournament, men);
  assert.ok(warnings.some((w) => w.type === "court"
    && w.matchIds.includes(menShared.id) && w.matchIds.includes(kidsShared.id)));
  assert.ok(warnings.some((w) => w.type === "player"
    && w.matchIds.includes(menShared.id) && w.matchIds.includes(kidsShared.id)));
  assert.ok(!warnings.some((w) => w.type === "court" && w.matchIds.includes(adjacent.id)),
    "back-to-back on a court is not a conflict");
  assert.ok(warnings.some((w) => w.type === "rest" && w.matchIds.includes("R1M1")),
    "playoff matches are included");
  tournament.scheduling.warningsEnabled = false;
  assert.deepEqual(model.schedulingWarnings(tournament), []);
});

test("findCourtConflicts: end-exclusive with saved duration when no range end", () => {
  const build = (times, scheduling) => {
    const category = singlesCategory("men", "Men", ["A", "B", "C", "D"]);
    const tournament = tournamentWith([category], 1);
    if (scheduling) tournament.scheduling = scheduling;
    Object.values(category.matches).slice(0, times.length).forEach((match, i) => {
      match.time = times[i];
      match.courtId = "c1";
      match.court = "Court 1";
    });
    const store = model.createStore();
    store.tournaments[tournament.id] = tournament;
    return model.findCourtConflicts(store);
  };
  // 30-minute default/saved duration: 10:00 and 10:30 are back-to-back.
  assert.equal(build(["10:00", "10:30"], { matchDurationMinutes: 30 }).length, 0);
  assert.equal(build(["10:00", "10:29"], { matchDurationMinutes: 30 }).length, 1);
  // A shorter saved duration frees the court earlier.
  assert.equal(build(["10:00", "10:15"], { matchDurationMinutes: 12 }).length, 0);
  // Explicit range end wins over the saved duration.
  assert.equal(build(["10:00-10:10", "10:10"], { matchDurationMinutes: 30 }).length, 0);
  assert.equal(build(["10:00-10:10", "10:09"], { matchDurationMinutes: 30 }).length, 1);
});
