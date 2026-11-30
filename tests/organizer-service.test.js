"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { adminOptions } = require("../functions/firebase-environment");
const {
  MANAGEMENT_PATH,
  PRIMARY_OWNER_EMAIL,
  PRIMARY_OWNER_UID,
  createOrganizerService,
  emailKey
} = require("../functions/organizer-service");

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

test("emulator Functions require the demo project and both loopback services", () => {
  const env = {
    FUNCTIONS_EMULATOR: "true",
    GCLOUD_PROJECT: "demo-badminton-v2",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:19099",
    FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1:19000"
  };
  assert.equal(adminOptions(env).projectId, "demo-badminton-v2");
  assert.equal(adminOptions(env).databaseURL, "http://127.0.0.1:19000?ns=demo-badminton-v2");
  for (const change of [
    { GCLOUD_PROJECT: "wrong-project" },
    { FIREBASE_AUTH_EMULATOR_HOST: "" },
    { FIREBASE_DATABASE_EMULATOR_HOST: "other:9000" },
    { FUNCTIONS_EMULATOR: "false" }
  ]) assert.throws(() => adminOptions({ ...env, ...change }), /emulator/i);
  assert.throws(() => adminOptions({}), /emulator/i);
  assert.throws(() => adminOptions({ GCLOUD_PROJECT: "unrelated-project" }), /emulator/i);
});

function createMemoryDatabase(initial = {}) {
  const data = clone(initial);
  function get(pathParts) {
    return pathParts.reduce((value, part) => value && value[part], data);
  }
  function set(pathParts, value) {
    let node = data;
    pathParts.slice(0, -1).forEach((part) => {
      node[part] = node[part] || {};
      node = node[part];
    });
    const key = pathParts[pathParts.length - 1];
    if (value === null) delete node[key];
    else node[key] = clone(value);
  }
  function reference(pathValue) {
    const parts = pathValue ? pathValue.split("/") : [];
    return {
      child(childPath) {
        return reference([pathValue, childPath].filter(Boolean).join("/"));
      },
      async once() {
        return { val: () => clone(get(parts)) };
      },
      async set(value) {
        set(parts, value);
      },
      async update(updates) {
        Object.entries(updates).forEach(([relativePath, value]) => {
          set(parts.concat(relativePath.split("/")), value);
        });
      },
      async transaction(update) {
        const next = update(clone(get(parts)));
        if (next === undefined) return { committed: false, snapshot: { val: () => clone(get(parts)) } };
        set(parts, next);
        return { committed: true, snapshot: { val: () => clone(next) } };
      }
    };
  }
  return { data, ref: reference };
}

const ownerRequest = {
  auth: {
    uid: PRIMARY_OWNER_UID,
    token: {
      email: PRIMARY_OWNER_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: "google.com" }
    }
  }
};

