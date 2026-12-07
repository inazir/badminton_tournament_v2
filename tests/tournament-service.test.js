"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const model = require("../v2-model");
const { createTournamentService, publicTournament } = require("../functions/tournament-service");
const { PRIMARY_OWNER_UID, PRIMARY_OWNER_EMAIL } = require("../functions/organizer-service");

test("public tournament projection preserves manual standings, champion, playoffs, and scores", () => {
  const tournament = model.createTournament({ id: "public", name: "Public", status: "published" });
  const category = model.createCategory({ id: "singles", name: "Singles", type: "singles" });
  category.scoring = { ...category.scoring, gamesPerMatch: 1, winningMargin: 0, maxPoints: null };
  category.participants = Object.fromEntries(["a", "b", "c"].map((id) => [
    id, { id, name: `Player ${id.toUpperCase()}` }
  ]));
  const group = { id: "group-a", name: "Group A", entrantIds: ["a", "b", "c"] };
  category.groups = { [group.id]: group };
  category.matches = {
    ab: {
      id: "ab", groupId: group.id, leg: 1, round: 1, t1: "a", t2: "b",
      time: "09:00", court: "Court 1", games: [{ s1: "21", s2: "18" }]
    },
    bc: { id: "bc", groupId: group.id, leg: 1, round: 2, t1: "b", t2: "c", games: [{ s1: "21", s2: "18" }] },
    ca: { id: "ca", groupId: group.id, leg: 1, round: 3, t1: "c", t2: "a", games: [{ s1: "21", s2: "18" }] }
  };
  model.setManualTieResolution(category, group, ["c", "b", "a"]);
  category.playoffs = {
    scoring: { ...category.scoring, gamesPerMatch: 3, maxPoints: 30 },
    matches: {
      final: {
        id: "final", round: 1, title: "Final", t1: "a", t2: "b",
        games: [{ s1: "21", s2: "10" }, { s1: "21", s2: "11" }]
      }
    }
  };
  tournament.categories[category.id] = category;

  const projected = publicTournament(tournament).categories[0];
  assert.equal(projected.champion, "Player A");
  assert.deepEqual(projected.groups[0].standings.map((entry) => entry.name),
    ["Player C", "Player B", "Player A"]);
  assert.equal(projected.matches.length, 4);
  assert.equal(projected.matches[0].group, "Group A");
  assert.equal(projected.matches[0].time, "09:00");
  assert.equal(projected.matches[0].court, "Court 1");
  assert.deepEqual(projected.matches[0].games, [{ first: "21", second: "18" }]);
  assert.equal(projected.matches[3].stage, "playoff");
  assert.deepEqual(projected.matches[3].games, [
    { first: "21", second: "10" },
    { first: "21", second: "11" }
  ]);
});

test("trusted snapshot validates, authorizes, publishes and rejects stale writes", async () => {
  let state = { organizerManagement: { organizers: { org: { active: true } } } };
  const service = createTournamentService({ database: { ref: () => ({ once: async () => ({}), transaction: async (change) => {
    const next = change(JSON.parse(JSON.stringify(state)));
    if (next === undefined) return { committed: false };
    state = next;
    return { committed: true };
  } }) } });
  const auth = { uid: PRIMARY_OWNER_UID, token: { email: PRIMARY_OWNER_EMAIL, email_verified: true, firebase: { sign_in_provider: "google.com" } } };
  const tournament = model.createTournament({ id: "published", name: "Open", status: "published", description: "private description" });
  tournament.secret = "private";
  const payload = JSON.stringify({ tournaments: { published: tournament } });
  assert.equal((await service.saveSnapshot({ auth, data: { expectedRevision: 0, payload } })).revision, 1);
  assert.equal(state.snapshot.public.tournaments.published.name, "Open");
  assert.equal(JSON.stringify(state.snapshot.public).includes("private"), false);
  await assert.rejects(service.saveSnapshot({ auth, data: { expectedRevision: 0, payload } }), (error) => error.code === "aborted");
  await assert.rejects(service.saveSnapshot({ auth, data: { expectedRevision: 1, payload: "{}" } }), (error) => error.code === "invalid-argument");
  await assert.rejects(service.saveSnapshot({ auth: { ...auth, uid: "visitor" }, data: { expectedRevision: 1, payload } }), (error) => error.code === "permission-denied");
});

test("transaction retries recheck organizer revocation before changing data", async () => {
  const before = { organizerManagement: { organizers: { org: { active: true } } } };
  const revoked = { organizerManagement: { organizers: { org: { active: false } } } };
  let saved;
  const service = createTournamentService({ database: { ref: () => ({
    once: async () => ({}),
    transaction: async (change) => {
      change(JSON.parse(JSON.stringify(before)));
      saved = change(JSON.parse(JSON.stringify(revoked)));
      return { committed: true };
    }
  }) } });
  const auth = { uid: "org", token: { email: "org@example.com", email_verified: true, firebase: { sign_in_provider: "google.com" } } };
  await assert.rejects(service.saveSnapshot({ auth, data: { expectedRevision: 0, payload: '{"tournaments":{}}' } }),
    (error) => error.code === "permission-denied");
  assert.deepEqual(saved, revoked);
});