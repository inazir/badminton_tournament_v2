"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "v2-supabase.js"), "utf8");

function createClientStub() {
  const calls = [];
  const subscriptions = [];
  let rpcResult = { revision: 2, store: { tournaments: {} } };
  let rpcError = null;
  let authCallback;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: {
        id: "supabase-user-id",
        email: "scorer@example.com",
        email_confirmed_at: "2026-01-01T00:00:00Z",
        app_metadata: { providers: ["google"] }
      } } }, error: null }),
      onAuthStateChange(callback) {
        authCallback = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      },
      signInWithOAuth: async (value) => { calls.push(["oauth", value]); return { error: null }; },
      signOut: async () => ({ error: null })
    },
    async rpc(name, args) {
      calls.push([name, args]);
      return { data: rpcResult, error: rpcError };
    },
    channel(name) {
      const channel = {
        on(_event, filter, callback) {
          subscriptions.push({ name, filter, callback });
          return this;
        },
        subscribe() { return this; }
      };
      return channel;
    },
    removeChannel() {}
  };
  return {
    client,
    calls,
    subscriptions,
    setRpcResult(value) { rpcResult = value; },
    setRpcError(value) { rpcError = value; },
    authCallback() { return authCallback; }
  };
}

function loadApi(stub) {
  const window = {
    location: { origin: "http://localhost:3000", pathname: "/index.html" },
    supabase: { createClient: () => stub.client }
  };
  vm.runInNewContext(source, { window });
  return window.TournamentSupabase;
}

test("Supabase config validation reports missing public project values", () => {
  const api = loadApi(createClientStub());
  assert.deepEqual(Array.from(api.getMissingConfiguration({ url: "", anonKey: "" })), ["url", "anonKey"]);
  assert.deepEqual(Array.from(api.getMissingConfiguration({ url: "https://x.supabase.co", anonKey: "public" })), []);
});

test("auth state restores verified Google identity after initialization", async () => {
  const stub = createClientStub();
  const api = loadApi(stub);
  const auth = await api.initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  assert.equal(auth.currentUser.uid, "supabase-user-id");
  assert.equal(auth.currentUser.emailVerified, true);
  assert.deepEqual(Array.from(auth.currentUser.providerData, (entry) => entry.providerId), ["google"]);
  let observed;
  auth.onAuthStateChanged((user) => { observed = user; });
  stub.authCallback()("INITIAL_SESSION", {
    user: {
      id: "supabase-user-id",
      email: "scorer@example.com",
      email_confirmed_at: "2026-01-01T00:00:00Z",
      app_metadata: { providers: ["google"] }
    }
  });
  assert.equal(observed.uid, "supabase-user-id");
  stub.authCallback()("SIGNED_OUT", null);
  assert.equal(auth.currentUser, null);
});

test("cloud transport uses RPC and reports revision conflicts", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  const transport = auth.createCloudTransport();
  const record = await transport.read();
  assert.equal(record.revision, 2);
  assert.equal(JSON.parse(record.payload).tournaments instanceof Object, true);
  assert.deepEqual(await transport.write(2, { payload: '{"tournaments":{}}' }), { revision: 2, store: { tournaments: {} } });
  assert.equal(stub.calls.some(([name]) => name === "save_tournament_store"), true);

  stub.setRpcError({ code: "40001", message: "revision conflict" });
  assert.equal(await transport.write(2, { payload: '{"tournaments":{}}' }), false);
});

test("Google OAuth redirect returns to the current app path", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  await auth.signIn();
  assert.equal(stub.calls[0][1].options.redirectTo, "http://localhost:3000/index.html");
});

test("Realtime listeners subscribe to tournament updates and own revocation events", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  auth.subscribeScorerUpdates(() => {}, () => {});
  auth.subscribeAccessRevocation(() => {}, () => {});
  assert.equal(stub.subscriptions[0].filter.table, "tournament_events");
  assert.equal(stub.subscriptions[1].filter.table, "scorer_access_events");
  assert.equal(stub.subscriptions[1].filter.filter, "user_id=eq.supabase-user-id");
});

test("cloud transport treats SQLSTATE 40001 as revision conflict", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  const transport = auth.createCloudTransport();
  stub.setRpcError({ code: "40001", message: "serialization failure" });
  assert.equal(await transport.write(2, { payload: "{\"tournaments\":{}}" }), false);
});

test("cloud transport treats authentication errors as not revision conflicts", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  const transport = auth.createCloudTransport();
  stub.setRpcError({ code: "PGRST301", message: "JWT expired" });
  await assert.rejects(transport.write(2, { payload: "{}" }), /JWT expired/);
});

test("cloud transport treats permission errors as not revision conflicts", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  const transport = auth.createCloudTransport();
  stub.setRpcError({ code: "42501", message: "permission denied for function save_tournament_store" });
  await assert.rejects(transport.write(2, { payload: "{}" }), /permission denied/);
});

test("cloud transport treats network errors as not revision conflicts", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  const transport = auth.createCloudTransport();
  stub.setRpcError({ code: "ECONNREFUSED", message: "connect ECONNREFUSED" });
  await assert.rejects(transport.write(2, { payload: "{}" }), /ECONNREFUSED/);
});

test("cloud transport treats PostgREST schema-cache errors as schema, not permission", async () => {
  const stub = createClientStub();
  const auth = await loadApi(stub).initializeOrganizerAuthorization({
    url: "https://x.supabase.co", anonKey: "public"
  });
  const transport = auth.createCloudTransport();
  stub.setRpcError({
    code: "PGRST204",
    message: "Could not find the 'games' column of 'matches' in the schema cache"
  });
  await assert.rejects(transport.write(2, { payload: "{}" }), (failure) => {
    assert.equal(failure.category, "schema");
    assert.notEqual(failure.category, "permission");
    assert.match(failure.message, /schema cache/);
    return true;
  });
});