function organizerRequest(uid, email) {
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

function user(uid, email, providerId = "google.com", emailVerified = true) {
  return {
    uid,
    email,
    emailVerified,
    providerData: [{ providerId }]
  };
}

function createService(options = {}) {
  const database = options.database || createMemoryDatabase();
  const users = options.users || [];
  const auth = {
    async getUserByEmail(email) {
      const found = users.find((candidate) => candidate.email.toLowerCase() === email.toLowerCase());
      if (!found) {
        const error = new Error("User not found");
        error.code = "auth/user-not-found";
        throw error;
      }
      return found;
    },
    async getUser(uid) {
      const found = users.find((candidate) => candidate.uid === uid);
      if (!found) throw new Error("Unknown user");
      return found;
    }
  };
  return {
    database,
    service: createOrganizerService({
      auth,
      database,
      primaryOwnerUid: options.primaryOwnerUid === undefined ? PRIMARY_OWNER_UID : options.primaryOwnerUid,
      now: () => options.now || Date.parse("2027-01-01T00:00:00.000Z")
    })
  };
}

test("server-derived access distinguishes owner, active organizer, and visitor", async () => {
  const database = createMemoryDatabase({
    badminton_app_v2: {
      organizerManagement: {
        organizers: {
          "organizer-uid": { email: "organizer@example.com", active: true },
          "removed-uid": { email: "removed@example.com", active: false }
        }
      }
    }
  });
  const { service } = createService({ database });

  assert.equal((await service.getAccess(ownerRequest)).role, "primary-owner");
  assert.equal((await service.getAccess(organizerRequest("organizer-uid", "organizer@example.com"))).role, "organizer");
  assert.equal((await service.getAccess(organizerRequest("removed-uid", "removed@example.com"))).role, "visitor");
  assert.equal((await service.getAccess(organizerRequest("other-uid", PRIMARY_OWNER_EMAIL))).role, "visitor");
  assert.equal((await service.getAccess({})).role, "visitor");
});

test("only the Primary Owner manages organizers and the owner is immutable", async () => {
  const { service } = createService({ database: createMemoryDatabase({
    badminton_app_v2: { organizerManagement: { organizers: { "organizer-uid": { active: true } } } }
  }) });
  const organizer = organizerRequest("organizer-uid", "organizer@example.com");

  for (const caller of [organizer, organizerRequest("visitor-uid", "visitor@example.com")]) {
    await assert.rejects(service.listOrganizers(caller), (error) => error.code === "permission-denied");
    for (const action of ["add", "remove"]) {
      await assert.rejects(
        service.manageOrganizer({ ...caller, data: { action, email: "new@example.com" } }),
        (error) => error.code === "permission-denied"
      );
    }
  }
  await assert.rejects(service.listOrganizers({}), (error) => error.code === "unauthenticated");
  for (const action of ["add", "remove"]) {
    await assert.rejects(
      service.manageOrganizer({ ...ownerRequest, data: { action, email: PRIMARY_OWNER_EMAIL } }),
      (error) => error.code === "failed-precondition"
    );
  }
});

test("owner identity cannot be claimed as an organizer", async () => {
  const { service } = createService();
  assert.deepEqual(await service.claimInvitation(ownerRequest), { claimed: false });
  assert.deepEqual(await service.claimInvitation(organizerRequest(PRIMARY_OWNER_UID, "other@example.com")), { claimed: false });
  assert.deepEqual(await service.claimInvitation(organizerRequest("different-uid", PRIMARY_OWNER_EMAIL)), { claimed: false });
});

test("verified existing Google accounts can be added and removed", async () => {
  const database = createMemoryDatabase();
  const users = [user("organizer-uid", "organizer@example.com")];
  const { service } = createService({ database, users });

  assert.deepEqual(
    await service.manageOrganizer({
      ...ownerRequest,
      data: { action: "add", email: " Organizer@Example.com " }
    }),
    { status: "organizer-added", email: "organizer@example.com" }
  );
  assert.equal(
    database.data.badminton_app_v2.organizerManagement.organizers["organizer-uid"].active,
    true
  );
  await service.manageOrganizer({
    ...ownerRequest,
    data: { action: "remove", email: "organizer@example.com" }
  });
  assert.equal(
    database.data.badminton_app_v2.organizerManagement.organizers["organizer-uid"].active,
    false
  );
});

test("unregistered emails receive a one-time invitation that only verified matching Google users can claim", async () => {
  const database = createMemoryDatabase();
  const users = [];
  const { service } = createService({ database, users });

  assert.deepEqual(
    await service.manageOrganizer({
      ...ownerRequest,
      data: { action: "add", email: "invitee@example.com" }
    }),
    { status: "invitation-created", email: "invitee@example.com" }
  );
  users.push(user("invitee-uid", "invitee@example.com"));
  assert.deepEqual(
    await service.claimInvitation(organizerRequest("invitee-uid", "invitee@example.com")),
    { claimed: true, email: "invitee@example.com" }
  );
  assert.equal(
    database.data.badminton_app_v2.organizerManagement.organizers["invitee-uid"].active,
    true
  );
  assert.equal(
    database.data.badminton_app_v2.organizerManagement.invitations[emailKey("invitee@example.com")],
    undefined
  );
});

test("removal revokes registry entries even when the Auth email changes or the account disappears", async () => {
  const database = createMemoryDatabase({
    badminton_app_v2: { organizerManagement: {
      organizers: {
        "old-uid": { email: "organizer@example.com", active: true },
        "second-uid": { email: "Organizer@Example.com", active: true }
      },
      invitations: { [emailKey("organizer@example.com")]: { email: "organizer@example.com" } }
    } }
  });
  const { service } = createService({ database, users: [user("old-uid", "changed@example.com")] });
  await service.manageOrganizer({ ...ownerRequest, data: { action: "remove", email: "organizer@example.com" } });
  const management = database.data.badminton_app_v2.organizerManagement;
  assert.equal(management.organizers["old-uid"].active, false);
  assert.equal(management.organizers["second-uid"].active, false);
  assert.equal(management.invitations[emailKey("organizer@example.com")], undefined);
  assert.equal((await service.getAccess(organizerRequest("old-uid", "changed@example.com"))).role, "visitor");
});

test("invalid identity, unverified accounts, and missing owner configuration fail closed", async () => {
  const users = [user("unverified-uid", "unverified@example.com", "google.com", false)];
  const { service } = createService({ users });

  await assert.rejects(
    service.manageOrganizer({
      ...ownerRequest,
      data: { action: "add", email: "unverified@example.com" }
    }),
    (error) => error.code === "failed-precondition"
  );
  await assert.rejects(
    service.getAccess({
      auth: {
        uid: "password-uid",
        token: {
          email: "somebody@example.com",
          email_verified: true,
          firebase: { sign_in_provider: "password" }
        }
      }
    }),
    (error) => error.code === "permission-denied"
  );
  const unconfigured = createService({ primaryOwnerUid: "" }).service;
  await assert.rejects(
    unconfigured.getAccess(ownerRequest),
    (error) => error.code === "failed-precondition"
  );
  await assert.rejects(
    unconfigured.manageOrganizer({
      ...ownerRequest,
      data: { action: "add", email: "new@example.com" }
    }),
    (error) => error.code === "failed-precondition"
  );
});

test("organizer registry operations stay outside legacy tournament_data", async () => {
  const { database, service } = createService();
  await service.manageOrganizer({
    ...ownerRequest,
    data: { action: "add", email: "new@example.com" }
  });

  assert.equal(MANAGEMENT_PATH, "badminton_app_v2/organizerManagement");
  assert.equal(database.data.tournament_data, undefined);
  assert.ok(database.data.badminton_app_v2.organizerManagement.invitations[emailKey("new@example.com")]);
});

test("Realtime Database draft scopes public reads and denies client role writes", () => {
  const rulesPath = path.join(__dirname, "..", "database.rules.v2.draft.do-not-deploy.json");
  const draft = JSON.parse(fs.readFileSync(rulesPath, "utf8"));
  const v2 = draft.rules.badminton_app_v2;
  assert.equal(v2.organizerManagement[".write"], false);
  assert.equal(v2.snapshot.public.tournaments[".read"], true);
  assert.match(v2.snapshot[".read"], /organizerManagement\/organizers/);
  assert.equal(v2.snapshot[".write"], undefined);
  assert.equal(v2.snapshot.public[".write"], undefined);
  assert.equal(v2.snapshot.private[".write"], false);
  assert.ok(v2.organizerManagement[".read"].includes(PRIMARY_OWNER_UID));
});

test("authentication bootstrap initializes only Auth without requiring owner identity or privileged services", async () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "firebase-config.js"), "utf8"), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "v2-firebase.js"), "utf8"), context);
  const config = context.window.V2_FIREBASE_CONFIG;

  assert.equal(config.enabled, false);
  assert.equal(config.authBootstrapEnabled, false);
  await assert.rejects(
    context.window.TournamentFirebase.initializeAuthenticationOnly(config, async () => {
      throw new Error("SDK must not load by default.");
    }),
    /Authentication-only bootstrap mode is not enabled/
  );
  assert.equal(config.firebase.apiKey, "demo-key");
  assert.equal(config.firebase.authDomain, "demo-badminton-v2.firebaseapp.com");
  assert.equal(
    JSON.stringify(context.window.TournamentFirebase.getMissingAuthenticationConfiguration(config)),
    JSON.stringify([])
  );
  assert.equal(
    JSON.stringify(context.window.TournamentFirebase.getMissingConfiguration(config)),
    JSON.stringify([])
  );
  const fakeApp = { name: "test-app" };
  const fakeAuth = { currentUser: null };
  const fakeProvider = {};
  const calls = [];
  class GoogleAuthProvider {
    constructor() {
      calls.push("google-provider");
    }
  }
  const client = await context.window.TournamentFirebase.initializeAuthenticationOnly(
    { ...config, authBootstrapEnabled: true },
    async () => ({
      appSdk: {
        initializeApp(receivedConfig, appName) {
          assert.equal(receivedConfig, config.firebase);
          assert.equal(appName, "badminton-tournament-v2");
          calls.push("initialize-app");
          return fakeApp;
        }
      },
      authSdk: {
        getAuth(app) {
          assert.equal(app, fakeApp);
          calls.push("get-auth");
          return fakeAuth;
        },
        GoogleAuthProvider,
        signInWithPopup(auth, provider) {
          assert.equal(auth, fakeAuth);
          assert.ok(provider instanceof GoogleAuthProvider);
          calls.push("sign-in");
          return Promise.resolve({ user: { uid: "test-uid" } });
        },
        signOut(auth) {
          assert.equal(auth, fakeAuth);
          calls.push("sign-out");
          return Promise.resolve();
        },
        onAuthStateChanged(auth, callback) {
          assert.equal(auth, fakeAuth);
          calls.push("observe-auth");
          return () => {};
        }
      }
    })
  );
  assert.deepEqual(
    Object.keys(client).sort(),
    ["currentUser", "onAuthStateChanged", "signIn", "signOut"].sort()
  );
  assert.equal((await client.signIn()).user.uid, "test-uid");
  await client.signOut();
  client.onAuthStateChanged(() => {});
  assert.deepEqual(calls, [
    "initialize-app",
    "get-auth",
    "google-provider",
    "sign-in",
    "sign-out",
    "observe-auth"
  ]);
  await assert.rejects(
    context.window.TournamentFirebase.initializeAuthenticationOnly(
      { ...config, enabled: true },
      async () => {
        throw new Error("SDK should not load in privileged mode.");
      }
    ),
    /Authentication-only bootstrap mode is not enabled/
  );
  assert.equal(config.organizerAuthorizationEnabled, false);
  await assert.rejects(
    context.window.TournamentFirebase.initializeOrganizerAuthorization(config),
    /Organizer authorization is not enabled/
  );
});

