"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const model = require("../v2-model");
const { createOrganizerService, PRIMARY_OWNER_EMAIL, PRIMARY_OWNER_UID } = require("../functions/organizer-service");
const { createScorerService } = require("../functions/scorer-service");
const { createTournamentService } = require("../functions/tournament-service");

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createMemoryDatabase(initial) {
  const data = clone(initial);
  function get(path) {
    if (!path) return data;
    return path.split("/").reduce((value, part) => value && value[part], data);
  }
  function set(path, value) {
    const parts = path.split("/");
    let node = data;
    parts.slice(0, -1).forEach((part) => {
      node[part] = node[part] || {};
      node = node[part];
    });
    if (value === null) delete node[parts[parts.length - 1]];
    else node[parts[parts.length - 1]] = clone(value);
  }
  function reference(path) {
    return {
      child(childPath) {
        return reference([path, childPath].filter(Boolean).join("/"));
      },
      async once() {
        return { val: () => clone(get(path)) };
      },
      async set(value) {
        set(path, value);
      },
      async update(values) {
        Object.entries(values).forEach(([key, value]) => set(`${path}/${key}`, value));
      },
      async transaction(update) {
        const next = update(clone(get(path)));
        if (next === undefined) return { committed: false, snapshot: { val: () => clone(get(path)) } };
        set(path, next);
        return { committed: true, snapshot: { val: () => clone(next) } };
      }
    }
  };
  return { data, ref: reference };
}

function createFixtureStore() {
  const tournament = model.createTournament({ id: "cup", name: "Open Cup", status: "published" });
  const category = model.createCategory({ id: "singles", name: "Singles", type: "singles" });
  category.participants = {
    p1: { id: "p1", name: "Player One" },
    p2: { id: "p2", name: "Player Two" }
  };
  category.groups = { group: { id: "group", name: "Group A", entrantIds: ["p1", "p2"] } };
  category.groupConfig = {
    groupCount: 1, allocationMethod: "manual", roundRobinType: "single", approved: true
  };
  category.fixtures = {
    type: "round-robin",
    roundRobinType: "single",
    groups: { group: { rounds: 1, byes: [] } }
  };
  category.matches = {
    match: { id: "match", groupId: "group", leg: 1, round: 1, t1: "p1", t2: "p2", games: [] }
  };
  tournament.categories.singles = category;
  return { tournaments: { cup: tournament } };
}

function googleRequest(uid, email) {
  return {
    auth: {
      uid,
      token: {
        email,
        email_verified: true,
        firebase: { sign_in_provider: "google.com" }
      }
    }
  };
}

function setup() {
  const store = createFixtureStore();
  const database = createMemoryDatabase({
    badminton_app_v2: {
      snapshot: { private: { revision: 1, payload: JSON.stringify(store) } },
      organizerManagement: { organizers: { org: { email: "organizer@example.com", active: true } } }
    }
  });
  const organizerService = createOrganizerService({
    auth: {},
    database,
    primaryOwnerUid: PRIMARY_OWNER_UID,
    now: () => Date.parse("2027-01-01T00:00:00.000Z")
  });
  return { database, organizerService, store };
}

test("scorer invitation requires matching Google identity and grants only assigned tournaments", async () => {
  const { database, organizerService } = setup();
  const organizer = googleRequest("org", "organizer@example.com");
  await organizerService.inviteScorer({
    ...organizer,
    data: { email: "scorer@example.com", tournamentIds: ["cup"] }
  });
  const pending = database.data.badminton_app_v2.scorerManagement.invitations;
  assert.equal(Object.values(pending)[0].email, "scorer@example.com");
  assert.equal(database.data.badminton_app_v2.scorerManagement.scorers, undefined);
  assert.deepEqual(await organizerService.claimScorerInvitation(
    googleRequest("scorer", "different@example.com")
  ), { claimed: false });
  assert.deepEqual(await organizerService.claimScorerInvitation(
    googleRequest("scorer", "scorer@example.com")
  ), { claimed: true, email: "scorer@example.com" });
  const access = await organizerService.getAccess(googleRequest("scorer", "scorer@example.com"));
  assert.deepEqual(access.tournamentIds, ["cup"]);
});

test("active scorers cannot receive another invitation", async () => {
  const { database, organizerService } = setup();
  const organizer = googleRequest("org", "organizer@example.com");
  const scorer = googleRequest("scorer", "scorer@example.com");
  const invitation = {
    ...organizer,
    data: { email: "scorer@example.com", tournamentIds: ["cup"] }
  };
  await organizerService.inviteScorer(invitation);
  assert.equal((await organizerService.claimScorerInvitation(scorer)).claimed, true);

  await assert.rejects(organizerService.inviteScorer(invitation), (error) => error.code === "already-exists");
  assert.equal(database.data.badminton_app_v2.scorerManagement.scorers.scorer.active, true);
  assert.deepEqual(database.data.badminton_app_v2.scorerManagement.invitations, {});
});

test("revocation invalidates old invitations and allows a fresh invitation", async () => {
  const { database, organizerService } = setup();
  const organizer = googleRequest("org", "organizer@example.com");
  const scorer = googleRequest("scorer", "scorer@example.com");
  await organizerService.inviteScorer({
    ...organizer,
    data: { email: "scorer@example.com", tournamentIds: ["cup"] }
  });
  await organizerService.requestScorerAccess(scorer);
  await organizerService.reviewScorerRequest({
    ...organizer,
    data: { action: "approve", uid: "scorer", tournamentIds: ["cup"] }
  });
  const invitations = database.data.badminton_app_v2.scorerManagement.invitations;
  const invitationId = Object.keys(invitations)[0];

  await organizerService.revokeScorer({ ...organizer, data: { uid: "scorer" } });
  assert.equal(database.data.badminton_app_v2.scorerManagement.invitations[invitationId], undefined);
  assert.deepEqual(await organizerService.claimScorerInvitation(scorer), { claimed: false });
  assert.equal((await organizerService.getAccess(scorer)).role, "visitor");

  await organizerService.inviteScorer({
    ...organizer,
    data: { email: "scorer@example.com", tournamentIds: ["cup"] }
  });
  assert.equal((await organizerService.claimScorerInvitation(scorer)).claimed, true);
  assert.equal((await organizerService.getAccess(scorer)).role, "scorer");
});

