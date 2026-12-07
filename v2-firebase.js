(function () {
  const sdkBase = "https://www.gstatic.com/firebasejs/11.10.0";

  function getMissingAuthenticationConfiguration(config) {
    const missing = [];
    if (!config || !config.firebase) return ["firebase"];
    ["apiKey", "authDomain", "projectId", "appId"].forEach((key) => {
      if (typeof config.firebase[key] !== "string" || !config.firebase[key].trim()) {
        missing.push(`firebase.${key}`);
      }
    });
    return missing;
  }

  function getMissingConfiguration(config) {
    const missing = getMissingAuthenticationConfiguration(config);
    if (!config || !config.firebase) return missing;
    ["databaseURL"].forEach((key) => {
      if (typeof config.firebase[key] !== "string" || !config.firebase[key].trim()) {
        missing.push(`firebase.${key}`);
      }
    });
    if (typeof config.primaryOwnerUid !== "string" || !config.primaryOwnerUid.trim()) {
      missing.push("primaryOwnerUid");
    }
    return missing;
  }

  async function loadAuthenticationSdk() {
    const [appSdk, authSdk] = await Promise.all([
      import(`${sdkBase}/firebase-app.js`),
      import(`${sdkBase}/firebase-auth.js`)
    ]);
    return { appSdk, authSdk };
  }

  async function loadOrganizerSdk() {
    const [{ appSdk, authSdk }, functionsSdk, databaseSdk] = await Promise.all([
      loadAuthenticationSdk(),
      import(`${sdkBase}/firebase-functions.js`),
      import(`${sdkBase}/firebase-database.js`)
    ]);
    return { appSdk, authSdk, functionsSdk, databaseSdk };
  }

  async function initializeAuthenticationOnly(config, loadSdk = loadAuthenticationSdk) {
    if (!config || config.enabled !== true || config.authBootstrapEnabled !== true) {
      throw new Error("Authentication-only bootstrap mode is not enabled.");
    }
    const missing = getMissingAuthenticationConfiguration(config);
    if (missing.length) {
      throw new Error(`Firebase configuration is incomplete: ${missing.join(", ")}.`);
    }
    if (config.emulators && (config.firebase.projectId !== "demo-badminton-v2"
        || config.firebase.databaseURL !== "http://127.0.0.1:19000?ns=demo-badminton-v2")) {
      throw new Error("Firebase emulators require the isolated demo project.");
    }

    const { appSdk, authSdk } = await loadSdk();
    const app = appSdk.initializeApp(config.firebase, "badminton-tournament-v2");
    const auth = authSdk.getAuth(app);
    if (config.emulators) authSdk.connectAuthEmulator(auth, "http://127.0.0.1:19099", { disableWarnings: true });

    return Object.freeze({
      onAuthStateChanged(callback, onError) {
        return authSdk.onAuthStateChanged(auth, callback, onError);
      },
      async signIn() {
        const provider = new authSdk.GoogleAuthProvider();
        return authSdk.signInWithPopup(auth, provider);
      },
      async signOut() {
        return authSdk.signOut(auth);
      },
      get currentUser() {
        return auth.currentUser;
      }
    });
  }

  async function initializeOrganizerAuthorization(config, loadSdk = loadOrganizerSdk) {
    if (!config || config.enabled !== true || config.organizerAuthorizationEnabled !== true) {
      throw new Error("Organizer authorization is not enabled.");
    }
    const missing = getMissingConfiguration(config);
    if (missing.length || !config.functionsRegion) {
      throw new Error("Firebase organizer configuration is incomplete.");
    }
    const sdk = await loadSdk();
    let app;
    const authClient = await initializeAuthenticationOnly(config, async () => ({
      appSdk: { initializeApp(firebaseConfig, name) {
        app = sdk.appSdk.initializeApp(firebaseConfig, name);
        return app;
      } },
      authSdk: sdk.authSdk
    }));
    const functions = sdk.functionsSdk.getFunctions(app, config.functionsRegion);
    if (config.emulators) sdk.functionsSdk.connectFunctionsEmulator(functions, "127.0.0.1", 15001);
    const call = (name, data) => sdk.functionsSdk.httpsCallable(functions, name)(data)
      .then((result) => result.data);
    let cloudTransport = null;
    return Object.freeze({
      ...authClient,
      get currentUser() { return authClient.currentUser; },
      getAccess: () => call("getOrganizerAccess"),
      listOrganizers: () => call("listOrganizers"),
      manageOrganizer: (action, email) => call("manageOrganizer", { action, email }),
      claimInvitation: () => call("claimOrganizerInvitation"),
      inviteScorer: (email, tournamentIds) => call("inviteScorer", { email, tournamentIds }),
      claimScorerInvitation: () => call("claimScorerInvitation"),
      requestScorerAccess: () => call("requestScorerAccess"),
      listScorerAccess: () => call("listScorerAccess"),
      reviewScorerRequest: (action, uid, tournamentIds) =>
        call("reviewScorerRequest", { action, uid, tournamentIds }),
      revokeScorer: (uid) => call("revokeScorer", { uid }),
      getAssignedTournaments: () => call("getAssignedTournaments"),
      submitMatchScore: (score) => call("submitMatchScore", score),
      createCloudTransport() {
        if (cloudTransport) return cloudTransport;
        const sdkDatabase = sdk.databaseSdk;
        const database = sdkDatabase.getDatabase(app);
        if (config.emulators) sdkDatabase.connectDatabaseEmulator(database, "127.0.0.1", 19000);
        const snapshot = sdkDatabase.ref(database, "badminton_app_v2/snapshot/private");
        cloudTransport = Object.freeze({
          async read() { return (await sdkDatabase.get(snapshot)).val(); },
          async write(expected, next) {
            try {
              await call("saveTournamentSnapshot", { expectedRevision: expected, payload: next.payload });
              return true;
            } catch (error) {
              if (error.code === "functions/aborted") return false;
              throw error;
            }
          },
          subscribe(onChange, onError) {
            return sdkDatabase.onValue(snapshot, (value) => onChange(value.val()), onError);
          }
        });
        return cloudTransport;
      }
    });
  }

  window.TournamentFirebase = Object.freeze({
    initializeAuthenticationOnly,
    initializeOrganizerAuthorization,
    getMissingAuthenticationConfiguration,
    getMissingConfiguration
  });
})();
