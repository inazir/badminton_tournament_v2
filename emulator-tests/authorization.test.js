"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { initializeApp, deleteApp } = require("firebase/app");
const { ref, get, set, remove, runTransaction, onValue, getDatabase, connectDatabaseEmulator } = require("firebase/database");

const projectId = "demo-badminton-v2";
const ownerUid = "K86SZX6L9lQn9Ezzh8y4BwUiiFb2";
const root = "badminton_app_v2";
const context = vm.createContext({ window: {} });
for (const file of ["v2-model.js", "v2-storage.js", "v2-repository.js", "v2-firebase.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
}
const model = vm.runInContext("TournamentModel", context);
const repositories = vm.runInContext("TournamentRepository", context);

async function cloudTransport(database, uid, email) {
  const config = {
    enabled: false, authBootstrapEnabled: true, organizerAuthorizationEnabled: true,
    emulators: true, primaryOwnerUid: ownerUid, functionsRegion: "europe-west1",
    firebase: { apiKey: "demo-key", authDomain: "demo-badminton-v2.firebaseapp.com", projectId,
      appId: "demo-app", databaseURL: "http://127.0.0.1:19000?ns=demo-badminton-v2" }
  };
  const client = await context.window.TournamentFirebase.initializeOrganizerAuthorization(config, async () => ({
    appSdk: { initializeApp: () => ({}) },
    authSdk: { getAuth: () => ({}), connectAuthEmulator() {} },
    functionsSdk: { getFunctions: () => ({}), connectFunctionsEmulator() {},
      httpsCallable: (_functions, name) => async (data) => {
        const response = await callable(name, uid, email, data);
        if (response.status !== 200) {
          const error = new Error(response.body.error?.message || "Callable failed");
          error.code = `functions/${(response.body.error?.status || "unknown").toLowerCase().replace(/_/g, "-")}`;
          throw error;
        }
        return { data: response.body.result };
      }
    },
    databaseSdk: { getDatabase: () => database, connectDatabaseEmulator() {}, ref, get, runTransaction, onValue }
  }));
  const transport = client.createCloudTransport();
  assert.equal(client.createCloudTransport(), transport);
  return transport;
}

function identity(email) {
  return { email, email_verified: true, firebase: { sign_in_provider: "google.com" } };
}

function token(uid, email) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: uid,
    user_id: uid,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    ...identity(email)
  })}.`;
}

async function callable(name, uid, email, data) {
  const headers = { "content-type": "application/json" };
  if (uid) headers.authorization = `Bearer ${token(uid, email)}`;
  const response = await fetch(`http://127.0.0.1:15001/${projectId}/europe-west1/${name}`, {
    method: "POST", headers, body: JSON.stringify({ data })
  });
  return { status: response.status, body: await response.json() };
}

