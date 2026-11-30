"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const model = require("../v2-model");
const { createTournamentService } = require("../functions/tournament-service");
const { PRIMARY_OWNER_UID, PRIMARY_OWNER_EMAIL } = require("../functions/organizer-service");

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