test("organizer adapter invokes trusted regional callables only when explicitly enabled", async () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "firebase-config.js"), "utf8"), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "v2-firebase.js"), "utf8"), context);
  const config = { ...context.window.V2_FIREBASE_CONFIG, authBootstrapEnabled: true, organizerAuthorizationEnabled: true };
  const calls = [];
  const app = {};
  const auth = { currentUser: { uid: "user" } };
  const client = await context.window.TournamentFirebase.initializeOrganizerAuthorization(config, async () => ({
    appSdk: { initializeApp: () => app },
    authSdk: { getAuth: () => auth },
    functionsSdk: {
      getFunctions(receivedApp, region) {
        assert.equal(receivedApp, app);
        assert.equal(region, "europe-west1");
        return app;
      },
      httpsCallable(receivedFunctions, name) {
        assert.equal(receivedFunctions, app);
        return async (data) => {
          calls.push({ name, data });
          return { data: { role: "visitor" } };
        };
      }
    }
  }));
  assert.equal(client.currentUser.uid, "user");
  assert.equal((await client.getAccess()).role, "visitor");
  await client.listOrganizers();
  await client.manageOrganizer("add", "person@example.com");
  await client.claimInvitation();
  assert.deepEqual(calls.map((entry) => entry.name), [
    "getOrganizerAccess", "listOrganizers", "manageOrganizer", "claimOrganizerInvitation"
  ]);
  assert.equal(calls[2].data.action, "add");
  assert.equal(calls[2].data.email, "person@example.com");
});