test("demo emulator authorization and database rules", { timeout: 150000 }, async (suite) => {
  assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, "127.0.0.1:19000");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:19099");
  assert.equal(process.env.GCLOUD_PROJECT, projectId);
  const environment = await initializeTestEnvironment({
    projectId,
    database: {
      host: "127.0.0.1",
      port: 19000,
      rules: fs.readFileSync(path.join(__dirname, "..", "database.rules.v2.draft.do-not-deploy.json"), "utf8")
    }
  });
  const owner = environment.authenticatedContext(ownerUid, identity("iqbalnazirsumon@gmail.com")).database();
  const organizer = environment.authenticatedContext("organizer-uid", identity("organizer@example.com")).database();
  const stranger = environment.authenticatedContext("stranger-uid", identity("stranger@example.com")).database();
  const visitor = environment.unauthenticatedContext().database();
  try {
    await environment.clearDatabase();
    await suite.test("real Firebase SDK connects cloud transport to the demo emulator", async () => {
      let app;
      const config = {
        enabled: false, authBootstrapEnabled: true, organizerAuthorizationEnabled: true, emulators: true,
        primaryOwnerUid: ownerUid, functionsRegion: "europe-west1",
        firebase: { apiKey: "demo-key", authDomain: "demo-badminton-v2.firebaseapp.com", projectId,
          appId: "demo-app", databaseURL: "http://127.0.0.1:19000?ns=demo-badminton-v2" }
      };
      const client = await context.window.TournamentFirebase.initializeOrganizerAuthorization(config, async () => ({
        appSdk: { initializeApp(value, name) { app = initializeApp(value, name); return app; } },
        authSdk: { getAuth: () => ({}), connectAuthEmulator() {} },
        functionsSdk: { getFunctions: () => ({}), connectFunctionsEmulator() {} },
        databaseSdk: { getDatabase, connectDatabaseEmulator, ref, get, runTransaction, onValue }
      }));
      try {
        await assert.rejects(client.createCloudTransport().read(), /permission[ _]denied/i);
      } finally {
        await deleteApp(app);
      }
    });
    await suite.test("owner initializes an empty cloud store without deleting the snapshot", async () => {
      const repository = repositories.createCloudRepository(await cloudTransport(owner, ownerUid, "iqbalnazirsumon@gmail.com"));
      const empty = await repository.load();
      assert.equal(Object.keys(empty.tournaments).length, 0);
      await repository.save(empty);
      const snapshot = (await get(ref(owner, `${root}/snapshot/private`))).val();
      assert.equal(snapshot.revision, 1);
      assert.deepEqual(JSON.parse(snapshot.payload), { tournaments: {} });
    });
    await environment.withSecurityRulesDisabled(async (context) => {
      const database = context.database();
      await set(ref(database, root), {
        organizerManagement: { organizers: { "organizer-uid": { email: "organizer@example.com", active: true } } },
        snapshot: {
          schemaVersion: 2,
          private: { revision: 1, payload: JSON.stringify({ tournaments: { draft: model.createTournament({ id: "draft", name: "Private" }) } }) },
          public: { tournaments: { published: { id: "published", name: "Public", status: "published" } } }
        }
      });
      await set(ref(database, "tournament_data"), { sentinel: "untouched" });
    });
    await suite.test("owner can manage organizers through trusted callable", async () => {
      const response = await callable("manageOrganizer", ownerUid, "iqbalnazirsumon@gmail.com", { action: "add", email: "invitee@example.com" });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.result.status, "invitation-created");
      const management = await assertSucceeds(get(ref(owner, `${root}/organizerManagement`)));
      assert.equal(Object.values(management.val().invitations || {})[0]?.email, "invitee@example.com");
      const removal = await callable("manageOrganizer", ownerUid, "iqbalnazirsumon@gmail.com", { action: "remove", email: "invitee@example.com" });
      assert.equal(removal.status, 200, JSON.stringify(removal.body));
      const updated = await assertSucceeds(get(ref(owner, `${root}/organizerManagement`)));
      assert.equal(Object.keys(updated.val().invitations || {}).length, 0);
    });
    await suite.test("organizer can update private tournaments but cannot manage organizers", async () => {
      await assertFails(set(ref(organizer, `${root}/snapshot/private`), { revision: 2, payload: "{}" }));
      const saved = await callable("saveTournamentSnapshot", "organizer-uid", "organizer@example.com", {
        expectedRevision: 1, payload: JSON.stringify({ tournaments: { draft: model.createTournament({ id: "draft", name: "Updated" }) } })
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      await assertFails(set(ref(organizer, `${root}/organizerManagement/organizers/stranger-uid/active`), true));
      const response = await callable("manageOrganizer", "organizer-uid", "organizer@example.com", { action: "add", email: "stranger@example.com" });
      assert.equal(response.status, 403, JSON.stringify(response.body));
    });
    await suite.test("unauthorized and anonymous users cannot access private data", async () => {
      for (const database of [stranger, visitor]) {
        await assertFails(get(ref(database, `${root}/snapshot/private`)));
        await assertFails(get(ref(database, `${root}/organizerManagement`)));
        await assertFails(set(ref(database, `${root}/snapshot/private`), { revision: 3 }));
      }
      assert.equal((await callable("listOrganizers", null, null, {})).status, 401);
    });
    await suite.test("public reads contain only published projection", async () => {
      const snapshot = await assertSucceeds(get(ref(visitor, `${root}/snapshot/public/tournaments`)));
      assert.equal(snapshot.val(), null);
      await assertFails(get(ref(visitor, `${root}/snapshot`)));
    });
    await suite.test("organizers cannot write public projections or delete the snapshot", async () => {
      await assertFails(set(ref(organizer, `${root}/snapshot/public/tournaments/arbitrary`), { id: "arbitrary", status: "published" }));
      await assertFails(set(ref(organizer, `${root}/snapshot/public/tournaments/invalid`), { secret: true }));
      await assertFails(remove(ref(organizer, `${root}/snapshot`)));
      await assertFails(remove(ref(organizer, `${root}/snapshot/private`)));
    });
    await suite.test("invalid schema and stale revisions are rejected", async () => {
      await assertFails(set(ref(organizer, `${root}/snapshot/private`), {
        revision: 2, payload: "{}"
      }));
      await assertFails(set(ref(organizer, `${root}/snapshot/private`), {
        revision: 3, payload: 42
      }));
      await assertFails(set(ref(organizer, `${root}/snapshot/private`), {
        revision: 3, payload: "{}", unexpected: true
      }));
    });
    await suite.test("cloud repositories synchronize revisions and reject stale edits and duplicate imports", async () => {
      const first = repositories.createCloudRepository(await cloudTransport(owner, ownerUid, "iqbalnazirsumon@gmail.com"));
      const second = repositories.createCloudRepository(await cloudTransport(organizer, "organizer-uid", "organizer@example.com"));
      const firstStore = await first.load();
      const secondStore = await second.load();
      let notify;
      const remoteChange = new Promise((resolve) => { notify = resolve; });
      const unsubscribe = second.subscribe(notify, (error) => { throw error; });
      firstStore.tournaments.draft.name = "First device";
      await first.save(firstStore);
      const change = await Promise.race([remoteChange, new Promise((_, reject) => setTimeout(() => reject(new Error("No remote update")), 5000))]);
      assert.equal(change.revision, 3);
      secondStore.tournaments.draft.name = "Stale device";
      await assert.rejects(second.save(secondStore), /changed on another device/);
      const latest = await second.load();
      assert.equal(latest.tournaments.draft.name, "First device");
      await assert.rejects(second.mergeLocal(firstStore), /matching tournament IDs/);
      const imported = { tournaments: { local: model.createTournament({ id: "local", name: "Local" }) } };
      await second.mergeLocal(imported);
      const record = (await get(ref(owner, `${root}/snapshot/private`))).val();
      assert.deepEqual(Object.keys(JSON.parse(record.payload).tournaments).sort(), ["draft", "local"]);
      unsubscribe();
    });
    await suite.test("callable validates payloads and atomically publishes sanitized data", async () => {
      const record = (await get(ref(owner, `${root}/snapshot/private`))).val();
      const store = JSON.parse(record.payload);
      const tournament = store.tournaments.draft;
      tournament.status = "published";
      tournament.description = "private description";
      tournament.secret = "private marker";
      const request = { expectedRevision: record.revision, payload: JSON.stringify(store) };
      assert.equal((await callable("saveTournamentSnapshot", "stranger-uid", "stranger@example.com", request)).status, 403);
      assert.equal((await callable("saveTournamentSnapshot", ownerUid, "iqbalnazirsumon@gmail.com", { ...request, payload: "{}" })).status, 400);
      assert.equal((await callable("saveTournamentSnapshot", "organizer-uid", "organizer@example.com", request)).status, 200);
      const projection = (await get(ref(visitor, `${root}/snapshot/public/tournaments`))).val();
      assert.equal(projection.draft.name, tournament.name);
      assert.equal(JSON.stringify(projection).includes("private marker"), false);
      assert.equal(JSON.stringify(projection).includes("private description"), false);
      tournament.status = "draft";
      assert.equal((await callable("saveTournamentSnapshot", ownerUid, "iqbalnazirsumon@gmail.com", {
        expectedRevision: record.revision + 1, payload: JSON.stringify(store)
      })).status, 200);
      assert.equal((await get(ref(visitor, `${root}/snapshot/public/tournaments`))).val(), null);
    });
    await suite.test("legacy data is not accessible or changed", async () => {
      await assertFails(get(ref(owner, "tournament_data")));
      await assertFails(set(ref(owner, "tournament_data/sentinel"), "modified"));
      await environment.withSecurityRulesDisabled(async (context) => {
        assert.equal((await get(ref(context.database(), "tournament_data/sentinel"))).val(), "untouched");
      });
    });
  } finally {
    await environment.cleanup();
  }
});