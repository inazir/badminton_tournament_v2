"use strict";

const { validateStore } = require("./v2-storage");
const model = require("./v2-model");
const { OrganizerServiceError } = require("./organizer-service");
const { publicTournament } = require("./tournament-service");

const ROOT_PATH = "badminton_app_v2";

function isCompleteResult(result) {
  return result.valid && (result.winnerIndex !== null || result.isDraw);
}

function scorerTournament(tournament, submittedByUid) {
  return {
    id: tournament.id,
    name: tournament.name,
    categories: Object.values(tournament.categories).map((category) => {
      const entries = category.type === "singles" ? category.participants : category.teams;
      const names = Object.fromEntries(Object.values(entries).map((entry) => [entry.id, entry.name]));
      const playoffMatches = category.playoffs?.matches || {};
      function projectMatch(match, stage) {
        const firstId = stage === "group"
          ? match.t1
          : model.resolvePlayoffParticipant(category.playoffs, match.t1);
        const secondId = stage === "group"
          ? match.t2
          : model.resolvePlayoffParticipant(category.playoffs, match.t2);
        const scoring = stage === "playoff"
          ? category.playoffs.scoring || category.scoring
          : category.scoring;
        const result = model.getMatchResult(match, scoring);
        return {
          id: match.id,
          stage,
          group: stage === "group"
            ? (model.isFixedLeagueCategory(category) ? "League" : category.groups[match.groupId]?.name || "")
            : "",
          title: match.title || "",
          round: match.round,
          leg: match.leg,
          first: names[firstId] || "",
          second: names[secondId] || "",
          time: match.time || "",
          court: match.court || "",
          games: match.games,
          status: match.status || result.status || "scheduled",
          resultType: match.resultType || result.resultType || null,
          officialScore: match.officialScore === true,
          scoring: model.scoringForMatch(match, scoring),
          complete: isCompleteResult(result),
          submittedByMe: match.scoreSubmittedBy === submittedByUid,
          submittedAt: match.scoreSubmittedBy === submittedByUid ? match.scoreSubmittedAt || "" : ""
        };
      }
      return {
        id: category.id,
        name: category.name,
        format: category.format || "group-round-robin",
        matches: Object.values(category.matches).map((match) => projectMatch(match, "group"))
          .concat(Object.values(playoffMatches).map((match) => projectMatch(match, "playoff")))
      };
    })
  };
}

function parseStore(payload) {
  try {
    const store = JSON.parse(payload);
    validateStore(store);
    return store;
  } catch {
    throw new OrganizerServiceError("failed-precondition", "Cloud tournament data is invalid.");
  }
}

function transactionData(current, initial) {
  if (current && typeof current === "object" && Object.keys(current).length) return current;
  return initial ? JSON.parse(JSON.stringify(initial)) : {};
}

