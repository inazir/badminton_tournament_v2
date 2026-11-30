"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { ref, get, set, remove } = require("firebase/database");

test("proposed rules isolate legacy, private, and public data", { timeout: 60000 }, async () => {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-badminton-v2");
  assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, "127.0.0.1:19000");
  const environment = await initializeTestEnvironment({
    projectId: "demo-badminton-v2",
    database: {
      host: "127.0.0.1",
      port: 19000,
      rules: fs.readFileSync(path.join(__dirname, "..", "database.rules.v2.proposed.do-not-deploy.json"), "utf8")
    }
  });
  const identity = { email_verified: true, firebase: { sign_in_provider: "google.com" } };
  const owner = environment.authenticatedContext("K86SZX6L9lQn9Ezzh8y4BwUiiFb2", identity).database();
  const organizer = environment.authenticatedContext("organizer-uid", identity).database();
  const stranger = environment.authenticatedContext("stranger-uid", identity).database();
  const visitor = environment.unauthenticatedContext().database();
  const root = "badminton_app_v2";
  try {
    await environment.clearDatabase();
    await environment.withSecurityRulesDisabled(async (context) => {
      const database = context.database();
      await set(ref(database, "tournament_data"), { sentinel: "untouched" });
      await set(ref(database, root), {
        organizerManagement: { organizers: { "organizer-uid": { active: true } } },
        snapshot: {
          private: { revision: 1, payload: "{}" },
          public: { tournaments: { published: { name: "Demo" } } }
        }
      });
    });
    for (const database of [visitor, stranger, organizer, owner]) {
      await assertFails(get(ref(database, "tournament_data")));
      await assertFails(remove(ref(database, "tournament_data")));
      await assertFails(set(ref(database, `${root}/snapshot/public/tournaments/published`), { name: "Changed" }));
      await assertFails(remove(ref(database, `${root}/snapshot`)));
      await assertFails(remove(ref(database, `${root}/snapshot/private`)));
    }
    for (const database of [visitor, stranger]) {
      await assertFails(get(ref(database, `${root}/snapshot/private`)));
      await assertFails(get(ref(database, `${root}/organizerManagement`)));
    }
    await assertFails(get(ref(organizer, `${root}/organizerManagement`)));
    await assertFails(set(ref(organizer, `${root}/organizerManagement/organizers/stranger-uid/active`), true));
    await assertSucceeds(get(ref(owner, `${root}/organizerManagement`)));
    await assertSucceeds(get(ref(visitor, `${root}/snapshot/public/tournaments`)));
    await assertFails(get(ref(visitor, `${root}/snapshot`)));
    await assertFails(set(ref(organizer, `${root}/snapshot/private`), { revision: 2, payload: "{}" }));
    await assertFails(set(ref(owner, `${root}/snapshot/private`), { revision: 2, payload: "{}" }));
    await environment.withSecurityRulesDisabled(async (context) => {
      assert.equal((await get(ref(context.database(), "tournament_data/sentinel"))).val(), "untouched");
    });
  } finally {
    await environment.cleanup();
  }
});