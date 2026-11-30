"use strict";

const crypto = require("node:crypto");

const PRIMARY_OWNER_EMAIL = "iqbalnazirsumon@gmail.com";
const PRIMARY_OWNER_UID = "K86SZX6L9lQn9Ezzh8y4BwUiiFb2";
const MANAGEMENT_PATH = "badminton_app_v2/organizerManagement";
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

class OrganizerServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "OrganizerServiceError";
    this.code = code;
  }
}

function normalizeEmail(email) {
  if (typeof email !== "string") {
    throw new OrganizerServiceError("invalid-argument", "Enter a valid Google account email.");
  }
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new OrganizerServiceError("invalid-argument", "Enter a valid Google account email.");
  }
  return normalized;
}

function emailKey(email) {
  return crypto.createHash("sha256").update(email, "utf8").digest("hex");
}

function isGoogleIdentity(token) {
  return Boolean(
    token
    && token.email_verified === true
    && typeof token.email === "string"
    && token.firebase
    && token.firebase.sign_in_provider === "google.com"
  );
}

function isVerifiedGoogleUser(user, expectedEmail) {
  return Boolean(
    user
    && user.emailVerified === true
    && typeof user.email === "string"
    && normalizeEmail(user.email) === expectedEmail
    && Array.isArray(user.providerData)
    && user.providerData.some((provider) => provider.providerId === "google.com")
  );
}