function createScorerService({ database, organizerService, now = () => Date.now() }) {
  async function requireAssignedScorer(request, tournamentId) {
    const access = await organizerService.getAccess(request);
    if (access.role !== "scorer" || !access.tournamentIds.includes(tournamentId)) {
      throw new OrganizerServiceError("permission-denied", "Assigned scorer access is required.");
    }
    return access;
  }

  async function getAssignedTournaments(request) {
    const access = await organizerService.getAccess(request);
    if (access.role !== "scorer") {
      throw new OrganizerServiceError("permission-denied", "Scorer access is required.");
    }
    const snapshot = await database.ref(`${ROOT_PATH}/snapshot/private`).once("value");
    const record = snapshot.val();
    if (!record) return { revision: 0, tournaments: {} };
    const store = parseStore(record.payload);
    const tournaments = Object.fromEntries(access.tournamentIds
      .filter((id) => store.tournaments[id])
      .map((id) => [id, scorerTournament(store.tournaments[id], request.auth.uid)]));
    return { revision: record.revision, tournaments };
  }

  async function submitMatchScore(request) {
    const auth = request && request.auth;
    const data = request && request.data || {};
    if (!auth || !auth.uid) throw new OrganizerServiceError("unauthenticated", "Sign in first.");
    const { expectedRevision, tournamentId, categoryId, matchId, stage, games } = data;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0
        || ![tournamentId, categoryId, matchId].every((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id))
        || !["group", "playoff"].includes(stage) || !Array.isArray(games)) {
      throw new OrganizerServiceError("invalid-argument", "Invalid score submission.");
    }
    const access = await requireAssignedScorer(request, tournamentId);
    let failure = null;
    let committedRevision = null;
    let alreadyApplied = false;
    const submittedAt = new Date(now()).toISOString();
    const root = database.ref(ROOT_PATH);
    let initialData = (await root.once("value")).val();
    const transaction = await root.transaction((current) => {
      failure = null;
      committedRevision = null;
      alreadyApplied = false;
      const dataRoot = transactionData(current, initialData);
      initialData = null;
      const scorer = dataRoot.scorerManagement?.scorers?.[auth.uid];
      if (scorer?.active !== true || scorer.tournaments?.[tournamentId] !== true) {
        failure = "permission-denied";
        return;
      }
      const privateSnapshot = dataRoot.snapshot?.private;
      const revision = privateSnapshot?.revision || 0;
      const store = parseStore(privateSnapshot?.payload || JSON.stringify({ tournaments: {} }));
      const tournament = store.tournaments[tournamentId];
      const category = tournament?.categories?.[categoryId];
      const match = stage === "group"
        ? category?.matches?.[matchId]
        : category?.playoffs?.matches?.[matchId];
      if (!category || !match) {
        failure = "not-found";
        return;
      }
      if (stage === "playoff") {
        const first = model.resolvePlayoffParticipant(category.playoffs, match.t1);
        const second = model.resolvePlayoffParticipant(category.playoffs, match.t2);
        if (!first || !second || first === second) {
          failure = "failed-precondition";
          return;
        }
      }
      const scoring = stage === "playoff"
        ? category.playoffs.scoring || category.scoring
        : category.scoring;
      const score = model.validateMatchGames(games, model.scoringForMatch(match, scoring));
      if (!isCompleteResult(score)) {
        failure = "invalid-argument";
        return;
      }
      const existingResult = model.getMatchResult(match, scoring);
      if (["suspended", "cancelled"].includes(match.status)) {
        failure = "failed-precondition";
        return;
      }
      if (isCompleteResult(existingResult)) {
        if (match.scoreSubmittedBy === auth.uid
            && JSON.stringify(match.games) === JSON.stringify(score.games)) {
          alreadyApplied = true;
          committedRevision = revision;
          return;
        }
        failure = "failed-precondition";
        return;
      }
      if (revision !== expectedRevision) {
        failure = "aborted";
        return;
      }

      match.games = score.games;
      match.legacySingleGame = false;
      if (stage === "group" && match.status !== undefined) {
        match.status = "completed";
        match.resultType = "win";
        match.officialScore = true;
        delete match.retainedPartialScore;
      }
      match.scoreSubmittedBy = auth.uid;
      match.scoreSubmittedAt = submittedAt;
      try {
        validateStore(store);
      } catch {
        failure = "invalid-argument";
        return;
      }
      const published = Object.fromEntries(Object.values(store.tournaments)
        .filter((item) => item.status === "published")
        .map((item) => [item.id, publicTournament(item)]));
      dataRoot.snapshot.private = { revision: revision + 1, payload: JSON.stringify(store) };
      dataRoot.snapshot.public = { tournaments: published };
      committedRevision = revision + 1;
      return dataRoot;
    });
    if (failure === "permission-denied") {
      throw new OrganizerServiceError("permission-denied", "Assigned scorer access is required.");
    }
    if (failure === "not-found") {
      throw new OrganizerServiceError("not-found", "Assigned match was not found.");
    }
    if (failure === "failed-precondition") {
      throw new OrganizerServiceError("failed-precondition", "Match is not available for scorer submission.");
    }
    if (failure === "invalid-argument") {
      throw new OrganizerServiceError("invalid-argument", "Enter a valid completed match score.");
    }
    if (failure === "aborted") {
      throw new OrganizerServiceError("aborted", "Cloud data changed on another device. Reload before retrying.");
    }
    if (alreadyApplied) return { revision: committedRevision, alreadyApplied: true };
    if (!transaction.committed) {
      throw new OrganizerServiceError("aborted", "Score submission was not committed.");
    }
    return { revision: committedRevision, alreadyApplied: false };
  }

  return Object.freeze({ getAssignedTournaments, submitMatchScore });
}

module.exports = { createScorerService, scorerTournament };