test("browser emulator mode connects only demo Auth and Functions endpoints", async () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "v2-firebase.js"), "utf8"), context);
  const config = {
    enabled: false, authBootstrapEnabled: true, organizerAuthorizationEnabled: true,
    emulators: true, primaryOwnerUid: PRIMARY_OWNER_UID, functionsRegion: "europe-west1",
    firebase: {
      apiKey: "demo-key", authDomain: "demo-badminton-v2.firebaseapp.com",
      projectId: "demo-badminton-v2", appId: "demo-app",
      databaseURL: "http://127.0.0.1:19000?ns=demo-badminton-v2"
    }
  };
  const calls = [];
  const sdk = {
    appSdk: { initializeApp(received) { calls.push(received.projectId); return {}; } },
    authSdk: {
      getAuth: () => ({}),
      connectAuthEmulator: (_auth, url) => calls.push(url)
    },
    functionsSdk: {
      getFunctions: () => ({}),
      connectFunctionsEmulator: (_functions, host, port) => calls.push(`${host}:${port}`)
    }
  };
  await context.window.TournamentFirebase.initializeOrganizerAuthorization(config, async () => sdk);
  assert.deepEqual(calls, ["demo-badminton-v2", "http://127.0.0.1:19099", "127.0.0.1:15001"]);
  await assert.rejects(context.window.TournamentFirebase.initializeOrganizerAuthorization({
    ...config, firebase: { ...config.firebase, projectId: "wrong-project" }
  }, async () => sdk), /isolated demo project/);
  assert.equal(calls.length, 3);
});

