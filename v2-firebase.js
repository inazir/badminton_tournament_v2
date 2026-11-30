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

  async function initializeAuthenticationOnly(config, loadSdk = loadAuthenticationSdk) {
    if (!config || config.authBootstrapEnabled !== true || config.enabled === true) {
      throw new Error("Authentication-only bootstrap mode is not enabled.");
    }
    const missing = getMissingAuthenticationConfiguration(config);
    if (missing.length) {
      throw new Error(`Firebase configuration is incomplete: ${missing.join(", ")}.`);
    }

    const { appSdk, authSdk } = await loadSdk();
    const app = appSdk.initializeApp(config.firebase, "badminton-tournament-v2");
    const auth = authSdk.getAuth(app);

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

  window.TournamentFirebase = Object.freeze({
    initializeAuthenticationOnly,
    getMissingAuthenticationConfiguration,
    getMissingConfiguration
  });
})();
