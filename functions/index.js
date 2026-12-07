"use strict";

const admin = require("firebase-admin");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { createOrganizerService, OrganizerServiceError, PRIMARY_OWNER_UID } = require("./organizer-service");
const { adminOptions } = require("./firebase-environment");
const { createTournamentService } = require("./tournament-service");
const { createScorerService } = require("./scorer-service");

const region = "europe-west1";
admin.initializeApp(adminOptions(process.env, admin.credential.applicationDefault));

function callable(handler) {
  return onCall({ region }, async (request) => {
    try {
      const organizerService = createOrganizerService({
        auth: admin.auth(),
        database: admin.database(),
        primaryOwnerUid: PRIMARY_OWNER_UID
      });
      return await handler(request, organizerService);
    } catch (error) {
      if (error instanceof OrganizerServiceError) {
        throw new HttpsError(error.code, error.message);
      }
      console.error("Organizer callable failed.", error);
      throw new HttpsError("internal", "Organizer request failed.");
    }
  });
}

exports.getOrganizerAccess = callable((request, service) => service.getAccess(request));
exports.listOrganizers = callable((request, service) => service.listOrganizers(request));
exports.manageOrganizer = callable((request, service) => service.manageOrganizer(request));
exports.claimOrganizerInvitation = callable((request, service) => service.claimInvitation(request));
exports.saveTournamentSnapshot = callable((request) => createTournamentService({ database: admin.database() }).saveSnapshot(request));
exports.inviteScorer = callable((request, service) => service.inviteScorer(request));
exports.claimScorerInvitation = callable((request, service) => service.claimScorerInvitation(request));
exports.requestScorerAccess = callable((request, service) => service.requestScorerAccess(request));
exports.listScorerAccess = callable((request, service) => service.listScorerAccess(request));
exports.reviewScorerRequest = callable((request, service) => service.reviewScorerRequest(request));
exports.revokeScorer = callable((request, service) => service.revokeScorer(request));
exports.getAssignedTournaments = callable((request, service) =>
  createScorerService({ database: admin.database(), organizerService: service }).getAssignedTournaments(request));
exports.submitMatchScore = callable((request, service) =>
  createScorerService({ database: admin.database(), organizerService: service }).submitMatchScore(request));
