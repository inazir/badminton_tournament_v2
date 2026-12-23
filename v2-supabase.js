(function () {
  function getMissingConfiguration(config) {
    const missing = [];
    if (!config || typeof config.url !== "string" || !config.url.trim()) missing.push("url");
    if (!config || typeof config.anonKey !== "string" || !config.anonKey.trim()) missing.push("anonKey");
    return missing;
  }

  function normalizeUser(user) {
    if (!user) return null;
    return {
      uid: user.id,
      email: user.email || "",
      emailVerified: Boolean(user.email_confirmed_at),
      providerData: (user.app_metadata?.providers || []).map((providerId) => ({ providerId }))
    };
  }

  async function initializeOrganizerAuthorization(config, createClient = window.supabase?.createClient) {
    const missing = getMissingConfiguration(config);
    if (missing.length) throw new Error(`Supabase configuration is incomplete: ${missing.join(", ")}.`);
    if (!createClient) throw new Error("Supabase JavaScript client did not load.");

    const client = createClient(config.url, config.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    let currentUser = normalizeUser(sessionData.session?.user);

    function classifyError(error) {
      if (!error) return { kind: "unknown" };
      const code = error.code;
      if (code === "40001") return { kind: "revision-conflict", code: "functions/aborted" };
      if (code === "PGRST301" || code === "401" || code === "auth/expired" || code === "auth/invalid-token") {
        return { kind: "auth", code };
      }
      if (code === "42501" || code === "permission-denied") {
        return { kind: "permission", code };
      }
      if (code === "PGRST204" || code === "PGRST202") {
        return { kind: "schema", code };
      }
      const message = String(error.message || "").toLowerCase();
      if (
        code === "ETIMEDOUT" ||
        code === "ENOTFOUND" ||
        code === "ECONNREFUSED" ||
        error instanceof TypeError ||
        message.includes("failed to fetch") ||
        message.includes("network error") ||
        message.includes("timeout") ||
        message.includes("aborted")
      ) {
        return { kind: "network", code };
      }
      return { kind: "unknown", code };
    }

    async function rpc(name, args) {
      const { data, error } = await client.rpc(name, args);
      if (error) {
        const failure = new Error(error.message);
        const classification = classifyError(error);
        failure.code = classification.code;
        failure.category = classification.kind;
        throw failure;
      }
      return data;
    }

    let cloudTransport;
    return Object.freeze({
      get currentUser() { return currentUser; },
      onAuthStateChanged(callback, onError) {
        const { data } = client.auth.onAuthStateChange((_event, session) => {
          currentUser = normalizeUser(session?.user);
          callback(currentUser);
        });
        return () => data.subscription.unsubscribe();
      },
      async signIn() {
        const { error } = await client.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: `${window.location.origin}${window.location.pathname}` }
        });
        if (error) throw error;
      },
      async signOut() {
        const { error } = await client.auth.signOut();
        if (error) throw error;
      },
      getAccess: () => rpc("get_access"),
      listOrganizers: () => rpc("list_organizers"),
      manageOrganizer: (action, email) => rpc("manage_organizer", { p_action: action, p_email: email }),
      claimInvitation: () => rpc("claim_organizer_invitation"),
      inviteScorer: (email, tournamentIds) =>
        rpc("invite_scorer", { p_email: email, p_tournament_ids: tournamentIds }),
      claimScorerInvitation: () => rpc("claim_scorer_invitation"),
      requestScorerAccess: () => rpc("request_scorer_access"),
      listScorerAccess: () => rpc("list_scorer_access"),
      reviewScorerRequest: (action, uid, tournamentIds) =>
        rpc("review_scorer_request", { p_action: action, p_user_id: uid, p_tournament_ids: tournamentIds }),
      revokeScorer: (uid) => rpc("revoke_scorer", { p_user_id: uid }),
      getAssignedTournaments: () => rpc("get_assigned_tournaments"),
      subscribeScorerUpdates(onChange, onError) {
        const channel = client.channel("assigned-tournament-updates")
          .on("postgres_changes", {
            event: "INSERT",
            schema: "public",
            table: "tournament_events"
          }, onChange)
          .subscribe((status, error) => {
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              onError(error || new Error(`Realtime subscription failed: ${status}.`));
            }
          });
        return () => client.removeChannel(channel);
      },
      subscribeAccessRevocation(onRevoked, onError) {
        const channel = client.channel(`scorer-access-${currentUser.uid}`)
          .on("postgres_changes", {
            event: "INSERT",
            schema: "public",
            table: "scorer_access_events",
            filter: `user_id=eq.${currentUser.uid}`
          }, onRevoked)
          .subscribe((status, error) => {
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              onError(error || new Error(`Realtime subscription failed: ${status}.`));
            }
          });
        return () => client.removeChannel(channel);
      },
      submitMatchScore: (score) => rpc("submit_match_score", {
        p_expected_revision: score.expectedRevision,
        p_tournament_id: score.tournamentId,
        p_category_id: score.categoryId,
        p_match_id: score.matchId,
        p_stage: score.stage,
        p_games: score.games
      }),
      createCloudTransport() {
        if (cloudTransport) return cloudTransport;
        cloudTransport = Object.freeze({
          async read() {
            const snapshot = await rpc("load_tournament_store");
            return snapshot && snapshot.revision > 0
              ? { revision: snapshot.revision, payload: JSON.stringify(snapshot.store) }
              : null;
          },
          async write(expectedRevision, next) {
            try {
              const result = await rpc("save_tournament_store", {
                p_expected_revision: expectedRevision,
                p_store: JSON.parse(next.payload)
              });
              return result && result.store ? result : true;
            } catch (error) {
              if (error.code === "functions/aborted") return false;
              throw error;
            }
          },
          subscribe(onChange, onError) {
            const channel = client.channel("tournament-store-changes")
              .on("postgres_changes", {
                event: "INSERT",
                schema: "public",
                table: "tournament_events"
              }, async () => {
                try { onChange(await cloudTransport.read()); } catch (error) { onError(error); }
              })
              .subscribe((status, error) => {
                if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                  onError(error || new Error(`Realtime subscription failed: ${status}.`));
                }
              });
            return () => client.removeChannel(channel);
          }
        });
        return cloudTransport;
      }
    });
  }

  window.TournamentSupabase = Object.freeze({
    initializeOrganizerAuthorization,
    getMissingConfiguration
  });
})();