test("concurrent invitation claim and revocation leave scorer inactive", async () => {
  const { database, organizerService } = setup();
  const organizer = googleRequest("org", "organizer@example.com");
  const replacementIdentity = googleRequest("replacement", "scorer@example.com");
  await organizerService.inviteScorer({
    ...organizer,
    data: { email: "scorer@example.com", tournamentIds: ["cup"] }
  });
  const management = database.data.badminton_app_v2.scorerManagement;
  const invitationId = Object.keys(management.invitations)[0];
  management.scorers = {
    existing: { email: "scorer@example.com", active: true, tournaments: { cup: true } }
  };

  const [claim] = await Promise.all([
    organizerService.claimScorerInvitation(replacementIdentity),
    organizerService.revokeScorer({ ...organizer, data: { uid: "existing" } })
  ]);

  assert.equal(claim.claimed, false);
  const updated = database.data.badminton_app_v2.scorerManagement;
  assert.equal(updated.scorers.existing.active, false);
  assert.equal(updated.invitations[invitationId], undefined);
  assert.equal((await organizerService.getAccess(replacementIdentity)).role, "visitor");
});

test("scorer requests reject duplicates, require organizer approval, and revocation takes effect", async () => {
  const { database, organizerService } = setup();
  const requester = googleRequest("requester", "requester@example.com");
  const organizer = googleRequest("org", "organizer@example.com");
  await organizerService.requestScorerAccess(requester);
  await assert.rejects(organizerService.requestScorerAccess(requester), (error) => error.code === "already-exists");
  await assert.rejects(organizerService.reviewScorerRequest({
    ...requester,
    data: { action: "approve", uid: "requester", tournamentIds: ["cup"] }
  }), (error) => error.code === "permission-denied");
  await organizerService.reviewScorerRequest({
    ...organizer,
    data: { action: "approve", uid: "requester", tournamentIds: ["cup"] }
  });
  assert.equal((await organizerService.getAccess(requester)).role, "scorer");
  await organizerService.revokeScorer({ ...organizer, data: { uid: "requester" } });
  assert.equal((await organizerService.getAccess(requester)).role, "visitor");
  assert.equal(database.data.badminton_app_v2.scorerManagement.scorers.requester.active, false);
});

test("scorer submits one valid assigned result, while malformed, stale, and management writes fail", async () => {
  const { database, organizerService, store } = setup();
  const organizer = googleRequest("org", "organizer@example.com");
  const scorer = googleRequest("scorer", "scorer@example.com");
  await organizerService.inviteScorer({
    ...organizer,
    data: { email: "scorer@example.com", tournamentIds: ["cup"] }
  });
  await organizerService.claimScorerInvitation(scorer);
  const scorerService = createScorerService({ database, organizerService });
  const assigned = await scorerService.getAssignedTournaments(scorer);
  assert.equal(assigned.tournaments.cup.categories[0].matches[0].first, "Player One");
  await assert.rejects(scorerService.submitMatchScore({
    ...scorer,
    data: {
      expectedRevision: 1, tournamentId: "cup", categoryId: "singles",
      matchId: "match", stage: "group", games: [{ s1: "21", s2: "10" }]
    }
  }), (error) => error.code === "invalid-argument");
  await assert.rejects(scorerService.submitMatchScore({
    ...scorer,
    data: {
      expectedRevision: 0, tournamentId: "cup", categoryId: "singles",
      matchId: "match", stage: "group", games: [{ s1: "21", s2: "10" }, { s1: "21", s2: "12" }]
    }
  }), (error) => error.code === "aborted");
  const saved = await scorerService.submitMatchScore({
    ...scorer,
    data: {
      expectedRevision: 1, tournamentId: "cup", categoryId: "singles",
      matchId: "match", stage: "group",
      games: [{ s1: "21", s2: "10" }, { s1: "21", s2: "12" }]
    }
  });
  assert.deepEqual(saved, { revision: 2, alreadyApplied: false });
  const record = database.data.badminton_app_v2.snapshot;
  const updated = JSON.parse(record.private.payload);
  assert.equal(updated.tournaments.cup.categories.singles.matches.match.scoreSubmittedBy, "scorer");
  assert.equal(record.public.tournaments.cup.categories[0].matches[0].games[0].first, "21");
  assert.equal((await scorerService.getAssignedTournaments(scorer)).tournaments.cup.categories[0].matches[0].submittedByMe, true);

  const tournamentService = createTournamentService({ database });
  await assert.rejects(tournamentService.saveSnapshot({
    auth: scorer.auth,
    data: { expectedRevision: 2, payload: JSON.stringify(store) }
  }), (error) => error.code === "permission-denied");
  await organizerService.revokeScorer({ ...organizer, data: { uid: "scorer" } });
  await assert.rejects(scorerService.submitMatchScore({
    ...scorer,
    data: {
      expectedRevision: 2, tournamentId: "cup", categoryId: "singles",
      matchId: "match", stage: "group",
      games: [{ s1: "21", s2: "10" }, { s1: "21", s2: "12" }]
    }
  }), (error) => error.code === "permission-denied");
});
