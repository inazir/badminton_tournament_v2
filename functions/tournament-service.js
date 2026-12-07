"use strict";

const { validateStore } = require("./v2-storage");
const model = require("./v2-model");
const { OrganizerServiceError, PRIMARY_OWNER_EMAIL, PRIMARY_OWNER_UID } = require("./organizer-service");

function publicTournament(tournament) {
  return {
    id: tournament.id,
    name: tournament.name,
    status: "published",
    startDate: tournament.startDate,
    endDate: tournament.endDate,
    categories: Object.values(tournament.categories).map((category) => {
      const entries = category.type === "singles" ? category.participants : category.teams;
      const names = Object.fromEntries(Object.values(entries).map((entry) => [entry.id, entry.name]));
      const playoffMatches = Object.values(category.playoffs?.matches || {});
      const finalMatch = playoffMatches.reduce((latest, match) =>
        !latest || match.round > latest.round ? match : latest, null);
      const championId = finalMatch
        ? model.getPlayoffWinner(category.playoffs, finalMatch)
        : model.getLeagueResult(category).championId;
      return {
        name: category.name,
        type: category.type,
        champion: names[championId] || "",
        groups: Object.values(category.groups).map((group) => ({
          name: group.name,
          standings: model.calculateStandings(category, group).map((entry) => ({
            name: entry.name, played: entry.played, wins: entry.wins, losses: entry.losses,
            draws: entry.draws, matchPoints: entry.matchPoints,
            gameDifference: entry.gameDifference, pointDifference: entry.pointDifference
          }))
        })),
        matches: Object.values(category.matches).map((match) => ({
          stage: "group",
          group: category.groups[match.groupId]?.name || "",
          round: match.round,
          leg: match.leg,
          first: names[match.t1] || "",
          second: names[match.t2] || "",
          time: match.time || "",
          court: match.court || "",
          games: match.games.map((game) => ({ first: game.s1, second: game.s2 }))
        })).concat(playoffMatches.map((match) => ({
          stage: "playoff",
          title: match.title,
          round: match.round,
          first: names[model.resolvePlayoffParticipant(category.playoffs, match.t1)] || "",
          second: names[model.resolvePlayoffParticipant(category.playoffs, match.t2)] || "",
          time: match.time || "",
          court: match.court || "",
          games: match.games.map((game) => ({ first: game.s1, second: game.s2 }))
        })))
      };
    })
  };
}

function createTournamentService({ database }) {
  async function saveSnapshot(request) {
    const auth = request && request.auth;
    const token = auth && auth.token;
    if (!auth || !auth.uid) throw new OrganizerServiceError("unauthenticated", "Sign in first.");
    if (!token || token.email_verified !== true || token.firebase?.sign_in_provider !== "google.com") {
      throw new OrganizerServiceError("permission-denied", "A verified Google sign-in is required.");
    }
    const { expectedRevision, payload } = request.data || {};
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || typeof payload !== "string") {
      throw new OrganizerServiceError("invalid-argument", "Invalid snapshot or revision.");
    }
    let store;
    try {
      store = JSON.parse(payload);
      validateStore(store);
    } catch (error) {
      throw new OrganizerServiceError("invalid-argument", "Invalid tournament data.");
    }
    const published = Object.fromEntries(Object.values(store.tournaments)
      .filter((tournament) => tournament.status === "published")
      .map((tournament) => [tournament.id, publicTournament(tournament)]));
    const owner = auth.uid === PRIMARY_OWNER_UID && typeof token.email === "string"
      && token.email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
    let denied = false;
    let conflict = false;
    const root = database.ref("badminton_app_v2");
    await root.once("value");
    const result = await root.transaction((current) => {
      const data = current || {};
      denied = !owner && data.organizerManagement?.organizers?.[auth.uid]?.active !== true;
      if (denied) return current;
      const revision = data.snapshot?.private?.revision || 0;
      conflict = revision !== expectedRevision;
      if (conflict) return current;
      data.snapshot = data.snapshot || {};
      data.snapshot.private = { revision: revision + 1, payload };
      data.snapshot.public = { tournaments: published };
      return data;
    });
    if (denied) throw new OrganizerServiceError("permission-denied", "Organizer access is required.");
    if (conflict) throw new OrganizerServiceError("aborted", "Cloud data changed on another device. Reload before retrying.");
    if (!result.committed) throw new OrganizerServiceError("aborted", "Cloud save was not committed.");
    return { revision: expectedRevision + 1 };
  }
  return { saveSnapshot };
}

module.exports = { createTournamentService, publicTournament };