test("organizer controls follow server role and clear on sign-out", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "v2-app.js"), "utf8");
  const start = source.indexOf("let firebaseAuth = null;");
  const end = source.indexOf("\nfunction renderFirebaseIdentity(", start);
  assert.ok(start >= 0 && end > start);
  const elements = {};
  const context = vm.createContext({
    document: { getElementById(id) { return elements[id] ||= { addEventListener() {} }; } },
    escapeHtml: (value) => String(value),
    localRepository: {},
    updateCloudControls: () => {},
    window: { confirm: () => true }
  });
  context.v2Repository = context.localRepository;
  vm.runInContext(source.slice(start, end), context);
  let role = "organizer";
  let listCalls = 0;
  context.testClient = {
    currentUser: { uid: "test" },
    getAccess: async () => ({ role }),
    claimInvitation: async () => ({ claimed: false }),
    listOrganizers: async () => {
      listCalls += 1;
      return { organizers: [{ email: "organizer@example.com" }], invitations: [] };
    }
  };
  vm.runInContext("firebaseAuth = testClient", context);
  await context.refreshOrganizerAccess(context.testClient.currentUser);
  assert.equal(elements["organizer-management"].hidden, true);
  assert.equal(listCalls, 0);
  role = "visitor";
  await context.refreshOrganizerAccess(context.testClient.currentUser);
  assert.equal(elements["organizer-management"].hidden, true);
  role = "primary-owner";
  await context.refreshOrganizerAccess(context.testClient.currentUser);
  assert.equal(elements["organizer-management"].hidden, false);
  assert.equal(listCalls, 1);
  assert.match(elements["organizer-list"].innerHTML, /organizer@example\.com/);
  await context.refreshOrganizerAccess(null);
  assert.equal(elements["organizer-management"].hidden, true);

  let resolveAccess;
  context.testClient.getAccess = () => new Promise((resolve) => { resolveAccess = resolve; });
  const pending = context.refreshOrganizerAccess(context.testClient.currentUser);
  await context.refreshOrganizerAccess(null);
  resolveAccess({ role: "primary-owner" });
  await pending;
  assert.equal(elements["organizer-management"].hidden, true);
  assert.equal(listCalls, 1);
});
