"use strict";

const DEMO_PROJECT = "demo-badminton-v2";
const PRODUCTION_PROJECT = "badminton-tournament-77d65";
const PRODUCTION_DATABASE_URL = "https://badminton-tournament-77d65-default-rtdb.europe-west1.firebasedatabase.app";

function adminOptions(env, applicationDefault) {
  if (env.FUNCTIONS_EMULATOR === "true") {
    if (env.GCLOUD_PROJECT !== DEMO_PROJECT
        || env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:19099"
        || env.FIREBASE_DATABASE_EMULATOR_HOST !== "127.0.0.1:19000") {
      throw new Error("Firebase emulator Functions require the demo project and local Auth and Database emulators.");
    }
    return {
      projectId: DEMO_PROJECT,
      databaseURL: `http://127.0.0.1:19000?ns=${DEMO_PROJECT}`
    };
  }

  if (env.FUNCTIONS_EMULATOR || env.FIREBASE_AUTH_EMULATOR_HOST || env.FIREBASE_DATABASE_EMULATOR_HOST) {
    throw new Error("Firebase emulator host variables are not allowed in production Functions.");
  }
  if (env.GCLOUD_PROJECT !== PRODUCTION_PROJECT || typeof applicationDefault !== "function") {
    throw new Error("Firebase Functions require the configured production project and default service credentials.");
  }

  return {
    projectId: PRODUCTION_PROJECT,
    databaseURL: PRODUCTION_DATABASE_URL,
    credential: applicationDefault()
  };
}

module.exports = { adminOptions, DEMO_PROJECT, PRODUCTION_PROJECT, PRODUCTION_DATABASE_URL };