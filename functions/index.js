"use strict";

const admin = require("firebase-admin");
const { defineString } = require("firebase-functions/params");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { createOrganizerService, OrganizerServiceError } = require("./organizer-service");

const primaryOwnerUid = defineString("PRIMARY_OWNER_UID");
const region = "europe-west1";
const databaseURL = "https://badminton-tournament-77d65-default-rtdb.europe-west1.firebasedatabase.app";

admin.initializeApp({
  projectId: "badminton-tournament-77d65",
  databaseURL
});

function callable(handler) {
  return onCall({ region }, async (request) => {
    try {
      const organizerService = createOrganizerService({
        auth: admin.auth(),
        database: admin.database(),
        primaryOwnerUid: primaryOwnerUid.value()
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
