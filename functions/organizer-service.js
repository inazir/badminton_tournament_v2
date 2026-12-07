"use strict";

const crypto = require("node:crypto");
const { validateStore } = require("./v2-storage");

const PRIMARY_OWNER_EMAIL = "iqbalnazirsumon@gmail.com";
const PRIMARY_OWNER_UID = "K86SZX6L9lQn9Ezzh8y4BwUiiFb2";
const V2_ROOT_PATH = "badminton_app_v2";
const MANAGEMENT_PATH = "badminton_app_v2/organizerManagement";
const SCORER_MANAGEMENT_PATH = "badminton_app_v2/scorerManagement";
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

function transactionData(current, initial) {
  if (current && typeof current === "object" && Object.keys(current).length) return current;
  return initial ? JSON.parse(JSON.stringify(initial)) : {};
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

  function getScorerManagementRef() {
    return database.ref(SCORER_MANAGEMENT_PATH);
  }

  async function getTournamentIds(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100
        || ids.some((id) => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
        || new Set(ids).size !== ids.length) {
      throw new OrganizerServiceError("invalid-argument", "Choose one or more valid tournaments.");
    }
    const snapshot = await database.ref("badminton_app_v2/snapshot/private/payload").once("value");
    let store;
    try {
      store = JSON.parse(snapshot.val());
      validateStore(store);
    } catch {
      throw new OrganizerServiceError("failed-precondition", "Cloud tournament data is unavailable.");
    }
    if (ids.some((id) => !Object.prototype.hasOwnProperty.call(store.tournaments, id))) {
      throw new OrganizerServiceError("invalid-argument", "Choose existing tournaments only.");
    }
    return Object.fromEntries(ids.map((id) => [id, true]));
  }

  async function requireOrganizer(request) {
    const access = await getAccess(request);
    if (!["primary-owner", "organizer"].includes(access.role)) {
      throw new OrganizerServiceError("permission-denied", "Organizer access is required.");
    }
    return { uid: request.auth.uid, email: normalizeEmail(request.auth.token.email) };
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
    const scorerSnapshot = await getScorerManagementRef().child(`scorers/${caller.uid}`).once("value");
    const scorer = scorerSnapshot.val();
    if (scorer?.active === true) {
      return {
        role: "scorer",
        email: caller.email,
        tournamentIds: Object.keys(scorer.tournaments || {}).filter((id) => scorer.tournaments[id] === true)
      };
    }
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
    const rootRef = database.ref(V2_ROOT_PATH);
    let initialData = (await rootRef.once("value")).val();
    const transaction = await rootRef.transaction((current) => {
      ownerMatch = false;
      const data = transactionData(current, initialData);
      initialData = null;
      data.organizerManagement = data.organizerManagement || {};
      const management = data.organizerManagement;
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
      return data;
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
    const rootRef = database.ref(V2_ROOT_PATH);
    let claimOutcome = "not-claimed";
    let initialData = (await rootRef.once("value")).val();
    const transaction = await rootRef.transaction((current) => {
      claimOutcome = "not-claimed";
      const data = transactionData(current, initialData);
      initialData = null;
      data.organizerManagement = data.organizerManagement || {};
      const management = data.organizerManagement;
      if (!management.invitations || !management.invitations[invitationId]) return;
      const invitation = management.invitations[invitationId];
      if (invitation.email !== caller.email) return;
      const expiresAt = Date.parse(invitation.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= now()) {
        delete management.invitations[invitationId];
        claimOutcome = "expired";
        return data;
      }

      management.organizers = management.organizers || {};
      management.organizers[caller.uid] = {
        email: caller.email,
        active: true,
        addedAt: new Date(now()).toISOString(),
        addedBy: invitation.invitedBy
      };
      delete management.invitations[invitationId];
      claimOutcome = "claimed";
      return data;
    });

    if (!transaction.committed) return { claimed: false };
    if (claimOutcome === "expired") return { claimed: false, expired: true };
    if (claimOutcome !== "claimed") return { claimed: false };
    return { claimed: true, email: caller.email };
  }

  async function inviteScorer(request) {
    const owner = await requireOrganizer(request);
    const email = normalizeEmail(request.data && request.data.email);
    if (email === PRIMARY_OWNER_EMAIL) {
      throw new OrganizerServiceError("failed-precondition", "The Primary Owner cannot be assigned as a scorer.");
    }
    const tournaments = await getTournamentIds(request.data && request.data.tournamentIds);
    const invitationId = emailKey(email);
    const rootRef = getScorerManagementRef();
    let initialData = (await rootRef.once("value")).val();
    let failure = null;
    const createdAt = new Date(now()).toISOString();
    const invitation = {
      email,
      tournaments,
      createdAt,
      expiresAt: new Date(now() + INVITATION_TTL_MS).toISOString(),
      invitedBy: owner.uid
    };
    const transaction = await rootRef.transaction((current) => {
      failure = null;
      const data = transactionData(current, initialData);
      initialData = null;
      const activeScorer = Object.values(data.scorers || {}).some((scorer) =>
        scorer?.active === true && typeof scorer.email === "string"
        && scorer.email.trim().toLowerCase() === email
      );
      if (activeScorer) {
        failure = "active-scorer";
        return;
      }
      const existing = data.invitations && data.invitations[invitationId];
      if (existing?.email === email && Date.parse(existing.expiresAt) > now()) {
        failure = "pending-invitation";
        return;
      }
      data.invitations = data.invitations || {};
      data.invitations[invitationId] = invitation;
      return data;
    });
    if (failure === "active-scorer") {
      throw new OrganizerServiceError("already-exists", "This email already has scorer access.");
    }
    if (failure === "pending-invitation") {
      throw new OrganizerServiceError("already-exists", "A scorer invitation is already pending for this email.");
    }
    if (!transaction.committed) {
      throw new OrganizerServiceError("aborted", "Scorer invitation could not be saved.");
    }
    return { status: "invitation-created", email };
  }

  async function claimScorerInvitation(request) {
    const caller = requireGoogleCaller(request);
    requireConfiguredOwner();
    const access = await getAccess(request);
    if (access.role === "primary-owner" || access.role === "organizer") {
      throw new OrganizerServiceError("failed-precondition", "Organizer accounts cannot accept scorer invitations.");
    }
    const invitationId = emailKey(caller.email);
    const rootRef = getScorerManagementRef();
    let initialData = (await rootRef.once("value")).val();
    const pendingInvitation = initialData?.invitations?.[invitationId];
    if (!pendingInvitation || pendingInvitation.email !== caller.email) return { claimed: false };
    let outcome = "not-claimed";
    const transaction = await rootRef.transaction((current) => {
      outcome = "not-claimed";
      const data = transactionData(current, initialData);
      initialData = null;
      const invitation = data.invitations && data.invitations[invitationId];
      if (!invitation || invitation.email !== caller.email) return;
      const expiresAt = Date.parse(invitation.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= now()) {
        delete data.invitations[invitationId];
        outcome = "expired";
        return data;
      }
      const existing = data.scorers && data.scorers[caller.uid];
      if (existing?.active === true) {
        outcome = "already-active";
        return;
      }
      if (Object.entries(data.scorers || {}).some(([uid, scorer]) =>
        uid !== caller.uid && scorer?.active === true && scorer.email === caller.email
      )) {
        outcome = "already-active";
        return;
      }
      data.scorers = data.scorers || {};
      data.scorers[caller.uid] = {
        email: caller.email,
        active: true,
        tournaments: invitation.tournaments,
        addedAt: new Date(now()).toISOString(),
        addedBy: invitation.invitedBy
      };
      delete data.invitations[invitationId];
      outcome = "claimed";
      return data;
    });
    if (outcome === "expired") return { claimed: false, expired: true };
    if (outcome === "already-active") return { claimed: false, alreadyActive: true };
    if (!transaction.committed) return { claimed: false };
    return { claimed: outcome === "claimed", email: caller.email };
  }

  async function requestScorerAccess(request) {
    const caller = requireGoogleCaller(request);
    requireConfiguredOwner();
    const access = await getAccess(request);
    if (access.role !== "visitor") {
      throw new OrganizerServiceError("failed-precondition", "This account already has tournament access.");
    }
    const rootRef = database.ref(V2_ROOT_PATH);
    let alreadyPending = false;
    let initialData = (await rootRef.once("value")).val();
    const transaction = await rootRef.transaction((current) => {
      alreadyPending = false;
      const data = transactionData(current, initialData);
      initialData = null;
      data.scorerManagement = data.scorerManagement || {};
      data.scorerManagement.requests = data.scorerManagement.requests || {};
      const pending = data.scorerManagement.requests[caller.uid];
      if (pending?.status === "pending") {
        alreadyPending = true;
        return;
      }
      data.scorerManagement.requests[caller.uid] = {
        uid: caller.uid,
        email: caller.email,
        status: "pending",
        requestedAt: new Date(now()).toISOString()
      };
      return data;
    });
    if (alreadyPending) {
      throw new OrganizerServiceError("already-exists", "A scorer access request is already pending.");
    }
    if (!transaction.committed) {
      throw new OrganizerServiceError("aborted", "Scorer access request could not be saved.");
    }
    return { status: "pending" };
  }

  async function listScorerAccess(request) {
    await requireOrganizer(request);
    const snapshot = await getScorerManagementRef().once("value");
    const data = snapshot.val() || {};
    return {
      scorers: Object.entries(data.scorers || {})
        .filter(([, scorer]) => scorer?.active === true)
        .map(([uid, scorer]) => ({
          uid,
          email: scorer.email,
          tournamentIds: Object.keys(scorer.tournaments || {}).filter((id) => scorer.tournaments[id] === true)
        })),
      invitations: Object.entries(data.invitations || {}).map(([, invitation]) => ({
        email: invitation.email,
        tournamentIds: Object.keys(invitation.tournaments || {}).filter((id) => invitation.tournaments[id] === true),
        expiresAt: invitation.expiresAt
      })),
      requests: Object.values(data.requests || {}).filter((item) => item?.status === "pending")
    };
  }

  async function reviewScorerRequest(request) {
    const reviewer = await requireOrganizer(request);
    const { action, uid } = request.data || {};
    if (!["approve", "reject"].includes(action) || typeof uid !== "string") {
      throw new OrganizerServiceError("invalid-argument", "Choose a pending scorer request and an action.");
    }
    const tournaments = action === "approve"
      ? await getTournamentIds(request.data.tournamentIds)
      : null;
    let failure = null;
    const rootRef = database.ref(V2_ROOT_PATH);
    let initialData = (await rootRef.once("value")).val();
    const transaction = await rootRef.transaction((current) => {
      failure = null;
      const data = transactionData(current, initialData);
      initialData = null;
      data.scorerManagement = data.scorerManagement || {};
      const management = data.scorerManagement;
      const pending = management.requests?.[uid];
      if (!pending || pending.status !== "pending") {
        failure = "not-found";
        return;
      }
      management.scorers = management.scorers || {};
      if (action === "approve") {
        if (management.scorers[uid]?.active === true) {
          failure = "already-exists";
          return;
        }
        management.scorers[uid] = {
          email: pending.email,
          active: true,
          tournaments,
          addedAt: new Date(now()).toISOString(),
          addedBy: reviewer.uid
        };
      }
      pending.status = action === "approve" ? "approved" : "rejected";
      pending.reviewedAt = new Date(now()).toISOString();
      pending.reviewedBy = reviewer.uid;
      return data;
    });
    if (failure === "not-found") {
      throw new OrganizerServiceError("not-found", "Pending scorer request was not found.");
    }
    if (failure === "already-exists") {
      throw new OrganizerServiceError("already-exists", "This account already has scorer access.");
    }
    if (!transaction.committed) {
      throw new OrganizerServiceError("aborted", "Scorer request could not be reviewed.");
    }
    return { status: action === "approve" ? "scorer-approved" : "request-rejected" };
  }

  async function revokeScorer(request) {
    const reviewer = await requireOrganizer(request);
    const { uid } = request.data || {};
    if (typeof uid !== "string" || !uid) {
      throw new OrganizerServiceError("invalid-argument", "Choose a scorer to revoke.");
    }
    let found = false;
    const rootRef = getScorerManagementRef();
    let initialData = (await rootRef.once("value")).val();
    const transaction = await rootRef.transaction((current) => {
      found = false;
      const data = transactionData(current, initialData);
      initialData = null;
      const scorer = data.scorers && data.scorers[uid];
      if (!scorer || scorer.active !== true) return;
      scorer.active = false;
      scorer.revokedAt = new Date(now()).toISOString();
      scorer.revokedBy = reviewer.uid;
      if (typeof scorer.email === "string") {
        const invitationId = emailKey(scorer.email.trim().toLowerCase());
        if (data.invitations) delete data.invitations[invitationId];
      }
      found = true;
      return data;
    });
    if (!found) throw new OrganizerServiceError("not-found", "Active scorer was not found.");
    if (!transaction.committed) throw new OrganizerServiceError("aborted", "Scorer access could not be revoked.");
    return { status: "scorer-revoked" };
  }

  return Object.freeze({
    getAccess,
    listOrganizers,
    manageOrganizer,
    claimInvitation,
    inviteScorer,
    claimScorerInvitation,
    requestScorerAccess,
    listScorerAccess,
    reviewScorerRequest,
    revokeScorer
  });
}

module.exports = {
  INVITATION_TTL_MS,
  MANAGEMENT_PATH,
  SCORER_MANAGEMENT_PATH,
  OrganizerServiceError,
  PRIMARY_OWNER_EMAIL,
  PRIMARY_OWNER_UID,
  createOrganizerService,
  emailKey,
  normalizeEmail
};
