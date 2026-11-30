"use strict";

const DEMO_PROJECT = "demo-badminton-v2";

function adminOptions(env) {
  if (env.FUNCTIONS_EMULATOR !== "true"
      || env.GCLOUD_PROJECT !== DEMO_PROJECT
      || env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:19099"
      || env.FIREBASE_DATABASE_EMULATOR_HOST !== "127.0.0.1:19000") {
    throw new Error("Firebase Functions require the demo project and local Auth, Database, and Functions emulators.");
  }
  return {
    projectId: DEMO_PROJECT,
    databaseURL: `http://127.0.0.1:19000?ns=${DEMO_PROJECT}`
  };
}

module.exports = { adminOptions, DEMO_PROJECT };