function createOrganizerService({ auth, database, primaryOwnerUid, now = () => Date.now() }) {
  function requireConfiguredOwner() {
    if (typeof primaryOwnerUid !== "string" || !primaryOwnerUid.trim()) {
      throw new OrganizerServiceError(
        "failed-precondition",
        "Primary Owner Firebase UID is not configured. Organizer management is disabled."
      );
    }
  }

  function requireGoogleCaller(request) {
    if (!request || !request.auth || !request.auth.uid) {
      throw new OrganizerServiceError("unauthenticated", "Sign in with the designated Google account.");
    }
    if (!isGoogleIdentity(request.auth.token)) {
      throw new OrganizerServiceError("permission-denied", "A verified Google sign-in is required.");
    }
    return {
      uid: request.auth.uid,
      email: normalizeEmail(request.auth.token.email)
    };
  }

  function requirePrimaryOwner(request) {
    requireConfiguredOwner();
    const caller = requireGoogleCaller(request);
    if (caller.uid !== primaryOwnerUid || caller.email !== PRIMARY_OWNER_EMAIL) {
      throw new OrganizerServiceError("permission-denied", "Only the Primary Owner can manage organizers.");
    }
    return caller;
  }

  function getManagementRef() {
    return database.ref(MANAGEMENT_PATH);
  }

  async function getAccess(request) {
    if (!request || !request.auth || !request.auth.uid) return { role: "visitor" };
    const caller = requireGoogleCaller(request);
    requireConfiguredOwner();
    if (caller.uid === primaryOwnerUid && caller.email === PRIMARY_OWNER_EMAIL) {
      return { role: "primary-owner", email: caller.email };
    }
    const organizerSnapshot = await getManagementRef()
      .child(`organizers/${caller.uid}/active`)
      .once("value");
    if (organizerSnapshot.val() === true) return { role: "organizer", email: caller.email };
    return { role: "visitor", email: caller.email };
  }

  async function listOrganizers(request) {
    requirePrimaryOwner(request);
    const snapshot = await getManagementRef().once("value");
    const management = snapshot.val() || {};
    const organizers = Object.entries(management.organizers || {})
      .filter(([uid, organizer]) => uid !== primaryOwnerUid && organizer && organizer.active === true)
      .map(([uid, organizer]) => ({
        uid,
        email: organizer.email,
        addedAt: organizer.addedAt
      }))
      .sort((left, right) => left.email.localeCompare(right.email));
    const invitations = Object.entries(management.invitations || {})
      .map(([, invitation]) => ({
        email: invitation.email,
        createdAt: invitation.createdAt,
        expiresAt: invitation.expiresAt
      }))
      .sort((left, right) => left.email.localeCompare(right.email));
    return { organizers, invitations };
  }

  async function manageOrganizer(request) {
    const owner = requirePrimaryOwner(request);
    const { action } = request.data || {};
    const email = normalizeEmail(request.data && request.data.email);
    if (!["add", "remove"].includes(action)) {
      throw new OrganizerServiceError("invalid-argument", "Choose add or remove.");
    }
    if (email === PRIMARY_OWNER_EMAIL) {
      throw new OrganizerServiceError("failed-precondition", "The Primary Owner cannot be removed or changed.");
    }

    const invitationId = emailKey(email);
    if (action === "add") {
      let user;
      try {
        user = await auth.getUserByEmail(email);
      } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }

      if (!user) {
        const createdAt = new Date(now()).toISOString();
        await getManagementRef().child(`invitations/${invitationId}`).set({
          email,
          createdAt,
          expiresAt: new Date(now() + INVITATION_TTL_MS).toISOString(),
          invitedBy: owner.uid
        });
        return { status: "invitation-created", email };
      }
      if (user.uid === primaryOwnerUid) {
        throw new OrganizerServiceError("failed-precondition", "The Primary Owner cannot be changed.");
      }
      if (!isVerifiedGoogleUser(user, email)) {
        throw new OrganizerServiceError(
          "failed-precondition",
          "This account must have a verified Google sign-in before it can be an organizer."
        );
      }

      const addedAt = new Date(now()).toISOString();
      await getManagementRef().update({
        [`organizers/${user.uid}`]: {
          email,
          active: true,
          addedAt,
          addedBy: owner.uid
        },
        [`invitations/${invitationId}`]: null
      });
      return { status: "organizer-added", email };
    }

    let ownerMatch = false;
    const transaction = await getManagementRef().transaction((current) => {
      const management = current || {};
      const organizers = Object.entries(management.organizers || {}).filter(([, organizer]) =>
        organizer && typeof organizer.email === "string" && organizer.email.trim().toLowerCase() === email
      );
      ownerMatch = organizers.some(([uid]) => uid === primaryOwnerUid);
      if (ownerMatch) return;
      if (management.invitations) delete management.invitations[invitationId];
      organizers.forEach(([, organizer]) => {
        organizer.active = false;
        organizer.removedAt = new Date(now()).toISOString();
        organizer.removedBy = owner.uid;
      });
      return management;
    });
    if (ownerMatch) {
      throw new OrganizerServiceError("failed-precondition", "The Primary Owner cannot be removed or changed.");
    }
    if (!transaction.committed) {
      throw new OrganizerServiceError("aborted", "Organizer removal could not be completed.");
    }
    return { status: "organizer-removed", email };
  }

  async function claimInvitation(request) {
    const caller = requireGoogleCaller(request);
    requireConfiguredOwner();
    if (caller.email === PRIMARY_OWNER_EMAIL || caller.uid === primaryOwnerUid) {
      return { claimed: false };
    }
    const user = await auth.getUser(caller.uid);
    if (!isVerifiedGoogleUser(user, caller.email)) {
      throw new OrganizerServiceError("permission-denied", "A verified Google account is required.");
    }

    const invitationId = emailKey(caller.email);
    const managementRef = getManagementRef();
    let claimOutcome = "not-claimed";
    const transaction = await managementRef.transaction((current) => {
      if (!current || !current.invitations || !current.invitations[invitationId]) return;
      const invitation = current.invitations[invitationId];
      if (invitation.email !== caller.email) return;
      const expiresAt = Date.parse(invitation.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= now()) {
        delete current.invitations[invitationId];
        claimOutcome = "expired";
        return current;
      }

      current.organizers = current.organizers || {};
      current.organizers[caller.uid] = {
        email: caller.email,
        active: true,
        addedAt: new Date(now()).toISOString(),
        addedBy: invitation.invitedBy
      };
      delete current.invitations[invitationId];
      claimOutcome = "claimed";
      return current;
    });

    if (!transaction.committed) return { claimed: false };
    if (claimOutcome === "expired") return { claimed: false, expired: true };
    if (claimOutcome !== "claimed") return { claimed: false };
    return { claimed: true, email: caller.email };
  }

  return Object.freeze({ getAccess, listOrganizers, manageOrganizer, claimInvitation });
}

module.exports = {
  INVITATION_TTL_MS,
  MANAGEMENT_PATH,
  OrganizerServiceError,
  PRIMARY_OWNER_EMAIL,
  PRIMARY_OWNER_UID,
  createOrganizerService,
  emailKey,
  normalizeEmail
};
