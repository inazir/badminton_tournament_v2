let v2Store = TournamentModel.createStore();
let lastPersistedStore = null;
let storageReady = false;
let localRecoveryMode = false;
let applicationReady = false;
let savingInProgress = false;
let saveQueued = false;
let selectedTournamentId = null;
let selectedCategoryId = null;
const matchDrafts = new Map();
function persistSelection(){try{localStorage.setItem("btm-selection",JSON.stringify({t:selectedTournamentId,c:selectedCategoryId}))}catch(e){}}
function restoreSelection(){try{const v=JSON.parse(localStorage.getItem("btm-selection")||"null");const t=v&&v2Store.tournaments[v.t];if(t&&t.status!=="archived"){selectedTournamentId=v.t;selectedCategoryId=t.categories[v.c]?v.c:null}}catch(e){}}
const localRepository = TournamentRepository.createLocalStorageRepository();
let v2Repository = localRepository;
let unsubscribeCloud = null;
let pendingCloudRevision = null;
let scorerWorkspace = null;
let organizerAuthVersion = 0;
let unsubscribeScorerUpdates = null;
let unsubscribeScorerRevocation = null;

function updateStorageStatus(message, hasError = false) {
  const status = document.getElementById("sync-status");
  const dot = document.querySelector(".status-dot");
  status.textContent = message;
  dot.classList.toggle("error", hasError);
}

function cloneStore(store) {
  return JSON.parse(JSON.stringify(store));
}

function markCloudStale() {
  storageReady = false;
  updateStorageStatus("Cloud data changed or access was lost. Export a backup of unsaved changes, then reload cloud or switch to local.", true);
}

function describeCloudError(error) {
  const message = error && error.message ? error.message : "Unknown cloud error.";
  if (error && error.category === "auth") return `Cloud authentication failed: ${message} Sign in again.`;
  if (error && error.category === "permission") return `Cloud access was denied: ${message}`;
  if (error && error.category === "schema") return `Cloud schema mismatch: ${message} Reload after the database is updated.`;
  if (error && error.category === "network") return `Cloud connection failed: ${message} Retry when the network recovers.`;
  return message;
}

function updateCloudControls() {
  const allowed = Boolean(supabaseAuth?.createCloudTransport && supabaseAuth.currentUser
    && ["primary-owner", "organizer"].includes(organizerRole));
  const cloud = v2Repository !== localRepository;
  document.getElementById("cloud-controls").hidden = !allowed && !cloud;
  document.getElementById("use-cloud").hidden = cloud || !allowed;
  document.getElementById("use-local").hidden = !cloud;
  document.getElementById("reload-cloud").hidden = !cloud;
  document.getElementById("import-local-cloud").hidden = !cloud || !allowed;
  if (allowed || cloud) document.getElementById("auth-mode").textContent = cloud
    ? "Cloud storage selected. Local data remains on this device."
    : "Local storage selected.";
}

async function loadCloudForUser(user, version = organizerAuthVersion) {
  if (!user || supabaseAuth?.currentUser !== user
      || !["primary-owner", "organizer"].includes(organizerRole)
      || v2Repository !== localRepository) return;
  savingInProgress = true;
  const error = document.getElementById("cloud-error");
  try {
    const repository = TournamentRepository.createCloudRepository(supabaseAuth.createCloudTransport());
    const store = await repository.load();
    if (supabaseAuth.currentUser !== user || version !== organizerAuthVersion
        || !["primary-owner", "organizer"].includes(organizerRole)) return;
    if (unsubscribeCloud) unsubscribeCloud();
    v2Repository = repository;
    v2Store = store;
    lastPersistedStore = cloneStore(store);
    storageReady = true;
    localRecoveryMode = false;
    selectedTournamentId = null;
    selectedCategoryId = null;
    unsubscribeCloud = repository.subscribe((snapshot) => {
      if (v2Repository !== repository) return;
      if (savingInProgress) pendingCloudRevision = snapshot.revision;
      else if (snapshot.revision !== repository.getRevision()) markCloudStale();
    }, (error) => {
      if (v2Repository === repository) {
        if (error && error.category === "revision-conflict") markCloudStale();
        else if (error) document.getElementById("cloud-error").textContent = describeCloudError(error);
      }
    });
    error.textContent = "";
    updateStorageStatus("Cloud tournament data loaded");
    updateCloudControls();
    renderApplication();
  } catch (failure) {
    if (version === organizerAuthVersion) error.textContent = `Unable to load cloud data: ${describeCloudError(failure)}`;
  } finally {
    savingInProgress = false;
    if (v2Repository !== localRepository && pendingCloudRevision !== null) {
      if (pendingCloudRevision !== v2Repository.getRevision()) markCloudStale();
      pendingCloudRevision = null;
    }
  }
}

async function switchToLocal() {
  if (unsubscribeCloud) unsubscribeCloud();
  unsubscribeCloud = null;
  pendingCloudRevision = null;
  v2Repository = localRepository;
  savingInProgress = false;
  storageReady = false;
  selectedTournamentId = null;
  selectedCategoryId = null;
  updateCloudControls();
  await loadApplicationState();
}

document.getElementById("use-local").addEventListener("click", switchToLocal);
document.getElementById("use-cloud").addEventListener("click", async () => {
  await loadCloudForUser(supabaseAuth?.currentUser);
});

document.getElementById("reload-cloud").addEventListener("click", async () => {
  if (v2Repository === localRepository || !window.confirm("Reload cloud data? Unsaved edits will be discarded.")) return;
  const repository = v2Repository;
  savingInProgress = true;
  try {
    const store = await repository.load();
    if (repository !== v2Repository) return;
    v2Store = store;
    lastPersistedStore = cloneStore(store);
    storageReady = true;
    selectedTournamentId = null;
    selectedCategoryId = null;
    updateStorageStatus("Cloud tournament data loaded");
    renderApplication();
  } catch (error) {
    if (repository === v2Repository) {
      if (error && error.category === "revision-conflict") markCloudStale();
      else document.getElementById("cloud-error").textContent = describeCloudError(error);
    }
  } finally {
    savingInProgress = false;
    if (repository === v2Repository && pendingCloudRevision !== null) {
      if (pendingCloudRevision !== repository.getRevision()) markCloudStale();
      pendingCloudRevision = null;
    }
  }
});

document.getElementById("import-local-cloud").addEventListener("click", async () => {
  if (v2Repository === localRepository || !storageReady || savingInProgress) return;
  if (!window.confirm("Import local tournaments into cloud? Existing cloud tournaments will not be overwritten.")) return;
  const repository = v2Repository;
  savingInProgress = true;
  try {
    const localStore = await localRepository.load();
    if (repository !== v2Repository || !supabaseAuth?.currentUser
        || !["primary-owner", "organizer"].includes(organizerRole)) return;
    const merged = await repository.mergeLocal(localStore);
    if (repository !== v2Repository) return;
    v2Store = merged;
    lastPersistedStore = cloneStore(merged);
    document.getElementById("cloud-error").textContent = "";
    updateStorageStatus("Local tournaments imported to cloud; local data was kept.");
    renderApplication();
  } catch (error) {
    document.getElementById("cloud-error").textContent = describeCloudError(error);
    if (/changed on another device/.test(error.message)) markCloudStale();
  } finally {
    savingInProgress = false;
    if (repository === v2Repository && pendingCloudRevision !== null) {
      if (pendingCloudRevision !== repository.getRevision()) markCloudStale();
      pendingCloudRevision = null;
    }
  }
});

document.addEventListener?.("change",captureDraft);document.addEventListener?.("input",captureDraft);function captureDraft(e){const row=e.target.closest?.(".match-editor");if(!row)return;const key=row.dataset.matchId||row.dataset.playoffMatchId;if(!key)return;const d={};row.querySelectorAll("input,select").forEach(el=>{const k=el.dataset.field||(el.dataset.gameIndex!==undefined?`g${el.dataset.gameIndex}-${el.dataset.gameSide}`:null);if(k)d[k]=el.type==="checkbox"?el.checked:el.value});matchDrafts.set(key,d)}
function restoreMatchDrafts(){document.querySelectorAll(".match-editor").forEach(row=>{const d=matchDrafts.get(row.dataset.matchId||row.dataset.playoffMatchId);if(!d)return;row.querySelectorAll("input,select").forEach(el=>{const k=el.dataset.field||(el.dataset.gameIndex!==undefined?`g${el.dataset.gameIndex}-${el.dataset.gameSide}`:null);if(k in d){if(el.type==="checkbox")el.checked=d[k];else el.value=d[k]}})})}
function renderApplication() {
  if(!selectedTournamentId) restoreSelection();
  renderTournaments();
  renderParticipants();
  renderGroups();
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  if (document.getElementById("dashboard").classList.contains("active")) renderDashboard();
}

async function loadApplicationState() {
  updateStorageStatus("Loading local tournament data…");
  try {
    v2Store = await v2Repository.load();
    lastPersistedStore = cloneStore(v2Store);
    storageReady = true;
    localRecoveryMode = false;
    document.getElementById("export-backup").textContent = "Export JSON backup";
    updateStorageStatus("Local tournament data loaded");
  } catch (error) {
    v2Store = TournamentModel.createStore();
    storageReady = false;
    localRecoveryMode = v2Repository === localRepository;
    document.getElementById("export-backup").textContent = localRecoveryMode
      ? "Export preserved recovery data"
      : "Export JSON backup";
    updateStorageStatus(localRecoveryMode
      ? `${error.message} Export the preserved recovery copy or import a validated JSON backup to recover. Other saving is paused.`
      : `${error.message} Saving is paused to protect existing data.`, true);
  } finally {
    applicationReady = true;
    renderApplication();
  }
}

async function persistStore(store, successMessage, restoreOnFailure) {
  if (!storageReady) return false;
  if (savingInProgress) { saveQueued = true; return false; }
  savingInProgress = true;
  const repository = v2Repository;
  Object.values(store.tournaments || {}).forEach((tournament) => TournamentModel.assignMatchNumbers(tournament));
  updateStorageStatus(repository === localRepository ? "Saving local tournament data…" : "Saving cloud tournament data…");
  try {
    const saveResult = await repository.save(store);
    if (repository !== v2Repository) return false;
    const savedAt = typeof saveResult === "string" ? saveResult : saveResult.savedAt;
    v2Store = saveResult && saveResult.store ? saveResult.store : store;
    lastPersistedStore = cloneStore(v2Store);
    if (saveResult && saveResult.store) renderApplication();
    updateStorageStatus(`${repository === localRepository ? successMessage : "Saved to cloud at"} ${new Date(savedAt).toLocaleTimeString()}`);
    return true;
  } catch (error) {
    if (repository !== v2Repository) return false;
    const conflict = repository !== localRepository && /changed on another device/.test(error.message);
    if (restoreOnFailure && lastPersistedStore && !conflict) {
      v2Store = cloneStore(lastPersistedStore);
      renderApplication();
    }
    if (conflict) storageReady = false;
    updateStorageStatus(`Unable to save V2 data: ${describeCloudError(error)} Changes were not saved.`, true);
    return false;
  } finally {
    savingInProgress = false;
    if (repository === v2Repository && repository !== localRepository && pendingCloudRevision !== null) {
      if (pendingCloudRevision !== repository.getRevision()) markCloudStale();
      pendingCloudRevision = null;
    }
    if (saveQueued) { saveQueued = false; persistStore(v2Store, successMessage, restoreOnFailure); }
  }
}

async function persistImportedBackup(text) {
  const recoveringLocalData = localRecoveryMode && v2Repository === localRepository;
  if ((!storageReady && !recoveringLocalData) || savingInProgress) return false;
  savingInProgress = true;
  const repository = v2Repository;
  updateStorageStatus(repository === localRepository ? "Importing local backup…" : "Importing cloud backup…");
  try {
    const importedStore = await repository.importBackup(text);
    if (repository !== v2Repository) return false;
    storageReady = true;
    localRecoveryMode = false;
    document.getElementById("export-backup").textContent = "Export JSON backup";
    v2Store = importedStore;
    lastPersistedStore = cloneStore(importedStore);
    updateStorageStatus(`Backup imported to ${repository === localRepository ? "this device" : "cloud"} at ${new Date().toLocaleTimeString()}`);
    return true;
  } catch (error) {
    if (repository !== v2Repository) return false;
    if (repository !== localRepository && /changed on another device/.test(error.message)) storageReady = false;
    updateStorageStatus(`Unable to import V2 backup: ${describeCloudError(error)} Existing data was kept.`, true);
    throw error;
  } finally {
    savingInProgress = false;
    if (repository === v2Repository && repository !== localRepository && pendingCloudRevision !== null) {
      if (pendingCloudRevision !== repository.getRevision()) markCloudStale();
      pendingCloudRevision = null;
    }
  }
}

function saveV2State() {
  return persistStore(v2Store, "Saved on this device at", true);
}

function guardApplicationActions(event) {
  if (event.type === "click" && event.target.closest("#home-link")) return;
  if (event.type === "click" && event.target.closest("a[download]")) return;
  if (event.type === "click" && applicationReady && event.target.closest(".v2-nav button, .nav-groups button, #global-search-open, #global-search-close, [data-search-submit]")) return;
  if (event.type === "click" && applicationReady && !savingInProgress
      && event.target.closest("#reload-cloud, #use-local, #google-sign-out, #scorer-sign-out, #export-backup")) return;
  if (event.type === "click" && applicationReady && !savingInProgress && localRecoveryMode
      && event.target.closest("#import-backup-file, #import-backup")) return;
  if (event.type === "change" && applicationReady && localRecoveryMode
      && event.target.closest("#import-backup-file")) return;
  if (applicationReady && storageReady && !backupImportInProgress) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

document.addEventListener("click", guardApplicationActions, true);
document.addEventListener("submit", guardApplicationActions, true);

const navGroupTabs = { setup: "tournaments", play: "fixtures", public: "dashboard", settings: "settings" };
function switchV2Tab(tabId) {
  document.querySelectorAll(".tab-content").forEach((element) => element.classList.remove("active"));
  document.querySelectorAll(".v2-nav button").forEach((button) => button.classList.remove("active"));
  document.getElementById(tabId).classList.add("active");
  const tabButton = document.querySelector(`[data-tab="${tabId}"]`);
  tabButton.classList.add("active");
  const group = tabButton.closest("[data-group]")?.dataset.group;
  if (group) navGroupTabs[group] = tabId;
  document.querySelectorAll(".nav-groups button").forEach((button) => {
    const isActive = button.dataset.go === group;
    button.classList.toggle("active", isActive);
    if (isActive) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
  });
}

function renderTournaments() {
  const container = document.getElementById("tournament-list");
  const archivedContainer = document.getElementById("archived-tournament-list");
  const tournaments = Object.values(v2Store.tournaments);
  const active = tournaments.filter((tournament) => tournament.status !== "archived");
  const archived = tournaments.filter((tournament) => tournament.status === "archived");

  if (selectedTournamentId && v2Store.tournaments[selectedTournamentId]?.status === "archived") {
    selectedTournamentId = null;
    selectedCategoryId = null;
    persistSelection();
  }

  if (active.length === 0) {
    container.className = "empty-state";
    container.textContent = tournaments.length === 0
      ? "No tournaments configured yet." : "No active tournaments.";
  } else {
    container.className = "";
    container.innerHTML = active.map((tournament) => {
      const selected = tournament.id === selectedTournamentId;
      return `
    <article class="list-item selectable ${selected ? "selected" : ""}" data-tournament-id="${escapeHtml(tournament.id)}">
      <h3><button class="card-select" type="button" data-action="select" data-id="${escapeHtml(tournament.id)}" aria-pressed="${selected}">${escapeHtml(tournament.name)}</button>${selected ? ` <span class="active-badge">✓ Active</span>` : ""}</h3>
      <p>${escapeHtml(tournament.status)} | ${escapeHtml(formatDateRange(tournament))}</p>
      ${tournament.description ? `<p>${escapeHtml(tournament.description)}</p>` : ""}
      <div class="list-actions">
        <button class="small-btn" type="button" data-action="edit" data-id="${escapeHtml(tournament.id)}">Edit</button>
        <button class="small-btn" type="button" data-action="export-fixtures-pdf" data-id="${escapeHtml(tournament.id)}">Save tournament PDF</button>
        ${tournament.status === "published" ? `<button class="small-btn" type="button" data-action="copy-public-link" data-id="${escapeHtml(tournament.id)}">Copy public link</button>` : ""}
        <button class="small-btn" type="button" data-action="archive" data-id="${escapeHtml(tournament.id)}">Archive</button>
      </div>
    </article>
  `; }).join("");
  }

  if (archivedContainer) {
    if (archived.length === 0) {
      archivedContainer.className = "empty-state";
      archivedContainer.textContent = "No archived tournaments.";
    } else {
      archivedContainer.className = "";
      archivedContainer.innerHTML = archived.map((tournament) => `
    <article class="list-item" data-archived-tournament-id="${escapeHtml(tournament.id)}">
      <h3>${escapeHtml(tournament.name)}</h3>
      <p>archived (was ${escapeHtml(tournament.preArchiveStatus || "draft")}) | ${escapeHtml(formatDateRange(tournament))}</p>
      ${tournament.description ? `<p>${escapeHtml(tournament.description)}</p>` : ""}
      <div class="list-actions">
        <button class="small-btn" type="button" data-action="restore" data-id="${escapeHtml(tournament.id)}">Restore</button>
      </div>
    </article>
  `).join("");
    }
  }
  renderCategories();
  renderCourts();
}

function renderCourts() {
  const tournament = getSelectedTournament();
  const management = document.getElementById("court-management");
  const list = document.getElementById("court-list");
  if (!tournament) {
    management.hidden = true;
    return;
  }
  management.hidden = false;
  tournament.courts = tournament.courts || {};
  const courts = Object.values(tournament.courts);
  list.className = courts.length ? "" : "empty-state";
  list.innerHTML = courts.length ? courts.map((court) => `
    <article class="list-item">
      <h3>${escapeHtml(court.name)}</h3>
      <div class="list-actions">
        <button class="small-btn" type="button" data-court-action="edit" data-court-id="${escapeHtml(court.id)}">Rename</button>
        <button class="small-btn" type="button" data-court-action="remove" data-court-id="${escapeHtml(court.id)}">Remove</button>
      </div>
    </article>
  `).join("") : "No courts configured.";
}

function resetCourtForm() {
  document.getElementById("court-form").reset();
  document.getElementById("court-id").value = "";
  document.getElementById("court-error").textContent = "";
  document.getElementById("save-court").textContent = "Add court";
  document.getElementById("cancel-court").hidden = true;
}

document.getElementById("court-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const tournament = getSelectedTournament();
  if (!tournament) return;
  tournament.courts = tournament.courts || {};
  const id = document.getElementById("court-id").value;
  const name = document.getElementById("court-name").value.trim();
  const errorElement = document.getElementById("court-error");
  if (!name) {
    errorElement.textContent = "Court name is required.";
    return;
  }
  if (Object.values(tournament.courts).some((court) =>
      court.id !== id && court.name.trim().toLowerCase() === name.toLowerCase())) {
    errorElement.textContent = "Court names must be unique.";
    return;
  }
  if (id && tournament.courts[id]) {
    tournament.courts[id].name = name;
    Object.values(tournament.categories || {}).forEach((category) => {
      Object.values(category.matches || {}).concat(Object.values(category.playoffs?.matches || {}))
        .forEach((match) => {
          if (match.courtId === id) match.court = name;
        });
    });
  } else {
    const court = TournamentModel.createCourt({ name });
    tournament.courts[court.id] = court;
  }
  resetCourtForm();
  renderCourts();
  renderFixtures();
  renderPlayoffs();
  renderDashboard();
  saveV2State();
});

document.getElementById("cancel-court").addEventListener("click", resetCourtForm);

document.getElementById("court-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-court-action]");
  if (!button) return;
  const tournament = getSelectedTournament();
  if (!tournament) return;
  tournament.courts = tournament.courts || {};
  const courtId = button.dataset.courtId;
  const court = tournament.courts[courtId];
  if (!court) return;
  if (button.dataset.courtAction === "edit") {
    document.getElementById("court-id").value = court.id;
    document.getElementById("court-name").value = court.name;
    document.getElementById("save-court").textContent = "Rename court";
    document.getElementById("cancel-court").hidden = false;
    document.getElementById("court-name").focus();
    return;
  }
  if (!window.confirm(`Remove ${court.name}? Existing match assignments will be cleared.`)) return;
  delete tournament.courts[courtId];
  Object.values(tournament.categories || {}).forEach((category) => {
    Object.values(category.matches || {}).concat(Object.values(category.playoffs?.matches || {}))
      .forEach((match) => {
        if (match.courtId === courtId) {
          match.courtId = "";
          match.court = "";
        }
      });
  });
  resetCourtForm();
  renderCourts();
  renderFixtures();
  renderPlayoffs();
  renderDashboard();
  saveV2State();
});

function formatDateRange(tournament) {
  if (!tournament.startDate) return "Date not set";
  if (!tournament.endDate || tournament.endDate === tournament.startDate) {
    return tournament.startDate;
  }
  return `${tournament.startDate} - ${tournament.endDate}`;
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidMatchTime(value) {
  if (!value) return true;
  const match = value.match(/^(\d{1,2}):(\d{2})(?:\s*(?:-|–|—)\s*(\d{1,2}):(\d{2}))?$/);
  if (!match) return false;
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = match[3] === undefined ? start : Number(match[3]) * 60 + Number(match[4]);
  return Number(match[1]) <= 23 && Number(match[2]) <= 59
    && (match[3] === undefined || (Number(match[3]) <= 23 && Number(match[4]) <= 59 && end >= start));
}

function renderMatchTimeField(match) {
  const time = match.time || "";
  const isRange = /\d{1,2}:\d{2}\s*(?:-|–|—)\s*\d{1,2}:\d{2}/.test(time);
  return isRange
    ? `<label>Time range<input type="text" data-field="time" value="${escapeHtml(time)}" placeholder="10:00-10:20" inputmode="numeric" autocomplete="off"></label>`
    : `<label>Time<input type="time" data-field="time" value="${escapeHtml(time)}"></label>`;
}

function renderCourtOptions(tournament, selectedCourtId = "") {
  const courts = Object.values(tournament?.courts || {});
  return `<option value="">Unassigned</option>${courts.map((court) =>
    `<option value="${escapeHtml(court.id)}"${court.id === selectedCourtId ? " selected" : ""}>${escapeHtml(court.name)}</option>`
  ).join("")}`;
}

function tournamentCourtName(tournament, courtId) {
  return courtId ? tournament?.courts?.[courtId]?.name || "" : "";
}

document.getElementById("home-link")?.addEventListener("click", () => {
  // In scorer mode the organizer tabs stay hidden; the title only scrolls up.
  if (!document.body.classList.contains("scorer-mode")) switchV2Tab("tournaments");
  window.scrollTo({ top: 0, left: 0 });
});
document.querySelectorAll(".v2-nav button").forEach((button) => {
  button.addEventListener("click", () => {
    switchV2Tab(button.dataset.tab);
    if (button.dataset.tab === "dashboard") renderDashboard();
  });
});
document.querySelectorAll(".nav-groups button").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelector("[data-tab=\"" + navGroupTabs[button.dataset.go] + "\"]").click();
  });
});

function openTournamentForm(tournament = null) {
  document.getElementById("tournament-form").hidden = false;
  document.getElementById("tournament-error").textContent = "";
  document.getElementById("tournament-id").value = tournament ? tournament.id : "";
  document.getElementById("tournament-name").value = tournament ? tournament.name : "";
  document.getElementById("tournament-start").value = tournament ? tournament.startDate : "";
  document.getElementById("tournament-end").value = tournament ? tournament.endDate : "";
  document.getElementById("tournament-status").value = tournament ? tournament.status : "draft";
  document.getElementById("tournament-description").value = tournament ? tournament.description : "";
  document.getElementById("tournament-name").focus();
}

function closeTournamentForm() {
  document.getElementById("tournament-form").reset();
  document.getElementById("tournament-form").hidden = true;
  document.getElementById("tournament-error").textContent = "";
}

document.getElementById("new-tournament").addEventListener("click", () => openTournamentForm());

document.getElementById("cancel-tournament").addEventListener("click", closeTournamentForm);

document.getElementById("tournament-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = document.getElementById("tournament-id").value;
  const name = document.getElementById("tournament-name").value.trim();
  const startDate = document.getElementById("tournament-start").value;
  const endDate = document.getElementById("tournament-end").value;
  const errorElement = document.getElementById("tournament-error");

  if (!name) {
    errorElement.textContent = "Tournament name is required.";
    return;
  }
  if (endDate && startDate && endDate < startDate) {
    errorElement.textContent = "End date cannot be before start date.";
    return;
  }

  const newStatus = document.getElementById("tournament-status").value;
  if (id && v2Store.tournaments[id]) {
    const existing = v2Store.tournaments[id];
    Object.assign(existing, {
      name,
      startDate,
      endDate,
      description: document.getElementById("tournament-description").value.trim()
    });
    TournamentModel.applyTournamentStatus(existing, newStatus);
    if (existing.status === "archived" && selectedTournamentId === existing.id) {
      selectedTournamentId = null;
      selectedCategoryId = null;
      persistSelection();
    }
  } else {
    const tournament = TournamentModel.createTournament({
      name,
      startDate,
      endDate,
      status: newStatus,
      description: document.getElementById("tournament-description").value.trim()
    });
    v2Store.tournaments[tournament.id] = tournament;
    if (tournament.status !== "archived") {
      selectedTournamentId = tournament.id; persistSelection();
    }
  }

  closeTournamentForm();
  renderApplication();
  saveV2State();
});

function handleTournamentListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const tournament = v2Store.tournaments[button.dataset.id];
  if (!tournament) return;

  if (button.dataset.action === "export-fixtures-pdf") {
    const errorElement = document.getElementById("tournament-fixture-pdf-error");
    errorElement.textContent = "";
    try {
      printFixturePdf(tournament);
    } catch (error) {
      errorElement.textContent = `Fixture PDF export failed: ${error.message}`;
    }
    return;
  }

  if (button.dataset.action === "copy-public-link") {
    const url = `${location.origin}${location.pathname.replace(/[^/]*$/, "")}public.html?t=${encodeURIComponent(tournament.id)}`;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(
      () => { button.textContent = "Public link copied"; },
      () => window.prompt("Copy the public tournament link:", url));
    else window.prompt("Copy the public tournament link:", url);
    return;
  }
  if (button.dataset.action === "archive") {
    if (!window.confirm(`Archive "${tournament.name}"? It will disappear from the active tournament list, all its data will be preserved, its public link will become inaccessible, and it can be restored later from Archived Tournaments.`)) return;
    TournamentModel.archiveTournament(tournament);
    if (selectedTournamentId === tournament.id) {
      selectedTournamentId = null;
      selectedCategoryId = null;
      persistSelection();
    }
    renderApplication();
    saveV2State();
    return;
  }
  if (button.dataset.action === "restore") {
    TournamentModel.restoreTournament(tournament);
    renderApplication();
    saveV2State();
    return;
  }
  if (button.dataset.action === "edit") {
    openTournamentForm(tournament);
  } else if (button.dataset.action === "select") {
    if (tournament.status === "archived") return;
    if (selectedTournamentId !== tournament.id) {
      selectedTournamentId = tournament.id;
      selectedCategoryId = null;
    }
    persistSelection();
    renderApplication();
    document.querySelector(`#tournament-list [data-action="select"][data-id="${CSS.escape(tournament.id)}"]`)
      ?.focus({ preventScroll: true });
  }
}

document.getElementById("tournament-list").addEventListener("click", handleTournamentListClick);
document.getElementById("archived-tournament-list")?.addEventListener("click", handleTournamentListClick);

function getSelectedTournament() {
  const tournament = selectedTournamentId ? v2Store.tournaments[selectedTournamentId] : null;
  return tournament && tournament.status !== "archived" ? tournament : null;
}

function isFixedLeague(category) {
  return TournamentModel.isFixedLeagueCategory(category);
}

function categoryFormatLabel(category) {
  return isFixedLeague(category)
    ? "Single League – Fixed Matches"
    : "Group Round-Robin";
}

function updateCategoryFormatOptions() {
  const fixed = document.getElementById("category-format").value
    === "single-league-fixed-matches";
  document.getElementById("category-fixed-options").hidden = !fixed;
}

function openCategoryForm(category = null) {
  const tournament = getSelectedTournament();
  if (!tournament) {
    document.getElementById("category-error").textContent = "Select a tournament before adding a category.";
    switchV2Tab("tournaments");
    return;
  }

  document.getElementById("category-form").hidden = false;
  document.getElementById("category-error").textContent = "";
  document.getElementById("category-id").value = category ? category.id : "";
  document.getElementById("category-name").value = category ? category.name : "";
  document.getElementById("category-type").value = category ? category.type : "doubles";
  document.getElementById("category-format").value = category?.format || "group-round-robin";
  document.getElementById("category-matches-per-entrant").value =
    category?.fixedLeague?.matchesPerEntrant || 3;
  updateCategoryFormatOptions();
  document.getElementById("category-name").focus();
}

function closeCategoryForm() {
  document.getElementById("category-form").reset();
  document.getElementById("category-form").hidden = true;
  document.getElementById("category-error").textContent = "";
}

function renderCategories() {
  renderSettingsSelectors();
  const tournament = getSelectedTournament();
  const container = document.getElementById("category-list");
  const context = document.getElementById("category-context");

  if (!tournament) {
    context.textContent = "Select a tournament first.";
    container.className = "empty-state";
    container.textContent = "Select a tournament first.";
    return;
  }

  context.textContent = `Tournament: ${tournament.name}`;
  const categories = Object.values(tournament.categories);
  if (categories.length === 0) {
    container.className = "empty-state";
    container.textContent = "No categories configured for this tournament.";
    return;
  }

  container.className = "";
  container.innerHTML = categories.map((category) => {
    const selected = category.id === selectedCategoryId;
    return `
    <article class="list-item selectable ${selected ? "selected" : ""}" data-category-card-id="${escapeHtml(category.id)}">
      <h3><button class="card-select" type="button" data-category-action="select" data-category-id="${escapeHtml(category.id)}" aria-pressed="${selected}">${escapeHtml(category.name)}</button>${selected ? ` <span class="active-badge">✓ Active</span>` : ""}</h3>
      <p>${category.type === "doubles" ? "Doubles" : "Singles"} | ${escapeHtml(categoryFormatLabel(category))} | ${category.locked ? "Locked" : "Open"}</p>
      <div class="list-actions">
        <button class="small-btn" type="button" data-category-action="edit" data-category-id="${escapeHtml(category.id)}">Edit</button>
        <button class="small-btn" type="button" data-category-action="export-fixtures-pdf" data-category-id="${escapeHtml(category.id)}">Save fixture PDF</button>
      </div>
    </article>
  `; }).join("");
}

document.getElementById("new-category").addEventListener("click", () => openCategoryForm());
document.getElementById("cancel-category").addEventListener("click", closeCategoryForm);

document.getElementById("category-format").addEventListener("change", updateCategoryFormatOptions);
document.getElementById("category-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const tournament = getSelectedTournament();
  if (!tournament) {
    document.getElementById("category-error").textContent = "Select a tournament first.";
    return;
  }

  const id = document.getElementById("category-id").value;
  const name = document.getElementById("category-name").value.trim();
  const type = document.getElementById("category-type").value;
  const format = document.getElementById("category-format").value;
  const matchesPerEntrant = Number(document.getElementById("category-matches-per-entrant").value);
  const errorElement = document.getElementById("category-error");

  if (!name) {
    errorElement.textContent = "Category name is required.";
    return;
  }
  if (tournament.categories[id] && tournament.categories[id].locked) {
    errorElement.textContent = "Locked categories cannot be edited.";
    return;
  }
  if (format === "single-league-fixed-matches"
      && (!Number.isInteger(matchesPerEntrant) || matchesPerEntrant < 1 || matchesPerEntrant > 32)) {
    errorElement.textContent = "Matches per entrant must be a whole number from 1 to 32.";
    return;
  }
  const existingCategory = tournament.categories[id];
  if (existingCategory && existingCategory.type !== type
      && (Object.keys(existingCategory.participants).length
        || Object.keys(existingCategory.teams).length
        || Object.keys(existingCategory.groups).length
        || Object.keys(existingCategory.fixtures).length
        || Object.keys(existingCategory.matches).length)) {
    errorElement.textContent = "Participant type cannot change after participants or groups are configured.";
    return;
  }

  if (existingCategory && (existingCategory.format || "group-round-robin") !== format
      && (Object.keys(existingCategory.participants).length
        || Object.keys(existingCategory.teams).length
        || Object.keys(existingCategory.groups).length
        || Object.keys(existingCategory.fixtures).length
        || Object.keys(existingCategory.matches).length)) {
    errorElement.textContent = "Tournament format cannot change after entrants or fixtures are configured.";
    return;
  }
  if (id && existingCategory) {
    Object.assign(existingCategory, { name, type, format });
    if (format === "single-league-fixed-matches") {
      existingCategory.fixedLeague = existingCategory.fixedLeague || {
        entrantIds: [], targetDegrees: {}, adjustment: null, generation: null,
        cancelledResolutionConfirmed: false
      };
      if (!Object.keys(existingCategory.matches || {}).length) {
        existingCategory.fixedLeague.matchesPerEntrant = matchesPerEntrant;
      }
    } else {
      existingCategory.fixedLeague = null;
    }
  } else {
    const category = TournamentModel.createCategory({ name, type, format, matchesPerEntrant,
      tournamentTieBreakers: TournamentModel.tournamentTieBreakers(tournament) });
    tournament.categories[category.id] = category;
  }

  closeCategoryForm();
  renderCategories();
  saveV2State();
});

document.getElementById("category-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-category-action]");
  if (!button) return;
  const tournament = getSelectedTournament();
  if (!tournament) return;
  const category = tournament.categories[button.dataset.categoryId];
  if (!category) return;
  if (button.dataset.categoryAction === "export-fixtures-pdf") {
    const errorElement = document.getElementById("category-fixture-pdf-error");
    errorElement.textContent = "";
    try {
      printFixturePdf(tournament, category.id);
    } catch (error) {
      errorElement.textContent = `Fixture PDF export failed: ${error.message}`;
    }
    return;
  }
  if (button.dataset.categoryAction === "edit") {
    openCategoryForm(category);
  } else if (button.dataset.categoryAction === "select") {
    selectedCategoryId = category.id;
    persistSelection();
    renderApplication();
    document.querySelector(`#category-list [data-category-action="select"][data-category-id="${CSS.escape(category.id)}"]`)
      ?.focus({ preventScroll: true });
  }
});

function renderSettingsSelectors() {
  const tournamentSelect = document.getElementById("settings-tournament");
  const categorySelect = document.getElementById("settings-category");
  if (!tournamentSelect || !categorySelect) return;
  const active = Object.values(v2Store.tournaments || {})
    .filter((tournament) => tournament.status !== "archived");
  tournamentSelect.innerHTML = `<option value="">Select tournament</option>${active.map((tournament) =>
    `<option value="${escapeHtml(tournament.id)}">${escapeHtml(tournament.name)}</option>`).join("")}`;
  tournamentSelect.value = active.some((tournament) => tournament.id === selectedTournamentId)
    ? selectedTournamentId : "";
  tournamentSelect.disabled = active.length === 0;
  const tournament = getSelectedTournament();
  const categories = tournament ? Object.values(tournament.categories || {}) : [];
  categorySelect.innerHTML = `<option value="">${tournament ? "Select category" : "Select tournament first"}</option>${categories.map((category) =>
    `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`).join("")}`;
  categorySelect.value = categories.some((category) => category.id === selectedCategoryId)
    ? selectedCategoryId : "";
  categorySelect.disabled = !tournament || categories.length === 0;
}

function settingsHasUnsavedEdits() {
  const tournament = getSelectedTournament();
  if (tournament) {
    const tournamentOrder = TournamentModel.tournamentTieBreakers(tournament);
    if ([0, 1, 2, 3, 4].some((index) =>
      document.getElementById(`tournament-tie-breaker-${index + 1}`)?.value
        !== tournamentOrder[index])) return true;
  }
  const category = getSelectedCategory();
  if (!category) return false;
  const scoring = category.scoring || {};
  const value = (id) => document.getElementById(id).value;
  const num = (id) => Number(value(id));
  const optionalNum = (id) => value(id).trim() ? Number(value(id)) : null;
  if (num("game-points-to-win") !== scoring.gamePointsToWin
      || num("games-per-match") !== scoring.gamesPerMatch
      || num("winning-margin") !== scoring.winningMargin
      || optionalNum("maximum-points") !== (scoring.maxPoints ?? null)
      || num("win-points") !== scoring.winPoints
      || num("draw-points") !== scoring.drawPoints
      || num("loss-points") !== scoring.lossPoints) return true;
  for (const stage of TournamentModel.scoringStages) {
    const format = TournamentModel.scoringForStage(scoring, stage);
    if (num(`stage-${stage}-games`) !== ([1, 3].includes(format.gamesPerMatch) ? format.gamesPerMatch : 3)
        || num(`stage-${stage}-target`) !== format.gamePointsToWin
        || num(`stage-${stage}-margin`) !== Math.max(1, format.winningMargin)
        || optionalNum(`stage-${stage}-max`) !== (format.maxPoints ?? null)) return true;
  }
  const defaultTieBreakers = scoring.policyVersion === 2
    ? TournamentModel.defaultTieBreakers()
    : TournamentModel.legacyTieBreakers();
  const tieBreakers = scoring.tieBreakers || defaultTieBreakers;
  if ([0, 1, 2, 3, 4].some((index) => value(`tie-breaker-${index + 1}`) !== (tieBreakers[index] ?? ""))) return true;
  if (scoring.policyVersion === 2
      && document.getElementById("use-tournament-tie-breakers").checked
        !== (TournamentModel.tieBreakerSource(scoring) === "tournament")) return true;
  const playoffFormat = ["single-elimination", "semifinal", "semifinal-third-place", "quarterfinal", "top-4"]
    .includes(category.playoffFormat) ? category.playoffFormat : "single-elimination";
  return num("qualifying-positions") !== category.qualification?.qualifyingPositions
    || value("playoff-format") !== playoffFormat;
}

function confirmSettingsSwitch() {
  if (!settingsHasUnsavedEdits()) return true;
  const tournament = getSelectedTournament();
  const category = getSelectedCategory();
  return window.confirm(
    `You have unsaved Settings edits for ${tournament.name}${category ? ` / ${category.name}` : ""}. Switch anyway and discard them?`);
}

document.getElementById("settings-tournament")?.addEventListener("change", (event) => {
  const nextId = event.target.value || null;
  const next = nextId ? v2Store.tournaments[nextId] : null;
  if (nextId === selectedTournamentId || (nextId && (!next || next.status === "archived"))) {
    renderSettingsSelectors();
    return;
  }
  if (!confirmSettingsSwitch()) {
    renderSettingsSelectors();
    return;
  }
  selectedTournamentId = nextId;
  selectedCategoryId = null;
  persistSelection();
  renderApplication();
});

document.getElementById("settings-category")?.addEventListener("change", (event) => {
  const nextId = event.target.value || null;
  const tournament = getSelectedTournament();
  if (nextId === selectedCategoryId || (nextId && !tournament?.categories?.[nextId])) {
    renderSettingsSelectors();
    return;
  }
  if (!confirmSettingsSwitch()) {
    renderSettingsSelectors();
    return;
  }
  selectedCategoryId = nextId;
  persistSelection();
  renderApplication();
});

function getSelectedCategory() {
  const tournament = getSelectedTournament();
  return tournament && selectedCategoryId
    ? tournament.categories[selectedCategoryId]
    : null;
}

function openPlayerForm(player = null) {
  const category = getSelectedCategory();
  if (!category) {
    switchV2Tab("categories");
    return;
  }
  if (category.locked) {
    document.getElementById("player-error").textContent = "Locked categories cannot accept player changes.";
    return;
  }
  document.getElementById("player-form").hidden = false;
  document.getElementById("player-error").textContent = "";
  document.getElementById("player-id").value = player ? player.id : "";
  document.getElementById("player-name").value = player ? player.name : "";
  document.getElementById("player-name").focus();
}

function closePlayerForm() {
  document.getElementById("player-form").reset();
  document.getElementById("player-form").hidden = true;
  document.getElementById("player-error").textContent = "";
}

function renderPlayerOptions(selectedId = "") {
  const category = getSelectedCategory();
  if (!category) return;
  const options = Object.values(category.participants).map((player) =>
    `<option value="${escapeHtml(player.id)}" ${player.id === selectedId ? "selected" : ""}>${escapeHtml(player.name)}</option>`
  ).join("");
  document.getElementById("team-player-1").innerHTML = `<option value="">Choose player</option>${options}`;
  document.getElementById("team-player-2").innerHTML = `<option value="">Choose player</option>${options}`;
}

function renderParticipants() {
  const tournament = getSelectedTournament();
  const category = getSelectedCategory();
  const context = document.getElementById("participant-context");
  const playerContainer = document.getElementById("player-list");
  const teamManagement = document.getElementById("team-management");

  if (!tournament || !category) {
    context.textContent = "Select a category first.";
    playerContainer.className = "empty-state";
    playerContainer.textContent = "Select a category first.";
    teamManagement.hidden = true;
    return;
  }

  context.textContent = `${tournament.name} / ${category.name} (${category.type})`;
  teamManagement.hidden = category.type !== "doubles";
  const players = sortedRecords(category.participants);

  if (players.length === 0) {
    playerContainer.className = "empty-state";
    playerContainer.textContent = "No players registered yet.";
  } else {
    playerContainer.className = "";
    playerContainer.innerHTML = players.map((player) => `
      <article class="list-item">
        <h3>${escapeHtml(player.name)}</h3>
        <div class="list-actions">
          <button class="small-btn" type="button" data-player-action="edit" data-player-id="${escapeHtml(player.id)}">Edit</button>
          <button class="small-btn" type="button" data-player-action="remove" data-player-id="${escapeHtml(player.id)}">Remove</button>
        </div>
      </article>
    `).join("");
  }
  renderTeams();
  renderPlayerOptions();
}

function sortedRecords(records){return Object.values(records||{}).sort((a,b)=>((a.sortOrder??1e9)-(b.sortOrder??1e9))||String(a.name).localeCompare(String(b.name),undefined,{numeric:true})||String(a.id).localeCompare(String(b.id)))}
function getCategoryEntrants(category) {
  const entries = category.type === "doubles" ? category.teams : category.participants;
  return sortedRecords(entries).map((entrant) => ({
    id: entrant.id,
    name: entrant.name
  }));
}

function invalidateGroupApproval(category) {
  if (category.groupConfig) category.groupConfig.approved = false;
}

function addEntrantToGroups(category, entrantId) {
  const groups = Object.values(category.groups || {});
  if (groups.length === 0) return;
  invalidateGroupApproval(category);
  if (category.groupConfig?.allocationMethod === "automatic") {
    groups.sort((left, right) => left.entrantIds.length - right.entrantIds.length);
    groups[0].entrantIds.push(entrantId);
  }
}

function removeEntrantFromGroups(category, entrantId) {
  invalidateGroupApproval(category);
  Object.values(category.groups || {}).forEach((group) => {
    group.entrantIds = group.entrantIds.filter((id) => id !== entrantId);
  });
}

function renderGroups() {
  const tournament = getSelectedTournament();
  const category = getSelectedCategory();
  const context = document.getElementById("group-context");
  const groupList = document.getElementById("group-list");
  const assignmentForm = document.getElementById("group-assignment-form");
  const approvalButton = document.getElementById("approve-groups");
  const approvalStatus = document.getElementById("group-approval-status");

  if (!tournament || !category) {
    context.textContent = "Select a category first.";
    groupList.className = "empty-state";
    groupList.textContent = "Configure groups after registering participants.";
    assignmentForm.hidden = true;
    approvalButton.disabled = true;
    approvalStatus.textContent = "Groups not approved";
    return;
  }

  context.textContent = `${tournament.name} / ${category.name}`;
  document.getElementById("group-heading").textContent = isFixedLeague(category)
    ? "Single League setup" : "Group setup";
  document.getElementById("group-config-form").hidden = isFixedLeague(category);
  if (isFixedLeague(category)) {
    const entrants = getCategoryEntrants(category);
    groupList.className = "empty-state";
    groupList.textContent = entrants.length
      ? `${entrants.length} entrants registered. This format uses one overall league table with no separate groups. Generate fixtures from the Fixtures tab.`
      : "Register entrants first. This format uses one overall league table with no separate groups.";
    assignmentForm.hidden = true;
    approvalButton.disabled = true;
    approvalStatus.textContent = "No group approval required";
    return;
  }
  const entrants = getCategoryEntrants(category);
  const groups = Object.values(category.groups || {});
  const approved = Boolean(category.groupConfig && category.groupConfig.approved);
  const groupCountInput = document.getElementById("group-count");
  groupCountInput.value = category.groupConfig?.groupCount || 2;
  const suggestedGroupSize = Math.max(
    1,
    ...groups.map((group) => group.entrantIds.length),
    Math.ceil(entrants.length / Number(groupCountInput.value))
  );
  const groupSize = category.groupConfig?.groupSize || suggestedGroupSize;
  document.getElementById("group-size").value = groupSize;
  document.getElementById("group-allocation-method").value = category.groupConfig?.allocationMethod || "manual";
  approvalStatus.textContent = approved ? "Groups approved" : "Groups not approved";
  approvalButton.disabled = approved || groups.length === 0;

  if (groups.length === 0) {
    groupList.className = "empty-state";
    groupList.textContent = entrants.length
      ? "No groups configured yet."
      : category.type === "doubles"
        ? "Create at least one doubles team first."
        : "Register participants before configuring groups.";
    assignmentForm.hidden = true;
    return;
  }

  groupList.className = "";
  groupList.innerHTML = groups.map((group) => {
    const names = group.entrantIds
      .map((id) => entrants.find((entrant) => entrant.id === id)?.name)
      .filter(Boolean);
    return `<article class="list-item"><h3>${escapeHtml(group.name)}</h3><p>${group.entrantIds.length} / ${groupSize} entrants</p><p>${names.length ? names.map(escapeHtml).join(", ") : "No participants assigned"}</p></article>`;
  }).join("");

  const method = category.groupConfig?.allocationMethod || "manual";
  assignmentForm.hidden = approved;
  if (!assignmentForm.hidden) {
    document.getElementById("group-assignment-list").innerHTML = `
      ${groups.map((group) => `
        <label class="assignment-row">
          <span>Group name</span>
          <input type="text" maxlength="40" value="${escapeHtml(group.name)}" data-group-name="${escapeHtml(group.id)}" required>
        </label>
      `).join("")}
      ${method === "manual" ? entrants.map((entrant) => {
        const assignedGroup = groups.find((group) => group.entrantIds.includes(entrant.id));
        return `
          <label class="assignment-row">
            <span>${escapeHtml(entrant.name)}</span>
            <select data-entrant-id="${escapeHtml(entrant.id)}" required>
              <option value="">Choose group</option>
              ${groups.map((group) => `<option value="${escapeHtml(group.id)}" ${assignedGroup?.id === group.id ? "selected" : ""}>${escapeHtml(group.name)}</option>`).join("")}
            </select>
          </label>
        `;
      }).join("") : ""}
    `;
  }
}

document.getElementById("group-config-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const category = getSelectedCategory();
  const errorElement = document.getElementById("group-error");
  if (category && isFixedLeague(category)) {
    errorElement.textContent = "Fixed-Match League categories do not use separate groups.";
    return;
  }
  if (!category) {
    errorElement.textContent = "Select a category first.";
    return;
  }

  const entrants = getCategoryEntrants(category);
  const groupCount = Number(document.getElementById("group-count").value);
  const groupSize = Number(document.getElementById("group-size").value);
  const method = document.getElementById("group-allocation-method").value;
  const groupConfigurationError = TournamentModel.validateGroupConfiguration(
    entrants.length,
    groupCount,
    groupSize
  );
  if (groupConfigurationError) {
    errorElement.textContent = groupConfigurationError;
    return;
  }

  const hasExistingSetup = Object.keys(category.groups || {}).length > 0
    || Object.keys(category.fixtures || {}).length > 0
    || Object.keys(category.matches || {}).length > 0
    || category.groupConfig?.approved;
  if (hasExistingSetup && !window.confirm("Regenerating groups will clear assignments, group fixtures and scores, and the playoff bracket and results. Continue?")) {
    return;
  }

  category.matches = {};
  category.fixtures = {};
  category.playoffs = {};
  category.champion = null;
  category.groupConfig = {
    groupCount,
    groupSize,
    allocationMethod: method,
    approved: false
  };
  category.groups = {};
  for (let index = 0; index < groupCount; index += 1) {
    const group = {
      id: `group_${index + 1}`,
      name: index < 26 ? `Group ${String.fromCharCode(65 + index)}` : `Group ${index + 1}`,
      entrantIds: []
    };
    category.groups[group.id] = group;
  }

  if (method === "automatic") {
    const groups = Object.values(category.groups);
    entrants.forEach((entrant, index) => {
      groups[index % groups.length].entrantIds.push(entrant.id);
    });
  }
  errorElement.textContent = "";
  document.getElementById("group-assignment-error").textContent = "";
  renderGroups();
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

document.getElementById("group-assignment-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const category = getSelectedCategory();
  const errorElement = document.getElementById("group-assignment-error");
  if (!category || !category.groups) return;
  if (category.groupConfig?.approved) {
    errorElement.textContent = "Approved groups cannot be changed.";
    return;
  }

  const groups = Object.values(category.groups);
  const assignments = Array.from(document.querySelectorAll("#group-assignment-list select[data-entrant-id]"));
  const selectedIds = assignments.map((select) => select.value);
  const isManual = category.groupConfig?.allocationMethod === "manual";
  if (isManual && (assignments.length !== getCategoryEntrants(category).length || selectedIds.some((id) => !id))) {
    errorElement.textContent = "Assign every participant to a group.";
    return;
  }

  const groupNames = Array.from(document.querySelectorAll("#group-assignment-list input[data-group-name]"));
  const names = groupNames.map((input) => input.value.trim());
  if (names.some((name) => !name) || new Set(names.map((name) => name.toLocaleLowerCase())).size !== names.length) {
    errorElement.textContent = "Every group needs a unique name.";
    return;
  }
  const candidateEntrants = new Map(groups.map((group) => [group.id, []]));
  if (isManual) {
    for (const select of assignments) {
      if (!candidateEntrants.has(select.value)) {
        errorElement.textContent = "Choose a valid group for each participant.";
        return;
      }
      candidateEntrants.get(select.value).push(select.dataset.entrantId);
    }
  } else {
    groups.forEach((group) => candidateEntrants.set(group.id, group.entrantIds.slice()));
  }
  if (groups.some((group) => candidateEntrants.get(group.id).length === 0)) {
    errorElement.textContent = "Assign at least one participant to every group.";
    return;
  }
  const groupSize = Number(category.groupConfig?.groupSize || document.getElementById("group-size").value);
  const oversizedGroup = groups.find((group) => candidateEntrants.get(group.id).length > groupSize);
  if (oversizedGroup) {
    errorElement.textContent = `${oversizedGroup.name} exceeds the maximum of ${groupSize} entrants.`;
    return;
  }
  category.groupConfig.groupSize = groupSize;
  groupNames.forEach((input) => {
    category.groups[input.dataset.groupName].name = input.value.trim();
  });
  groups.forEach((group) => {
    group.entrantIds = candidateEntrants.get(group.id);
  });
  invalidateGroupApproval(category);
  errorElement.textContent = "";
  renderGroups();
  renderPlayoffs();
  saveV2State();
});

document.getElementById("approve-groups").addEventListener("click", () => {
  const category = getSelectedCategory();
  const errorElement = document.getElementById("group-error");
  if (!category) return;
  const entrants = getCategoryEntrants(category);
  const groups = Object.values(category.groups || {});
  const groupSize = Number(category.groupConfig.groupSize || document.getElementById("group-size").value);
  const assignedIds = groups.flatMap((group) => group.entrantIds);
  const assignmentComplete = entrants.length > 0
    && assignedIds.length === entrants.length
    && new Set(assignedIds).size === entrants.length
    && entrants.every((entrant) => assignedIds.includes(entrant.id))
    && groups.every((group) => group.entrantIds.length > 0
      && group.entrantIds.length <= groupSize
      && group.name.trim());

  if (!assignmentComplete) {
    errorElement.textContent = "Assign every participant to exactly one non-empty, named group within its configured size before approval.";
    return;
  }
  category.groupConfig.groupSize = groupSize;
  category.groupConfig.approved = true;
  errorElement.textContent = "";
  renderGroups();
  renderFixtures();
  renderPlayoffs();
  saveV2State();
});

function stageLabel(stage) { return { group: "Group Stage", semifinal: "Semifinal", final: "Final", thirdPlace: "Third-place playoff" }[stage] || stage; }
function matchCode(match) { return TournamentModel.matchLabel(match); }
function normalizeMatchSearch(value) { return String(value || "").toLowerCase().replace(/\s+/g, ""); }
function matchSearchMatches(query, text) {
  const q = normalizeMatchSearch(query);
  if (!q) return true;
  const haystack = normalizeMatchSearch(text);
  return haystack.includes(q) || (/^\d+$/.test(q) && haystack.includes(`m${q}`));
}
function assignNumbersForSelectedTournament() {
  const tournament = getSelectedTournament();
  if (tournament) TournamentModel.assignMatchNumbers(tournament);
}
function installPlayoffBracket(category, bracket) {
  const existing = category.playoffs?.matches || {};
  const reconciled = TournamentModel.reconcileMatches(
    existing, Object.values(bracket.matches || {}), TournamentModel.playoffMatchLogicalKey);
  const changedScored = reconciled.preserved.filter((match) => {
    const before = existing[match.id];
    return TournamentModel.matchHasScore(before)
      && JSON.stringify([before.t1, before.t2]) !== JSON.stringify([match.t1, match.t2]);
  });
  if ((reconciled.removedScored.length || changedScored.length)
      && !window.confirm("Regenerating playoffs would remove or change scored playoff matches. Their scores will be discarded. Continue?")) {
    return false;
  }
  changedScored.forEach((match) => {
    match.games = []; match.legacySingleGame = false;
    delete match.status; delete match.resultType; delete match.scoreSubmittedBy; delete match.scoreSubmittedAt;
  });
  bracket.matches = reconciled.matches;
  category.playoffs = bracket;
  assignNumbersForSelectedTournament();
  return true;
}
function formatRulesText(scoring) {
  return `${scoring.gamesPerMatch === 1 ? "1 game" : `Best of ${scoring.gamesPerMatch}`} · ${scoring.gamePointsToWin} points · margin ${scoring.winningMargin}${scoring.maxPoints ? ` · max ${scoring.maxPoints}` : " · no cap"}`;
}
function renderGameScoreRows(match, scoring, firstName, secondName) {
  scoring = TournamentModel.scoringForMatch(match, scoring);
  const games = Array.isArray(match.games) ? match.games : [];
  const result = TournamentModel.validateMatchGames(games, scoring);
  const enteredGames = result.valid ? result.enteredGamesCount : games.length;
  const currentGameInProgress = result.valid && result.lastGameInProgress;
  const matchDecided = result.valid && result.winnerIndex !== null;

  return `
    <p class="context-text stage-rules">${escapeHtml(stageLabel(TournamentModel.stageForMatch(match)))} rules: ${escapeHtml(formatRulesText(scoring))}</p>
    <div class="game-score-list">
      ${Array.from({ length: scoring.gamesPerMatch }, (_, index) => {
        const game = games[index] || {};
const disabled = false;
        return `
          <div class="game-score-row">
            <span>Game ${index + 1}</span>
            <input type="number" inputmode="numeric" min="0" step="1" data-game-index="${index}" data-game-side="1"
              value="${escapeHtml(game.s1 ?? "")}" aria-label="Game ${index + 1} score for ${escapeHtml(firstName)}" ${disabled ? "disabled" : ""}>
            <span>:</span>
            <input type="number" inputmode="numeric" min="0" step="1" data-game-index="${index}" data-game-side="2"
              value="${escapeHtml(game.s2 ?? "")}" aria-label="Game ${index + 1} score for ${escapeHtml(secondName)}" ${disabled ? "disabled" : ""}>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderMatchSummary(match, scoring, firstName, secondName) {
  const result = TournamentModel.getMatchResult(match, scoring);
  if (!result.valid) return `<p class="match-summary">Saved score needs correction.</p>`;
  const names = [firstName, secondName];
  const status = match.status === "cancelled"
    ? "Cancelled (no points)"
    : match.status === "suspended"
      ? "Suspended (unresolved; partial score does not count)"
      : result.winnerIndex !== null
        ? `Match winner: ${names[result.winnerIndex]}`
        : result.isDraw
          ? match.officialScore ? "Match drawn (official score)" : "Administrative draw"
          : match.status === "in-progress" || result.enteredGamesCount
            ? "Match in progress"
            : match.status === "scheduled" ? "Scheduled" : "Not started";
  const gameWinners = result.gameWinners.map((winner, index) =>
    winner === null ? `Game ${index + 1} in progress` : `Game ${index + 1}: ${names[winner]}`
  );
  return `
    <p class="match-summary">${escapeHtml(status)} · Games ${result.gamesWon.join("-")} · Points ${result.pointsScored.join("-")}</p>
    ${gameWinners.length ? `<p class="context-text">${gameWinners.map(escapeHtml).join(" | ")}</p>` : ""}
  `;
}

function readGameScoreInputs(row, scoring, match) {
  if (match) scoring = TournamentModel.scoringForMatch(match, scoring);
  const games = Array.from({ length: scoring.gamesPerMatch }, (_, index) => ({
    s1: row.querySelector(`[data-game-index="${index}"][data-game-side="1"]`).value.trim(),
    s2: row.querySelector(`[data-game-index="${index}"][data-game-side="2"]`).value.trim()
  }));
  return TournamentModel.validateMatchGames(games, scoring);
}


function usesMatchStatusWorkflow(category) {
  return isFixedLeague(category) || category.scoring?.policyVersion === 2;
}

function renderMatchStatusFields(match, category) {
  if (!usesMatchStatusWorkflow(category)) return "";
  const existingResult = TournamentModel.getMatchResult(match, category.scoring);
  const status = match.status || (existingResult.winnerIndex !== null || existingResult.isDraw
    ? "completed" : existingResult.enteredGamesCount ? "in-progress" : "scheduled");
  const resultType = match.resultType || (existingResult.isDraw
    ? "draw" : status === "completed" ? "win" : "no-result");
  const option = (value, label, selected) =>
    `<option value="${escapeHtml(value)}" ${selected === value ? "selected" : ""}>${escapeHtml(label)}</option>`;
  return `
    <label>Status
      <select data-field="status">
        ${option("scheduled", "Scheduled", status)}
        ${option("in-progress", "In progress", status)}
        ${option("suspended", "Suspended", status)}
        ${option("completed", "Completed", status)}
        ${option("cancelled", "Cancelled", status)}
      </select>
    </label>
    <label>Result
      <select data-field="result-type">
        ${option("win", "Win", resultType)}
        ${option("draw", "Draw", resultType)}
        ${option("no-result", "No result", resultType)}
        ${option("walkover", "Walkover (WO)", resultType)}
        ${option("retirement", "Retirement (RET)", resultType)}
        ${option("disqualification", "Disqualification (DISQ)", resultType)}
      </select>
    </label>
    <label>Admin winner<select data-field="winner-id"><option value="">Select winner</option><option value="${escapeHtml(match.t1)}" ${match.winnerId===match.t1?"selected":""}>${escapeHtml(category.participants?.[match.t1]?.name||category.teams?.[match.t1]?.name||match.t1)}</option><option value="${escapeHtml(match.t2)}" ${match.winnerId===match.t2?"selected":""}>${escapeHtml(category.participants?.[match.t2]?.name||category.teams?.[match.t2]?.name||match.t2)}</option></select></label><label class="checkbox-row">
      <input type="checkbox" data-field="official-score" ${match.officialScore ? "checked" : ""}>
      Official rally score
    </label>
  `;
}

function renderMatchEditor(match, category, entrantNames, courtOptions, courtConflictIds, index) {
  const firstName = entrantNames[match.t1] || "Unknown participant";
  const secondName = entrantNames[match.t2] || "Unknown participant";
  return `
    <div class="match-editor" data-match-id="${escapeHtml(match.id)}" data-match-number="${escapeHtml(TournamentModel.matchNumberOf(match) || "")}">
      <h4><span class="match-code">${escapeHtml(matchCode(match))}</span> · ${escapeHtml(category.name)}${category.groups?.[match.groupId] ? ` · ${escapeHtml(category.groups[match.groupId].name)}` : isFixedLeague(category) ? " · League" : ""} · Round ${escapeHtml(match.round)}${match.leg > 1 ? ` · Leg ${escapeHtml(match.leg)}` : ""}: ${escapeHtml(firstName)} vs ${escapeHtml(secondName)}${pinnedBadge(match)}</h4>
      <div class="match-fields">
        ${renderMatchTimeField(match)}
        <label>Court<select data-field="court">${courtOptions(match.courtId)}</select></label>
        ${renderMatchStatusFields(match, category)}${refereeFields(match)}
      </div>
      ${courtConflictIds.has(match.id) ? `<p class="form-error">Court scheduling conflict: another match uses this court at an overlapping time.</p>` : ""}
      ${renderGameScoreRows(match, category.scoring, firstName, secondName)}
      ${renderMatchSummary(match, category.scoring, firstName, secondName)}
      <div class="form-actions">
        <button class="small-btn" type="button" data-match-action="save">Save match</button>
        ${match.scheduleLocked
          ? `<button class="small-btn" type="button" data-match-action="unpin">Unpin</button>`
          : ""}
        ${match.status === "cancelled"
          ? `<button class="small-btn" type="button" data-match-action="reschedule">Reschedule</button>`
          : ""}
      </div>
      <p class="match-error" role="alert"></p>
    </div>
  `;
}

function refereeFields(match){const t=getSelectedTournament();const refs=Object.values(t?.referees||{});const opts=(sel)=>`<option value="">None</option>`+refs.map(r=>`<option value="${escapeHtml(r.id)}" ${sel===r.id?"selected":""}>${escapeHtml(r.name)}</option>`).join("");const a=match.referees||{};return `<label>Main referee<select data-field="referee-main">${opts(a.main)}</select></label><label>Assistant 1<select data-field="referee-a1">${opts((a.assistants||[])[0])}</select></label><label>Assistant 2<select data-field="referee-a2">${opts((a.assistants||[])[1])}</select></label>`;}
function renderReferees(){ const c=getSelectedCategory(),t=getSelectedTournament(); const wEl=document.getElementById("scheduling-warnings"); if(wEl&&t&&c){const w=TournamentModel.schedulingWarnings(t,c); wEl.textContent=w.length?w.map(x=>x.message).join(" "):"No scheduling warnings (advisory only; never blocks scoring).";}const el=document.getElementById("referee-list");if(!el)return;if(!t){el.textContent="Select a tournament.";return;}const refs=Object.values(t.referees||{});el.innerHTML=refs.length?refs.map(r=>`<div>${escapeHtml(r.name)} (${r.playerId?"player":"external"}) ${r.playerId?"":`<button class="small-btn" type="button" data-referee-edit="${escapeHtml(r.id)}">Edit</button>`} <button class="small-btn" type="button" data-referee-remove="${escapeHtml(r.id)}">Remove</button></div>`).join(""):"No referees yet.";}
document.addEventListener("click",(e)=>{
 if(e.target.id==="add-referee"){const t=getSelectedTournament();const input=document.getElementById("referee-name");const name=input.value.trim();if(!t||!name)return;t.referees=t.referees||{};if(Object.values(t.referees).some(x=>x.id!==input.dataset.editing&&x.name.toLowerCase()===name.toLowerCase())){alert("Duplicate referee name.");return;}if(input.dataset.editing&&t.referees[input.dataset.editing]){t.referees[input.dataset.editing].name=name;delete input.dataset.editing;e.target.textContent="Add external referee";}else{const r=TournamentModel.createReferee({name});t.referees[r.id]=r;}input.value="";renderReferees();renderFixtures();saveV2State();}
 if(e.target.id==="add-player-referees"){const t=getSelectedTournament(),c=getSelectedCategory();if(!t||!c)return;t.referees=t.referees||{};Object.values(c.participants||{}).forEach(pl=>{if(!Object.values(t.referees).some(r=>r.playerId===pl.id)){const r=TournamentModel.createReferee({name:pl.name,playerId:pl.id});t.referees[r.id]=r;}});renderReferees();renderFixtures();saveV2State();}
 const editId=e.target.dataset?.refereeEdit, removeId=e.target.dataset?.refereeRemove;
 if(editId){const t=getSelectedTournament();const input=document.getElementById("referee-name");input.value=t.referees[editId].name;input.dataset.editing=editId;document.getElementById("add-referee").textContent="Save referee name";input.focus();}
 if(removeId){const t=getSelectedTournament();const r=t.referees[removeId];let affected=0;Object.values(t.categories||{}).forEach(c=>Object.values(c.matches||{}).forEach(m=>{if(m.referees?.main===removeId||(m.referees?.assistants||[]).includes(removeId))affected++;}));if(e.target.dataset.confirmRemove!==removeId){e.target.dataset.confirmRemove=removeId;e.target.textContent=`Confirm remove (${affected} assignments cleared)`;return;}Object.values(t.categories||{}).forEach(c=>Object.values(c.matches||{}).forEach(m=>{if(m.referees){if(m.referees.main===removeId)m.referees.main=null;m.referees.assistants=(m.referees.assistants||[]).filter(id=>id!==removeId);}}));delete t.referees[removeId];renderReferees();renderFixtures();saveV2State();}
 if(e.target.id==="auto-referees"){const t=getSelectedTournament(),c=getSelectedCategory();if(!t||!c)return;const plan=TournamentModel.autoAssignReferees(t,c);if(!plan.length){alert("No unassigned matches or no eligible referees.");return;}if(e.target.dataset.confirmAuto!=="1"){e.target.dataset.confirmAuto="1";e.target.textContent=`Confirm auto-assign ${plan.length} match(es)`;return;}delete e.target.dataset.confirmAuto;e.target.textContent="Auto-assign referees";plan.forEach(x=>{c.matches[x.matchId].referees={main:x.refereeId,assistants:c.matches[x.matchId].referees?.assistants||[]};});renderFixtures();saveV2State();}
});
function updateFixedFixtureOptions(category) {
  const entrants = getCategoryEntrants(category);
  const matchesInput = document.getElementById("fixed-matches-per-entrant");
  const matchesPerEntrant = Number(matchesInput.value);
  const entrantSelect = document.getElementById("fixed-adjustment-entrant");
  const previousEntrant = entrantSelect.value || category.fixedLeague?.adjustment?.entrantId || "";
  entrantSelect.innerHTML = entrants.map((entrant) =>
    `<option value="${escapeHtml(entrant.id)}" ${entrant.id === previousEntrant ? "selected" : ""}>${escapeHtml(entrant.name)}</option>`
  ).join("");
  const plan = TournamentModel.planFixedLeagueSchedule(
    entrants.map((entrant) => entrant.id),
    matchesPerEntrant
  );
  const adjustmentOptions = document.getElementById("fixed-adjustment-options");
  const feasibility = document.getElementById("fixed-feasibility");
  adjustmentOptions.hidden = plan.status !== "adjustment-required";
  if (plan.status === "adjustment-required") {
    feasibility.textContent = `${entrants.length} entrants × ${matchesPerEntrant} matches cannot give everyone the same count. Choose and confirm one fair adjustment; entrants will differ by no more than one match.`;
  } else if (plan.status === "ready") {
    feasibility.textContent = `${entrants.length} entrants, ${plan.fixtureCount} fixtures, at least ${plan.roundLowerBound} rounds. Repeated opponents are minimised and used only when necessary.`;
  } else {
    feasibility.textContent = plan.error || "Register at least two entrants and choose a valid match count.";
  }
  return plan;
}

// ---- Auto-schedule (whole tournament) -------------------------------------
// Preview is pure: TournamentModel.planAutoSchedule only returns a plan.
// Nothing is written until Apply calls applyAutoSchedule and saveV2State.
let autoSchedulePreviewState = null;
let autoSchedulePanelTournamentId = undefined;
const autoSchedulePlayoffFormats = [
  ["none", "None (no reservation)"],
  ["semifinal", "Semifinal"],
  ["semifinal-third-place", "Semifinal + third-place"],
  ["quarterfinal", "Quarterfinal"],
  ["single-elimination", "Single elimination"],
  ["top-4", "Top-4"]
];

function pinnedBadge(match) {
  return match.scheduleLocked ? `<span class="pinned-badge">Pinned</span>` : "";
}

function savedPlayoffPlanEntry(tournament, categoryId) {
  const plan = tournament.scheduling?.playoffPlan;
  if (Array.isArray(plan)) return plan.find((entry) => entry?.categoryId === categoryId) || null;
  return plan && typeof plan === "object" ? plan[categoryId] || null : null;
}

function defaultAutoScheduleQualifiers(category, format) {
  const fixed = { semifinal: 4, "semifinal-third-place": 4, "top-4": 4, quarterfinal: 8 }[format];
  if (fixed) return fixed;
  const positions = category.qualification?.qualifyingPositions || 2;
  const total = isFixedLeague(category)
    ? positions
    : Object.values(category.groups || {})
      .reduce((sum, group) => sum + Math.min(positions, (group.entrantIds || []).length), 0);
  return Math.min(64, Math.max(2, total || 4));
}

function clearAutoSchedulePreview() {
  autoSchedulePreviewState = null;
  const applyButton = document.getElementById("auto-schedule-apply");
  if (applyButton) applyButton.disabled = true;
  const area = document.getElementById("auto-schedule-preview-area");
  if (area) area.innerHTML = "";
}

function renderAutoSchedulePanel() {
  const panel = document.getElementById("auto-schedule-panel");
  if (!panel) return;
  const tournament = getSelectedTournament();
  const previewButton = document.getElementById("auto-schedule-preview");
  const applyButton = document.getElementById("auto-schedule-apply");
  const planContainer = document.getElementById("auto-schedule-playoff-plan");
  if (!tournament) {
    if (autoSchedulePanelTournamentId !== null) {
      autoSchedulePanelTournamentId = null;
      clearAutoSchedulePreview();
      planContainer.innerHTML = `<p class="context-text">Select a tournament first.</p>`;
    }
    previewButton.disabled = true;
    applyButton.disabled = true;
    return;
  }
  previewButton.disabled = false;
  const sameTournament = autoSchedulePanelTournamentId === tournament.id;
  const previous = new Map();
  if (sameTournament) {
    planContainer.querySelectorAll("[data-auto-playoff-category]").forEach((row) => {
      previous.set(row.dataset.autoPlayoffCategory, {
        format: row.querySelector("[data-auto-playoff-format]").value,
        qualifiers: row.querySelector("[data-auto-playoff-qualifiers]").value
      });
    });
  } else {
    autoSchedulePanelTournamentId = tournament.id;
    clearAutoSchedulePreview();
    document.getElementById("auto-schedule-error").textContent = "";
    const scheduling = tournament.scheduling || {};
    document.getElementById("auto-schedule-start").value = scheduling.startTime || "09:00";
    document.getElementById("auto-schedule-duration").value = scheduling.matchDurationMinutes || 12;
    document.getElementById("auto-schedule-rest").value = scheduling.minRestMinutes || 12;
    document.getElementById("auto-schedule-hall-end").value = scheduling.hallEndTime || "";
    document.getElementById("auto-schedule-knockout-gap").value = scheduling.knockoutGapMinutes ?? 15;
    document.getElementById("auto-schedule-knockout-duration").value = scheduling.knockoutDurationMinutes || "";
    document.getElementById("auto-schedule-from").value = scheduling.fromTime || "";
  }
  const categories = Object.values(tournament.categories || {});
  planContainer.innerHTML = categories.length ? categories.map((category) => {
    const saved = savedPlayoffPlanEntry(tournament, category.id);
    const prior = previous.get(category.id);
    const format = prior?.format
      || (autoSchedulePlayoffFormats.some(([value]) => value === saved?.format) ? saved.format : null)
      || (autoSchedulePlayoffFormats.some(([value]) => value === category.playoffFormat)
        ? category.playoffFormat : "none");
    const qualifiers = prior?.qualifiers || saved?.qualifiers
      || defaultAutoScheduleQualifiers(category, format);
    return `
      <div class="auto-schedule-playoff-row" data-auto-playoff-category="${escapeHtml(category.id)}">
        <strong>${escapeHtml(category.name)}</strong>
        <label>Expected playoff format
          <select data-auto-playoff-format aria-label="Expected playoff format for ${escapeHtml(category.name)}">
            ${autoSchedulePlayoffFormats.map(([value, label]) =>
              `<option value="${escapeHtml(value)}"${value === format ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}
          </select>
        </label>
        <label>Qualifiers
          <input type="number" min="2" max="64" step="1" value="${escapeHtml(qualifiers)}"
            data-auto-playoff-qualifiers aria-label="Qualifiers for ${escapeHtml(category.name)}">
        </label>
      </div>`;
  }).join("") : `<p class="context-text">No categories yet.</p>`;
  applyButton.disabled = !autoSchedulePreviewState
    || autoSchedulePreviewState.tournamentId !== tournament.id;
}

function readAutoScheduleOptions() {
  const value = (id) => document.getElementById(id).value.trim();
  const timeField = (id, label, required) => {
    const raw = value(id);
    if (!raw && !required) return null;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) throw new Error(`Enter a valid ${label}.`);
    return raw;
  };
  const intField = (id, label, minimum, maximum, fallback) => {
    const raw = value(id);
    if (raw === "" && fallback !== undefined) return fallback;
    const number = Number(raw);
    if (!Number.isInteger(number) || number < minimum || number > maximum) {
      throw new Error(`${label} must be a whole number between ${minimum} and ${maximum}.`);
    }
    return number;
  };
  const tournament = getSelectedTournament();
  const playoffPlan = {};
  document.querySelectorAll("#auto-schedule-playoff-plan [data-auto-playoff-category]")
    .forEach((row) => {
      const categoryId = row.dataset.autoPlayoffCategory;
      const category = tournament?.categories?.[categoryId];
      const format = row.querySelector("[data-auto-playoff-format]").value;
      const rawQualifiers = row.querySelector("[data-auto-playoff-qualifiers]").value.trim();
      let qualifiers = Number(rawQualifiers);
      if (format === "none") {
        qualifiers = Number.isInteger(qualifiers)
          ? Math.min(64, Math.max(2, qualifiers)) : 4;
      } else if (!Number.isInteger(qualifiers) || qualifiers < 2 || qualifiers > 64) {
        throw new Error(`Qualifiers for ${category?.name || "a category"} must be a whole number between 2 and 64.`);
      }
      playoffPlan[categoryId] = { format, qualifiers };
    });
  return {
    startTime: timeField("auto-schedule-start", "start time", true),
    matchDurationMinutes: intField("auto-schedule-duration", "Match duration", 1, 120),
    minRestMinutes: intField("auto-schedule-rest", "Minimum rest", 0, 120),
    // Empty string (not null) so clearing a saved optional value wins over
    // the model's saved-settings fallback.
    hallEndTime: timeField("auto-schedule-hall-end", "hall end time", false) || "",
    knockoutGapMinutes: intField("auto-schedule-knockout-gap", "Knockout break", 0, 240, 15),
    knockoutDurationMinutes: value("auto-schedule-knockout-duration") === ""
      ? "" : intField("auto-schedule-knockout-duration", "Knockout duration", 1, 120),
    fromTime: timeField("auto-schedule-from", "from time", false) || "",
    playoffPlan
  };
}

function autoScheduleMinutes(time) {
  const match = String(time || "").match(/^(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function autoScheduleAssignmentLine(tournament, assignment) {
  const when = assignment.time
    || [assignment.start, assignment.end].filter(Boolean).join("–") || "—";
  const court = assignment.courtName
    || tournament.courts?.[assignment.courtId]?.name || assignment.courtId || "No court";
  const category = tournament.categories?.[assignment.categoryId];
  let label = assignment.label || "";
  if (!label && assignment.matchId && category) {
    const match = category.matches?.[assignment.matchId]
      || category.playoffs?.matches?.[assignment.matchId];
    if (match) label = matchCode(match);
  }
  label = label || "Match";
  const extras = [];
  if (category?.name && !label.includes(category.name)) extras.push(category.name);
  if (assignment.stage && !label.toLowerCase().includes(String(assignment.stage).toLowerCase())) {
    extras.push({ group: "Group", playoff: "Playoff" }[assignment.stage]
      || stageLabel(assignment.stage));
  }
  return `<li><strong>${escapeHtml(when)} · ${escapeHtml(court)}</strong>`
    + `<span>${escapeHtml(label)}${extras.length ? ` · ${escapeHtml(extras.join(" · "))}` : ""}</span>`
    + `${assignment.reservation ? `<span class="pinned-badge">Playoff reservation</span>` : ""}</li>`;
}

function renderAutoSchedulePreview(tournament, plan, options) {
  const assignments = Array.isArray(plan.assignments) ? plan.assignments.slice() : [];
  const seen = new Set(assignments.map((a) =>
    [a.categoryId, a.matchId, a.start || a.time, a.courtId, a.label].join("|")));
  (Array.isArray(plan.reservations) ? plan.reservations : []).forEach((reservation) => {
    const entry = { ...reservation, reservation: reservation.reservation ?? true };
    const key = [entry.categoryId, entry.matchId, entry.start || entry.time,
      entry.courtId, entry.label].join("|");
    if (!seen.has(key)) { seen.add(key); assignments.push(entry); }
  });
  const startMinutes = (a) => typeof a.start === "number"
    ? a.start : autoScheduleMinutes(a.start || a.time) ?? Number.MAX_SAFE_INTEGER;
  assignments.sort((left, right) => startMinutes(left) - startMinutes(right)
    || String(left.courtName || left.courtId || "").localeCompare(String(right.courtName || right.courtId || "")));
  const unscheduled = Array.isArray(plan.unscheduled) ? plan.unscheduled : [];
  const sharedNames = Array.isArray(plan.sharedNames) ? plan.sharedNames : [];
  const finishTime = plan.finishTime
    || assignments.map((a) => a.end).filter(Boolean).sort().pop() || "";
  let overrunMinutes = null;
  if (typeof plan.hallOverrun === "number") overrunMinutes = plan.hallOverrun;
  else if (plan.hallOverrun && typeof plan.hallOverrun === "object") {
    overrunMinutes = plan.hallOverrun.minutes ?? plan.hallOverrun.overrunMinutes ?? null;
  }
  const finishMinutes = autoScheduleMinutes(finishTime);
  const hallEndMinutes = autoScheduleMinutes(options.hallEndTime);
  if (overrunMinutes === null && finishMinutes !== null && hallEndMinutes !== null
      && finishMinutes > hallEndMinutes) {
    overrunMinutes = finishMinutes - hallEndMinutes;
  }
  const hasOverrun = Boolean(plan.hallOverrun) || (overrunMinutes !== null && overrunMinutes > 0);
  const reducedRest = options.minRestMinutes > 1
    ? Math.floor(options.minRestMinutes / 2) : 0;
  const describe = (item, fallback) => {
    if (typeof item === "string") return item;
    if (!item || typeof item !== "object") return fallback;
    const name = item.label || item.name || item.matchId || fallback;
    const detail = item.reason || item.message
      || (Array.isArray(item.categories) ? item.categories.join(", ") : "")
      || (Array.isArray(item.categoryNames) ? item.categoryNames.join(", ") : "");
    return detail ? `${name} — ${detail}` : name;
  };
  // Unscheduled entries are "categoryId:stage:matchId" keys.
  const describeUnscheduled = (item) => {
    if (typeof item !== "string") return describe(item, "Match");
    const [categoryId, stage, ...rest] = item.split(":");
    const matchId = rest.join(":");
    const category = tournament.categories?.[categoryId];
    if (!category || !matchId) return item;
    const match = category.matches?.[matchId] || category.playoffs?.matches?.[matchId];
    if (match) return `${category.name} ${matchCode(match)}${match.title ? ` ${match.title}` : ""}`;
    return `${category.name} ${stage === "playoff" ? "playoff reservation" : "match"} (${matchId})`;
  };
  document.getElementById("auto-schedule-preview-area").innerHTML = `
    <h3>Preview</h3>
    <p>${assignments.length} assignment(s) · Finish ${escapeHtml(finishTime || "—")}`
    + `${unscheduled.length ? ` · ${unscheduled.length} unscheduled` : ""}</p>
    ${hasOverrun ? `<p class="auto-schedule-warning">Hall overrun: play finishes`
      + `${overrunMinutes ? ` ${escapeHtml(overrunMinutes)} minute(s)` : ""} after the hall end`
      + `${options.hallEndTime ? ` (${escapeHtml(options.hallEndTime)})` : ""}.</p>`
      + (options.minRestMinutes > 0
        ? `<button class="secondary-btn" type="button" data-auto-schedule-reduced-rest="${escapeHtml(reducedRest)}">Preview with ${reducedRest} min rest</button>`
        : "") : ""}
    ${assignments.length
      ? `<ul class="auto-schedule-assignments">${assignments.map((a) =>
          autoScheduleAssignmentLine(tournament, a)).join("")}</ul>`
      : `<p class="context-text">No assignments in this preview.</p>`}
    ${unscheduled.length ? `<h3>Unscheduled</h3><ul>${unscheduled.map((item) =>
      `<li>${escapeHtml(describeUnscheduled(item))}</li>`).join("")}</ul>` : ""}
    ${sharedNames.length ? `<h3>Shared names</h3>
      <p class="context-text">These names appear in more than one category and are treated as the same person for rest:</p>
      <ul>${sharedNames.map((item) => `<li>${escapeHtml(describe(item, "Name"))}</li>`).join("")}</ul>` : ""}
  `;
}

function previewAutoSchedule() {
  const tournament = getSelectedTournament();
  const errorElement = document.getElementById("auto-schedule-error");
  errorElement.textContent = "";
  if (!tournament) { errorElement.textContent = "Select a tournament first."; return; }
  if (typeof TournamentModel.planAutoSchedule !== "function") {
    errorElement.textContent = "Auto-schedule is not available yet.";
    return;
  }
  try {
    const options = readAutoScheduleOptions();
    const plan = TournamentModel.planAutoSchedule(tournament, options);
    autoSchedulePreviewState = {
      tournamentId: tournament.id, plan, options: JSON.parse(JSON.stringify(options))
    };
    renderAutoSchedulePreview(tournament, plan, options);
    document.getElementById("auto-schedule-apply").disabled = false;
  } catch (error) {
    clearAutoSchedulePreview();
    errorElement.textContent = error.message || "Auto-schedule preview failed.";
  }
}

function applyAutoSchedulePreview() {
  const tournament = getSelectedTournament();
  const errorElement = document.getElementById("auto-schedule-error");
  const state = autoSchedulePreviewState;
  if (!tournament || !state || state.tournamentId !== tournament.id) {
    clearAutoSchedulePreview();
    errorElement.textContent = "Preview the auto-schedule again before applying.";
    return;
  }
  const replacing = (state.plan.assignments || []).filter((assignment) => {
    if (assignment.reservation || !assignment.matchId) return false;
    const category = tournament.categories?.[assignment.categoryId];
    const match = category?.matches?.[assignment.matchId]
      || category?.playoffs?.matches?.[assignment.matchId];
    if (!match || match.scheduleLocked) return false;
    if (!(match.time || match.courtId || match.court)) return false;
    return (assignment.time && assignment.time !== match.time)
      || (assignment.courtId && assignment.courtId !== match.courtId)
      || (!assignment.time && !assignment.courtId);
  }).length;
  if (replacing && !window.confirm(
    `Auto-schedule will replace the existing time/court on ${replacing} match(es) that are not pinned. Continue?`)) {
    return;
  }
  let changed;
  try {
    changed = TournamentModel.applyAutoSchedule(tournament, state.plan, state.options);
  } catch (error) {
    if (/stale|changed|fingerprint|out.of.date|preview again/i.test(error.message || "")) {
      clearAutoSchedulePreview();
      errorElement.textContent = "The schedule changed since this preview. Please preview again.";
    } else {
      errorElement.textContent = error.message || "Auto-schedule could not be applied.";
    }
    return;
  }
  autoSchedulePreviewState = null;
  errorElement.textContent = "";
  // Absent optional settings, not null, so storage validation accepts them.
  if (tournament.scheduling) {
    if (!tournament.scheduling.hallEndTime) delete tournament.scheduling.hallEndTime;
    if (!tournament.scheduling.knockoutDurationMinutes) {
      delete tournament.scheduling.knockoutDurationMinutes;
    }
  }
  saveV2State();
  renderApplication();
  const changedCount = typeof changed === "number" ? changed
    : Array.isArray(changed) ? changed.length : null;
  document.getElementById("auto-schedule-preview-area").innerHTML =
    `<p class="context-text">Auto-schedule applied${changedCount !== null
      ? ` (${changedCount} change(s))` : ""}.</p>`;
  document.getElementById("auto-schedule-apply").disabled = true;
}

function fillPlayoffReservationsAndWarn(category) {
  const tournament = getSelectedTournament();
  if (!tournament || typeof TournamentModel.fillPlayoffReservations !== "function") return;
  try {
    const result = TournamentModel.fillPlayoffReservations(tournament, category);
    if (result?.warning) window.alert(result.warning);
  } catch (error) {
    window.alert(`Playoff reservations could not be filled: ${error.message}`);
  }
}

document.getElementById("auto-schedule-preview")
  .addEventListener("click", previewAutoSchedule);
document.getElementById("auto-schedule-apply")
  .addEventListener("click", applyAutoSchedulePreview);
document.getElementById("auto-schedule-cancel").addEventListener("click", () => {
  clearAutoSchedulePreview();
  document.getElementById("auto-schedule-error").textContent = "";
});
document.getElementById("auto-schedule-preview-area").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-auto-schedule-reduced-rest]");
  if (!button) return;
  document.getElementById("auto-schedule-rest").value = button.dataset.autoScheduleReducedRest;
  previewAutoSchedule();
});
document.getElementById("auto-schedule-playoff-plan").addEventListener("change", (event) => {
  const select = event.target.closest("[data-auto-playoff-format]");
  if (!select) return;
  const fixed = { semifinal: 4, "semifinal-third-place": 4, "top-4": 4, quarterfinal: 8 }[select.value];
  if (fixed) {
    select.closest("[data-auto-playoff-category]")
      .querySelector("[data-auto-playoff-qualifiers]").value = fixed;
  }
});
["input", "change"].forEach((type) =>
  document.getElementById("auto-schedule-panel").addEventListener(type, (event) => {
    if (event.target.closest("#auto-schedule-preview-area")) return;
    if (!autoSchedulePreviewState) return;
    autoSchedulePreviewState = null;
    document.getElementById("auto-schedule-apply").disabled = true;
    document.getElementById("auto-schedule-preview-area").innerHTML =
      `<p class="context-text">Options changed — preview again before applying.</p>`;
  }));

function renderFixtures() { renderReferees(); renderAutoSchedulePanel(); renderOrganizerMatchSearch();
  const tournament = getSelectedTournament();
  const category = getSelectedCategory();
  const context = document.getElementById("fixture-context");
  const container = document.getElementById("fixture-list");
  const form = document.getElementById("fixture-config-form");

  if (!tournament || !category) {
    context.textContent = "Select a category first.";
    container.className = "empty-state";
    container.textContent = "Approve groups before generating fixtures.";
    form.hidden = true;
    return;
  }

  form.hidden = false;
  context.textContent = `${tournament.name} / ${category.name} · ${categoryFormatLabel(category)}`;
  document.getElementById("fixture-heading").textContent = isFixedLeague(category)
    ? "Single League – Fixed Matches fixtures" : "Round-robin fixtures";
  document.getElementById("fixed-fixture-options").hidden = !isFixedLeague(category);
  document.getElementById("traditional-fixture-options").hidden = isFixedLeague(category);
  if (isFixedLeague(category)) {
    document.getElementById("fixed-matches-per-entrant").value =
      category.fixedLeague?.matchesPerEntrant || 3;
    document.getElementById("fixed-adjustment-mode").value =
      category.fixedLeague?.adjustment?.mode || "one-fewer";
    document.getElementById("fixed-adjustment-confirmed").checked = false;
    updateFixedFixtureOptions(category);
  }
  const fixtures = category.fixtures;
  const roundRobinTypeInput = document.getElementById("round-robin-type");
  roundRobinTypeInput.value = fixtures?.roundRobinType || "single";
  renderPartialFixtureOptions(category);
  const matches = Object.values(category.matches || {});
  const entrants = getCategoryEntrants(category);
  const entrantNames = Object.fromEntries(entrants.map((entrant) => [entrant.id, entrant.name]));
  const selectedTournament = getSelectedTournament();
  const courtOptions = (courtId) => renderCourtOptions(selectedTournament, courtId);
  const courtConflictIds = new Set(
    TournamentModel.findCourtConflicts(v2Store).flatMap((conflict) => conflict.matchIds)
  );

  if (isFixedLeague(category)) {
    if (!fixtures || fixtures.type !== "single-league-fixed-matches" || !matches.length) {
      container.className = "empty-state";
      container.textContent = entrants.length >= 2
        ? "No fixtures generated yet. Review feasibility and generate the league schedule."
        : "Register at least two entrants before generating fixtures.";
      return;
    }
    const rounds = Array.from(new Set(matches.map((match) => match.round))).sort((a, b) => a - b);
    const generation = category.fixedLeague?.generation || {};
    const distribution = (category.fixedLeague?.entrantIds || []).map((id) =>
      `${entrantNames[id] || id}: ${category.fixedLeague.targetDegrees[id]} matches, ${generation.byeCounts?.[id] || 0} byes`
    ).join(" · ");
    container.className = "";
    container.innerHTML = `
      <article class="list-item">
        <h3>League</h3>
        <div class="fixture-summary">
          <p>${matches.length} fixtures in ${generation.rounds || rounds.length} rounds · ${generation.repeatCount || 0} repeated-opponent fixtures</p>
          <p class="context-text">${escapeHtml(distribution)}</p>
          <p class="context-text">Minimum rounds ${generation.minimumRoundsProven ? "proven" : "not proven"} · minimum rematches ${generation.minimumRematchesProven ? "proven" : "not proven"}${generation.budgetExhausted ? " · search budget exhausted" : ""}</p>
          ${category.fixedLeague?.adjustment
            ? `<p class="context-text">Adjustment confirmed: ${escapeHtml(entrantNames[category.fixedLeague.adjustment.entrantId] || "")} plays one ${category.fixedLeague.adjustment.mode === "one-extra" ? "extra" : "fewer"} match.</p>`
            : ""}
        </div>
        ${rounds.map((round) => {
          const roundMatches = matches.filter((match) => match.round === round);
          const byes = (fixtures.byes || []).filter((bye) => bye.round === round);
          return `
            <div class="fixture-round">
              <h4>Round ${round}</h4>
              ${roundMatches.map((match, index) =>
                renderMatchEditor(match, category, entrantNames, courtOptions, courtConflictIds, index)
              ).join("")}
              ${byes.length ? `<p class="context-text">Byes: ${byes.map((bye) => escapeHtml(entrantNames[bye.entrantId] || "Unknown participant")).join(", ")}</p>` : ""}
            </div>
          `;
        }).join("")}
      </article>
    `;
    return;
  }
  if (!fixtures || !fixtures.groups || Object.keys(fixtures.groups).length === 0) {
    container.className = "empty-state";
    container.textContent = category.groupConfig?.approved
      ? "No fixtures generated yet."
      : "Approve groups before generating fixtures.";
    return;
  }

  const groupMap = category.groups || {};
  const sections = Object.entries(fixtures.groups).map(([groupId, fixtureGroup]) => {
    const group = groupMap[groupId];
    if (!group) return "";
    const groupMatches = matches.filter((match) => match.groupId === groupId);
    const rounds = Array.from(new Set(groupMatches.map((match) => `${match.leg}:${match.round}`)))
      .sort((left, right) => {
        const [leftLeg, leftRound] = left.split(":").map(Number);
        const [rightLeg, rightRound] = right.split(":").map(Number);
        return leftLeg - rightLeg || leftRound - rightRound;
      });
    const roundMarkup = rounds.map((key) => {
      const [leg, round] = key.split(":").map(Number);
      const roundMatches = groupMatches.filter((match) => match.leg === leg && match.round === round);
      const bye = fixtureGroup.byes.find((item) => item.leg === leg && item.round === round);
      return `
        <div class="fixture-round">
          <h4>${fixtures.roundRobinType === "double" ? `Leg ${leg} · ` : ""}Round ${round}</h4>
          ${roundMatches.map((match, index) =>
            renderMatchEditor(match, category, entrantNames, courtOptions, courtConflictIds, index)
          ).join("")}
          ${bye ? `<p class="context-text">Bye: ${escapeHtml(entrantNames[bye.entrantId] || "Unknown participant")}</p>` : ""}
        </div>
      `;
    }).join("");
    const byeOnly = fixtureGroup.byes.length && !rounds.length
      ? fixtureGroup.byes.map((bye) => `<p class="context-text">Bye: ${escapeHtml(entrantNames[bye.entrantId] || "Unknown participant")}</p>`).join("")
      : "";
    return `<article class="list-item"><h3>${escapeHtml(group.name)}</h3>${roundMarkup || byeOnly || `<p class="context-text">No matches required.</p>`}</article>`;
  });

  container.className = "";
  container.innerHTML = sections.join("");
  restoreMatchDrafts();
}

function renderPartialFixtureOptions(category) {
  const container = document.getElementById("partial-fixture-options");
  const isPartial = document.getElementById("round-robin-type").value === "partial";
  container.hidden = !isPartial;
  if (!isPartial) return;

  const previousValues = new Map(Array.from(
    container.querySelectorAll("[data-matches-per-team]"),
    (input) => [input.dataset.matchesPerTeam, input.value]
  ));
  container.innerHTML = Object.values(category.groups || {}).map((group) => {
    const defaultCount = group.entrantIds.length > 1
      ? Math.max(1, Math.min(
        group.entrantIds.length - 1,
        Math.floor((group.entrantIds.length - 1) / 2) + (group.entrantIds.length % 2 === 1 ? 1 : 0)
      ))
      : 0;
    const savedCount = category.fixtures?.groups?.[group.id]?.matchesPerTeam;
    const matchesPerTeam = previousValues.has(group.id)
      ? previousValues.get(group.id)
      : savedCount === undefined ? defaultCount : savedCount;
    return `
      <label>Matches per team in ${escapeHtml(group.name)} (${group.entrantIds.length} teams)
        <input type="number" min="${group.entrantIds.length > 1 ? 1 : 0}" max="${Math.max(0, group.entrantIds.length - 1)}" step="1"
          value="${escapeHtml(matchesPerTeam)}" data-matches-per-team="${escapeHtml(group.id)}" required>
      </label>
    `;
  }).join("");
}

document.getElementById("round-robin-type").addEventListener("change", () => {
  const category = getSelectedCategory();
  if (category) renderPartialFixtureOptions(category);
});

["fixed-matches-per-entrant", "fixed-adjustment-mode", "fixed-adjustment-entrant"]
  .forEach((id) => document.getElementById(id).addEventListener("input", () => {
    const category = getSelectedCategory();
    if (category && isFixedLeague(category)) updateFixedFixtureOptions(category);
  }));

document.addEventListener("click", (event) => { try { if(!event.target.closest?.("button[data-match-action]")) return;
  const button = event.target.closest("button[data-match-action]");
  if (!button) return;
  const row = button.closest(".match-editor");
  const matchId = row.dataset.matchId;
  const category = getSelectedCategory();
  const match = category && category.matches[matchId];
  if (!match) return;
  const errorElement = row.querySelector(".match-error");

  if (button.dataset.matchAction === "reschedule") {
    match.status = "scheduled";
    match.resultType = "no-result";
    match.officialScore = false;
    delete match.retainedPartialScore;
    if (isFixedLeague(category)) category.fixedLeague.cancelledResolutionConfirmed = false;
    else category.cancelledResolutionConfirmed = false;
    category.playoffs = {};
    category.champion = null;
    renderFixtures();
    renderStandings();
    renderPlayoffs();
    saveV2State();
    return;
  }
  if (button.dataset.matchAction === "unpin") {
    delete match.scheduleLocked;
    renderFixtures();
    saveV2State();
    return;
  }
  if (button.dataset.matchAction !== "save") return;
  errorElement.textContent = "Saving match…";

  const value = (field) => row.querySelector(`[data-field="${field}"]`)?.value.trim() || "";
  const scoreResult = readGameScoreInputs(row, category.scoring, match);
  if (!scoreResult.valid) {
    errorElement.textContent = scoreResult.error;
    return;
  }
  if (!isValidMatchTime(value("time"))) {
    errorElement.textContent = "Enter a valid time or time range, for example 10:00 or 10:00-10:20.";
    return;
  }

  const statusWorkflow = usesMatchStatusWorkflow(category);
  let status = statusWorkflow ? value("status") : match.status;
  let resultType = statusWorkflow ? value("result-type") : match.resultType;
  let officialScore = statusWorkflow
    ? row.querySelector('[data-field="official-score"]').checked
    : match.officialScore;
  // A decided score auto-completes as a win. Draws are never inferred from
  // an equal score: the organizer must explicitly select completed/draw.
  if (statusWorkflow && ["scheduled", "in-progress"].includes(status)
      && ["no-result","win"].includes(resultType) && scoreResult.winnerIndex !== null) {
    status = "completed";
    resultType = "win";
    officialScore = true;
  }
  if (statusWorkflow) {
    if (["scheduled", "in-progress", "suspended"].includes(status)
        && resultType !== "no-result") {
      errorElement.textContent = "Scheduled, in-progress and suspended matches must have no result.";
      return;
    }
    if (status === "cancelled" && resultType !== "no-result") {
      errorElement.textContent = "Cancelled matches must have no result and award no points.";
      return;
    }
    if (status === "completed" && resultType === "win" && scoreResult.winnerIndex === null) {
      errorElement.textContent = "Enter a decided official score for a completed win.";
      return;
    }
    if (status === "completed" && resultType === "draw" && officialScore
        && !scoreResult.enteredGamesCount) {
      errorElement.textContent = "Enter rally scores for a scored draw, or untick official rally score for an administrative draw.";
      return;
    }
    if (status === "completed" && resultType === "no-result") {
      errorElement.textContent = "A completed match must be a win or an explicit draw.";
      return;
    }
  }

  const scoreChanged = JSON.stringify(match.games || []) !== JSON.stringify(scoreResult.games)
    || match.status !== status || match.resultType !== resultType
    || Boolean(match.officialScore) !== Boolean(officialScore);
  if (scoreChanged && Object.values(category.playoffs?.matches || {}).some(m=>(m.games||[]).length)
      && !window.confirm("Changing a league-stage result will clear the current playoff bracket and its results. Continue?")) {
    return;
  }
  if (scoreChanged) {
    category.playoffs = {};
    category.champion = null;
  }
  const scheduleChanged = (match.time || "") !== value("time")
    || (match.courtId || "") !== value("court");
  Object.assign(match, {
    time: value("time"),
    courtId: value("court"),
    court: tournamentCourtName(getSelectedTournament(), value("court")),
    games: scoreResult.games,
    legacySingleGame: scoreChanged ? false : Boolean(match.legacySingleGame)
  });
  if (statusWorkflow) {
    match.status = status;
    match.resultType = resultType;
    match.winnerId = ["walkover","retirement","disqualification"].includes(resultType) ? value("winner-id") : null;
    match.officialScore = status === "cancelled" ? false
      : status === "completed" ? resultType === "win" || officialScore : officialScore;
    if (scoreResult.enteredGamesCount && !match.officialScore) {
      match.retainedPartialScore = true;
    } else {
      delete match.retainedPartialScore;
    }
    if (status === "cancelled") {
      if (isFixedLeague(category)) category.fixedLeague.cancelledResolutionConfirmed = false;
      else category.cancelledResolutionConfirmed = false;
    }
  }
  const _ra={main:value("referee-main")||null,assistants:[value("referee-a1"),value("referee-a2")].filter(Boolean)};
  const _re=TournamentModel.validateRefereeAssignment(getSelectedTournament(),match,_ra);
  if(_re){errorElement.textContent=_re;return;}
  match.referees=_ra;
  if (scheduleChanged) match.scheduleLocked = true;
  matchDrafts.delete(matchId);
  saveV2State();
  renderFixtures();
  renderStandings();
  renderPlayoffs();
} catch (error) { const row=event.target.closest(".match-editor"); const el=row?.querySelector(".match-error"); if(el) el.textContent=`Save failed: ${error.message}`; }
});

document.getElementById("fixture-config-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const category = getSelectedCategory();
  const errorElement = document.getElementById("fixture-error");
  if (!category) {
    errorElement.textContent = "Select a category first.";
    return;
  }
  if (isFixedLeague(category)) {
    const entrants = getCategoryEntrants(category);
    const matchesPerEntrant = Number(document.getElementById("fixed-matches-per-entrant").value);
    const plan = TournamentModel.planFixedLeagueSchedule(
      entrants.map((entrant) => entrant.id),
      matchesPerEntrant
    );
    let adjustment = null;
    if (plan.status === "adjustment-required") {
      adjustment = {
        mode: document.getElementById("fixed-adjustment-mode").value,
        entrantId: document.getElementById("fixed-adjustment-entrant").value,
        confirmed: document.getElementById("fixed-adjustment-confirmed").checked
      };
      if (!adjustment.confirmed) {
        errorElement.textContent = "Choose the adjusted entrant and tick the confirmation before generating fixtures.";
        updateFixedFixtureOptions(category);
        return;
      }
    } else if (plan.status !== "ready") {
      errorElement.textContent = plan.error;
      updateFixedFixtureOptions(category);
      return;
    }
    const seed = (category.fixedLeague?.generation?.seed || 0) + 1;
    const generated = TournamentModel.generateFixedLeagueSchedule(
      entrants.map((entrant) => entrant.id),
      matchesPerEntrant,
      { adjustment, seed }
    );
    if (generated.status !== "ready") {
      errorElement.textContent = generated.error || "A valid schedule could not be generated.";
      return;
    }
    const reconciled = TournamentModel.reconcileMatches(
      category.matches, generated.matches, TournamentModel.fixedMatchLogicalKey);
    const playoffScored = Object.values(category.playoffs?.matches || {}).some(TournamentModel.matchHasScore);
    if (reconciled.removedScored.length || playoffScored) {
      if (!window.confirm("Regenerating would remove scored matches and/or the scored playoff bracket. Unchanged fixtures keep their match numbers and scores. Continue?")) return;
    } else if (Object.keys(category.matches || {}).length
        && !window.confirm("Regenerate fixtures? Unchanged fixtures keep their match numbers and scores; new fixtures receive new numbers.")) {
      return;
    }
    category.fixedLeague = {
      matchesPerEntrant,
      entrantIds: generated.entrantIds,
      targetDegrees: generated.targetDegrees,
      adjustment: generated.adjustment,
      generation: generated.metadata,
      cancelledResolutionConfirmed: false
    };
    category.fixtures = {
      type: "single-league-fixed-matches",
      rounds: generated.metadata.rounds,
      byes: generated.byes
    };
    category.matches = reconciled.matches;
    assignNumbersForSelectedTournament();
    category.groups = {};
    category.playoffs = {};
    category.champion = null;
    errorElement.textContent = "";
    renderGroups();
    renderFixtures();
    renderStandings();
    renderPlayoffs();
    saveV2State();
    return;
  }
  if (!category.groupConfig?.approved) {
    errorElement.textContent = "Approve group assignments before generating fixtures.";
    return;
  }

  const roundRobinType = document.getElementById("round-robin-type").value;
  if (!["single", "double", "partial"].includes(roundRobinType)) {
    errorElement.textContent = "Choose a valid round-robin format.";
    return;
  }

  const fixtureGroups = {};
  const matches = {};
  const partialMatchCounts = new Map(Array.from(
    document.querySelectorAll("[data-matches-per-team]"),
    (input) => [input.dataset.matchesPerTeam, Number(input.value)]
  ));
  try {
    Object.values(category.groups).forEach((group) => {
      let schedule;
      if (roundRobinType === "partial") {
        const matchesPerTeam = partialMatchCounts.get(group.id);
        if (matchesPerTeam === undefined) throw new Error(`Enter a match count for ${group.name}.`);
        const configurationError = TournamentModel.validatePartialRoundRobinConfiguration(
          group.entrantIds.length,
          matchesPerTeam
        );
        if (configurationError) throw new Error(`${group.name}: ${configurationError}`);
        schedule = TournamentModel.generatePartialRoundRobin(group, matchesPerTeam);
      } else {
        schedule = TournamentModel.generateRoundRobin(group, roundRobinType);
      }
      fixtureGroups[group.id] = {
        rounds: schedule.rounds ?? (schedule.matches.length
          ? Math.max(...schedule.matches.map((match) => match.round))
          : schedule.byes.length),
        byes: schedule.byes,
        ...(roundRobinType === "partial"
          ? { roundRobinType, matchesPerTeam: partialMatchCounts.get(group.id) }
          : {})
      };
      schedule.matches.forEach((match) => { matches[match.id] = match; });
    });
  } catch (error) {
    errorElement.textContent = error.message;
    return;
  }

  const reconciled = TournamentModel.reconcileMatches(
    category.matches, Object.values(matches), TournamentModel.groupMatchLogicalKey);
  const playoffScored = Object.values(category.playoffs?.matches || {}).some(TournamentModel.matchHasScore);
  if (reconciled.removedScored.length || playoffScored) {
    if (!window.confirm("Regenerating would remove scored matches and/or the scored playoff bracket. Unchanged fixtures keep their match numbers and scores. Continue?")) return;
  } else if (Object.keys(category.matches || {}).length
      && !window.confirm("Regenerate fixtures? Unchanged fixtures keep their match numbers and scores; new fixtures receive new numbers.")) {
    return;
  }

  category.fixtures = {
    type: "round-robin",
    roundRobinType,
    groups: fixtureGroups
  };
  category.matches = reconciled.matches;
  assignNumbersForSelectedTournament();
  category.playoffs = {};
  category.champion = null;
  errorElement.textContent = "";
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

const tieBreakerLabels = {
  matchPoints: "Match points",
  pointDifference: "Rally-point difference",
  headToHead: "Head-to-head",
  pointsScored: "Total rally points",
  matchWins: "Wins"
};

function fillTieBreakerSelects(prefix, order, options, disabled) {
  options.forEach(([value], index) => {
    const select = document.getElementById(`${prefix}-${index + 1}`);
    if (!select) return;
    select.innerHTML = options.map(([optionValue, optionLabel]) =>
      `<option value="${optionValue}">${optionLabel}</option>`).join("");
    select.value = order[index];
    select.dataset.previousValue = order[index];
    select.disabled = disabled(index);
  });
}

function policyTwoTieBreakerOptions() {
  return TournamentModel.defaultTieBreakers()
    .map((value) => [value, tieBreakerLabels[value]]);
}

function readTieBreakerSelects(prefix) {
  return Array.from({ length: 5 }, (_, index) =>
    document.getElementById(`${prefix}-${index + 1}`).value);
}

// Choosing a criterion that is already used at another priority swaps the
// two priorities instead of creating a duplicate.
function swapTieBreakerSelection(prefix, select) {
  const previous = select.dataset.previousValue;
  const chosen = select.value;
  if (previous && chosen !== previous) {
    for (let index = 1; index <= 5; index += 1) {
      const other = document.getElementById(`${prefix}-${index}`);
      if (other && other !== select && other.value === chosen) {
        other.value = previous;
        other.dataset.previousValue = previous;
        break;
      }
    }
  }
  select.dataset.previousValue = chosen;
}

for (const prefix of ["tie-breaker", "tournament-tie-breaker"]) {
  for (let index = 2; index <= 5; index += 1) {
    document.getElementById(`${prefix}-${index}`)?.addEventListener("change", (event) => {
      if (prefix === "tie-breaker"
          && getSelectedCategory()?.scoring.policyVersion !== 2) return;
      swapTieBreakerSelection(prefix, event.target);
    });
  }
}

document.getElementById("use-tournament-tie-breakers")?.addEventListener("change", (event) => {
  const category = getSelectedCategory();
  const tournament = getSelectedTournament();
  if (!category || category.scoring.policyVersion !== 2) return;
  const useDefault = event.target.checked;
  if (useDefault && tournament) {
    fillTieBreakerSelects("tie-breaker",
      TournamentModel.tournamentTieBreakers(tournament),
      policyTwoTieBreakerOptions(), () => true);
  } else {
    for (let index = 2; index <= 5; index += 1) {
      document.getElementById(`tie-breaker-${index}`).disabled = false;
    }
    document.getElementById("tie-breaker-1").disabled = true;
  }
});

function renderTournamentTieBreakers() {
  const tournament = getSelectedTournament();
  const form = document.getElementById("tournament-tie-breaker-form");
  const context = document.getElementById("tournament-tie-breaker-context");
  if (!form || !context) return;
  form.hidden = !tournament;
  if (!tournament) {
    context.textContent = "Select a tournament first.";
    return;
  }
  const followers = Object.values(tournament.categories || {})
    .filter((category) => TournamentModel.categoryUsesTournamentTieBreakers(category));
  context.textContent = `Default for ${tournament.name}: ${followers.length} `
    + `categor${followers.length === 1 ? "y follows" : "ies follow"} it`
    + `${followers.length ? ` (${followers.map((category) => category.name).join(", ")})` : ""}.`;
  fillTieBreakerSelects("tournament-tie-breaker",
    TournamentModel.tournamentTieBreakers(tournament),
    policyTwoTieBreakerOptions(), (index) => index === 0);
}

// Standings order, unresolved tie blocks and the qualifier cut for every
// scope of a category; used to tell whether a tie-breaker change can move
// standings/qualifiers (and therefore must clear an existing bracket).
function categoryRankingSnapshot(category) {
  const positions = category.qualification?.qualifyingPositions || 0;
  const scopes = TournamentModel.isFixedLeagueCategory(category)
    ? [null]
    : Object.values(category.groups || {});
  const snapshotScopes = scopes.length ? scopes : [null];
  return JSON.stringify(snapshotScopes.map((group) => {
    const standings = TournamentModel.calculateStandings(category, group);
    return {
      groupId: group ? group.id : null,
      order: standings.map((entry) => entry.id),
      ties: TournamentModel.getStandingsTieGroups(category, group)
        .map((tie) => ({ ids: tie.entrantIds.slice().sort(), resolved: tie.resolved })),
      qualifiers: standings.slice(0, positions).map((entry) => entry.id)
    };
  }));
}

function rankingChangesWithScoring(category, scoring) {
  const before = categoryRankingSnapshot(category);
  const tentative = JSON.parse(JSON.stringify(category));
  tentative.scoring = JSON.parse(JSON.stringify(scoring));
  return categoryRankingSnapshot(tentative) !== before;
}

document.getElementById("tournament-tie-breaker-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const tournament = getSelectedTournament();
  const errorElement = document.getElementById("tournament-tie-breaker-error");
  if (!tournament) return;
  const order = readTieBreakerSelects("tournament-tie-breaker");
  if (!TournamentModel.isValidTieBreakerOrder(order)) {
    errorElement.textContent = "Choose each tie-breaker exactly once, with match points first.";
    return;
  }
  const affected = TournamentModel.tournamentTieBreakerFollowers(tournament, order);
  if (!affected.length) {
    errorElement.textContent = "That is already the tournament default for every following category.";
    return;
  }
  const clearing = affected.filter((category) =>
    Object.keys(category.playoffs?.matches || {}).length > 0
    && rankingChangesWithScoring(category, { ...category.scoring, tieBreakers: order }));
  const message = `Save this tie-breaker default for ${tournament.name}? `
    + `Affected categories: ${affected.map((category) => category.name).join(", ")}.`
    + (clearing.length
      ? ` Standings or qualifiers change in ${clearing.map((category) => category.name).join(", ")}, `
        + "so their current playoff brackets and results will be cleared."
      : "");
  if (!window.confirm(message)) return;
  TournamentModel.applyTournamentTieBreakers(tournament, order);
  clearing.forEach((category) => {
    category.playoffs = {};
    category.champion = null;
  });
  errorElement.textContent = "";
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

function renderStandings() {
  const tournament = getSelectedTournament();
  const category = getSelectedCategory();
  const context = document.getElementById("standings-context");
  const container = document.getElementById("standings-list");
  const form = document.getElementById("scoring-form");
  const championBanner = document.getElementById("league-champion-banner");

  renderTournamentTieBreakers();
  if (!tournament || !category) {
    context.textContent = "Select a category first.";
    document.getElementById("settings-context").textContent = "Select a category first.";
    container.className = "empty-state";
    container.textContent = "Select a category to view standings.";
    form.hidden = true;
    championBanner.hidden = true;
    return;
  }

  context.textContent = `${tournament.name} / ${category.name}`;
  document.getElementById("settings-context").textContent =
    `Configuring category: ${tournament.name} / ${category.name}`;
  form.hidden = false;
  document.getElementById("game-points-to-win").value = category.scoring.gamePointsToWin;
  document.getElementById("games-per-match").value = category.scoring.gamesPerMatch;
  document.getElementById("winning-margin").value = category.scoring.winningMargin;
  document.getElementById("maximum-points").value = category.scoring.maxPoints ?? "";
  document.getElementById("win-points").value = category.scoring.winPoints;
  document.getElementById("draw-points").value = category.scoring.drawPoints;
  document.getElementById("loss-points").value = category.scoring.lossPoints;
  TournamentModel.scoringStages.forEach((stage) => {
    const f = TournamentModel.scoringForStage(category.scoring, stage);
    document.getElementById(`stage-${stage}-games`).value = [1, 3].includes(f.gamesPerMatch) ? f.gamesPerMatch : 3;
    document.getElementById(`stage-${stage}-target`).value = f.gamePointsToWin;
    document.getElementById(`stage-${stage}-margin`).value = Math.max(1, f.winningMargin);
    document.getElementById(`stage-${stage}-max`).value = f.maxPoints ?? "";
  });
  const leagueResult = TournamentModel.getLeagueResult(category);
  const entrants = getCategoryEntrants(category);
  championBanner.hidden = leagueResult.status === "not-ready";
  const multiGroup = category.format !== "single-league-fixed-matches" && Object.keys(category.groups||{}).length>1;
  const championText = leagueResult.status === "complete"
    ? `League champion: ${entrants.find((entrant) => entrant.id === leagueResult.championId)?.name || "Unknown participant"}`
    : leagueResult.status === "tied" && multiGroup
      ? "Group stage complete. The playoff final will determine the champion."
      : leagueResult.status === "tied"
      ? "League champion undecided: the top standings are tied after all tie-breakers; manual resolution is required."
      : leagueResult.status === "cancelled-confirmation-required"
        ? "Cancelled fixtures remain. Reschedule them, or explicitly confirm they will not be rescheduled before completing the league."
        : TournamentModel.isFixedLeagueCategory(category)
          ? "League champion pending: resolve every scheduled, in-progress or suspended fixture."
          : "League champion pending: complete every group-stage match.";
  const leagueTie = multiGroup ? null : leagueResult.standings
    ? TournamentModel.getStandingsTieGroups(category)
      .find((tie) => tie.entrantIds.includes(leagueResult.standings[0].id))
    : null;
  championBanner.innerHTML = `${escapeHtml(championText)}
    ${leagueResult.status === "cancelled-confirmation-required"
      ? `<div class="form-actions"><button class="small-btn" type="button" data-confirm-cancelled>
          Confirm cancelled fixtures will not be rescheduled
        </button></div>`
      : ""}
    ${leagueTie ? renderTieResolutionForm("league", null, leagueTie) : ""}`;
  const policyTwo = category.scoring.policyVersion === 2;
  const useTournamentDefault = policyTwo
    && TournamentModel.tieBreakerSource(category.scoring) === "tournament";
  const effectiveOrder = policyTwo
    ? TournamentModel.effectiveTieBreakers(category.scoring)
    : TournamentModel.legacyTieBreakers();
  document.getElementById("scoring-policy-note").textContent = policyTwo
    ? `Scoring policy v2: win 2, draw 1, loss 0. Tie-breakers: `
      + `${effectiveOrder.map((key) => tieBreakerLabels[key].toLowerCase()).join(", ")}, `
      + `then manual resolution. Head-to-head applies only when exactly two entrants `
      + `are tied at that step. Order source: `
      + `${useTournamentDefault ? "tournament default" : "this category"}.`
    : "This existing category uses its saved legacy scoring policy. Historical standings will not change unless you explicitly adopt policy v2.";
  document.getElementById("adopt-scoring-policy").hidden = policyTwo;
  ["win-points", "draw-points", "loss-points"].forEach((id) => {
    document.getElementById(id).disabled = policyTwo;
  });
  const useDefaultCheckbox = document.getElementById("use-tournament-tie-breakers");
  useDefaultCheckbox.checked = useTournamentDefault;
  useDefaultCheckbox.disabled = !policyTwo;
  useDefaultCheckbox.closest("label").hidden = !policyTwo;
  const tieBreakerOptions = policyTwo
    ? policyTwoTieBreakerOptions()
    : [
      ["matchPoints", "Match points"],
      ["matchWins", "Match wins"],
      ["gameDifference", "Game difference"],
      ["pointDifference", "Point difference"],
      ["pointsScored", "Points scored"]
    ];
  const tieBreakers = category.scoring.tieBreakers
    || tieBreakerOptions.map(([value]) => value);
  // Policy v2: match points is fixed first; the other priorities are
  // editable unless the category follows the tournament default.
  // Legacy categories keep their saved order display unchanged.
  fillTieBreakerSelects("tie-breaker", tieBreakers, tieBreakerOptions,
    (index) => policyTwo && (index === 0 || useTournamentDefault));
  const groups = Object.values(category.groups || {});
  const qualifierIds = new Set(category.playoffs?.qualifierIds || []);

  if (TournamentModel.isFixedLeagueCategory(category)) {
    const standings = TournamentModel.calculateStandings(category);
    const tieForms = TournamentModel.getStandingsTieGroups(category)
      .map((tie) => renderTieResolutionForm("league", null, tie))
      .join("");
    container.className = "";
    container.innerHTML = `
      <section class="card standings-group">
        <h3>League standings</h3>
        <table>
          <thead><tr><th>#</th><th style="text-align:left">Participant</th><th>P</th><th>W</th><th>D</th><th>L</th><th>MP</th><th>GW</th><th>GL</th><th>GD</th><th>PF</th><th>PC</th><th>PD</th></tr></thead>
          <tbody>
            ${standings.map((entry, index) => `
              <tr>
                <td>${index + 1}</td>
                <td class="team-cell">${escapeHtml(entry.name)}${qualifierIds.has(entry.id) ? ' <span class="context-text">(Qualified)</span>' : ""}</td>
                <td>${entry.played}</td><td>${entry.wins}</td><td>${entry.draws}</td><td>${entry.losses}</td>
                <td>${entry.matchPoints}</td><td>${entry.gamesWon}</td><td>${entry.gamesLost}</td><td>${entry.gameDifference > 0 ? `+${entry.gameDifference}` : entry.gameDifference}</td>
                <td>${entry.pointsFor}</td><td>${entry.pointsAgainst}</td><td>${entry.pointDifference > 0 ? `+${entry.pointDifference}` : entry.pointDifference}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        ${tieForms}
      </section>
    `;
    return;
  }
  if (!groups.length) {
    container.className = "empty-state";
    container.textContent = "Configure groups to view category standings.";
    return;
  }
  container.className = "";
  container.innerHTML = groups.map((group) => {
    const standings = TournamentModel.calculateStandings(category, group);
    const tieForms = TournamentModel.getStandingsTieGroups(category, group)
      .map((tie) => renderTieResolutionForm("group", group, tie))
      .join("");
    return `
      <section class="card standings-group">
        <h3>${escapeHtml(group.name)}</h3>
        <table>
          <thead><tr><th>#</th><th style="text-align:left">Participant</th><th>P</th><th>W</th><th>D</th><th>L</th><th>MP</th><th>GW</th><th>GL</th><th>GD</th><th>PF</th><th>PC</th><th>PD</th></tr></thead>
          <tbody>
            ${standings.map((entry, index) => `
              <tr>
                <td>${index + 1}</td>
                <td class="team-cell">${escapeHtml(entry.name)}${qualifierIds.has(entry.id) ? ' <span class="context-text">(Qualified)</span>' : ""}</td>
                <td>${entry.played}</td><td>${entry.wins}</td><td>${entry.draws}</td><td>${entry.losses}</td>
                <td>${entry.matchPoints}</td><td>${entry.gamesWon}</td><td>${entry.gamesLost}</td><td>${entry.gameDifference > 0 ? `+${entry.gameDifference}` : entry.gameDifference}</td>
                <td>${entry.pointsFor}</td><td>${entry.pointsAgainst}</td><td>${entry.pointDifference > 0 ? `+${entry.pointDifference}` : entry.pointDifference}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        ${tieForms}
      </section>
    `;
  }).join("");
}

function renderTieResolutionForm(scope, group, tie) {
  const selectedOrder = tie.order;
  return `
    <form class="tie-resolution-form" data-tie-resolution-form data-tie-scope="${scope}"
      data-group-id="${escapeHtml(group ? group.id : "")}">
      <h4>Manual tie resolution</h4>
      <p class="context-text">Choose the ranking from highest to lowest.</p>
      ${tie.entries.map((entry, index) => `
        <label>Position ${index + 1}
          <select data-tie-rank required>
            ${tie.entries.map((option) => `
              <option value="${escapeHtml(option.id)}" ${selectedOrder[index] === option.id ? "selected" : ""}>
                ${escapeHtml(option.name)}
              </option>
            `).join("")}
          </select>
        </label>
      `).join("")}
      <button class="small-btn" type="submit">Save manual order</button>
      <p class="form-error" data-tie-error role="alert"></p>
    </form>
  `;
}

document.getElementById("standings").addEventListener("click", (event) => {
  if (!event.target.closest("button[data-confirm-cancelled]")) return;
  const category = getSelectedCategory();
  if (!category) return;
  if (!window.confirm("Confirm cancelled fixtures will not be rescheduled? They award zero points and will not count as played.")) return;
  if (isFixedLeague(category)) category.fixedLeague.cancelledResolutionConfirmed = true;
  else category.cancelledResolutionConfirmed = true;
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

document.getElementById("standings").addEventListener("submit", (event) => {
  const form = event.target.closest("form[data-tie-resolution-form]");
  if (!form) return;
  event.preventDefault();

  const category = getSelectedCategory();
  const group = form.dataset.tieScope === "group" && category
    ? category.groups[form.dataset.groupId]
    : null;
  const errorElement = form.querySelector("[data-tie-error]");
  if (!category || (form.dataset.tieScope === "group" && !group)) {
    errorElement.textContent = "The selected category or group is no longer available.";
    return;
  }
  const order = Array.from(form.querySelectorAll("[data-tie-rank]"), (select) => select.value);
  if (new Set(order).size !== order.length) {
    errorElement.textContent = "Choose each tied participant exactly once.";
    return;
  }

  const currentTie = TournamentModel.getStandingsTieGroups(category, group)
    .find((tie) => tie.entrantIds.length === order.length
      && tie.entrantIds.every((id) => order.includes(id)));
  const orderChanged = !currentTie || !currentTie.resolved
    || currentTie.order.some((id, index) => id !== order[index]);
  const hasPlayoffBracket = Object.keys(category.playoffs?.matches || {}).length > 0;
  if (hasPlayoffBracket && orderChanged
      && !window.confirm("Changing a manual ranking will clear the current playoff bracket and results. Continue?")) {
    return;
  }
  if (!orderChanged) return;
  try {
    TournamentModel.setManualTieResolution(category, group, order);
  } catch (error) {
    errorElement.textContent = error.message;
    return;
  }
  if (hasPlayoffBracket && orderChanged) {
    category.playoffs = {};
    category.champion = null;
  }
  renderStandings();
  renderPlayoffs();
  saveV2State();
});


// Base scoring fields are the group-stage format; keep both views in sync.
[["game-points-to-win","stage-group-target"],["games-per-match","stage-group-games"],
 ["winning-margin","stage-group-margin"],["maximum-points","stage-group-max"]].forEach(([a,b])=>{
  document.getElementById(a)?.addEventListener("input",(e)=>{document.getElementById(b).value=e.target.value;});
  document.getElementById(b)?.addEventListener("input",(e)=>{document.getElementById(a).value=e.target.value;});
});
document.getElementById("scoring-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const category = getSelectedCategory();
  const errorElement = document.getElementById("scoring-error");
  if (!category) return;

  const values = {
    gamePointsToWin: Number(document.getElementById("game-points-to-win").value),
    gamesPerMatch: Number(document.getElementById("games-per-match").value),
    winningMargin: Number(document.getElementById("winning-margin").value),
    maxPoints: document.getElementById("maximum-points").value.trim()
      ? Number(document.getElementById("maximum-points").value)
      : null,
    winPoints: Number(document.getElementById("win-points").value),
    drawPoints: Number(document.getElementById("draw-points").value),
    lossPoints: Number(document.getElementById("loss-points").value),
    tieBreakers: Array.from({ length: 5 }, (_, index) =>
      document.getElementById(`tie-breaker-${index + 1}`).value
    ),
    ...(category.scoring.policyVersion === 2 ? { policyVersion: 2 } : {}),
    stageFormats: Object.fromEntries(TournamentModel.scoringStages.map((stage) => [stage, {
      gamesPerMatch: Number(document.getElementById(`stage-${stage}-games`).value),
      gamePointsToWin: Number(document.getElementById(`stage-${stage}-target`).value),
      winningMargin: Number(document.getElementById(`stage-${stage}-margin`).value),
      maxPoints: document.getElementById(`stage-${stage}-max`).value.trim()
        ? Number(document.getElementById(`stage-${stage}-max`).value) : null
    }]))
  };
  Object.assign(values, values.stageFormats.group);
  if (values.policyVersion === 2) {
    values.winPoints = 2;
    values.drawPoints = 1;
    values.lossPoints = 0;
    const tournament = getSelectedTournament();
    if (document.getElementById("use-tournament-tie-breakers").checked) {
      values.tieBreakers = TournamentModel.tournamentTieBreakers(tournament);
      // Preserve a missing source (meaning tournament default) on save;
      // only an explicit category-owned order is materialised, and
      // switching back from it records the tournament source explicitly.
      if (category.scoring.tieBreakerSource !== undefined) {
        values.tieBreakerSource = "tournament";
      }
    } else {
      values.tieBreakerSource = "category";
    }
  }
  const validationError = TournamentModel.validateScoringConfig(values);
  if (validationError) {
    errorElement.textContent = validationError;
    return;
  }

  const oldScoring = category.scoring;
  const gameRulesChanged = ["gamePointsToWin", "gamesPerMatch", "winningMargin", "maxPoints"]
    .some((key) => oldScoring[key] !== values[key])
    || JSON.stringify(oldScoring.stageFormats || null) !== JSON.stringify(values.stageFormats);
  const defaultTieBreakers = oldScoring.policyVersion === 2
    ? TournamentModel.defaultTieBreakers()
    : TournamentModel.legacyTieBreakers();
  const oldTieBreakers = oldScoring.tieBreakers || defaultTieBreakers;
  const tieBreakersChanged =
    JSON.stringify(oldTieBreakers) !== JSON.stringify(values.tieBreakers);
  const matchPointsChanged = ["winPoints", "drawPoints", "lossPoints"]
    .some((key) => oldScoring[key] !== values[key]);
  const hasSavedScores = Object.values(category.matches || {}).some((match) =>
    (match.games || []).length > 0 || match.legacySingleGame
  );
  const hasPlayoffBracket = Object.keys(category.playoffs?.matches || {}).length > 0;
  if (gameRulesChanged && hasSavedScores) {
    if (!window.confirm("Changing game rules will clear group-stage scores and the current playoff bracket/results. Continue?")) return;
    Object.values(category.matches).forEach((match) => {
      match.games = [];
      match.legacySingleGame = false;
      if (match.status !== undefined) {
        match.status = "scheduled";
        match.resultType = "no-result";
        match.officialScore = false;
        delete match.retainedPartialScore;
      }
    });
    category.playoffs = {};
    category.champion = null;
  } else if (hasPlayoffBracket && (gameRulesChanged || matchPointsChanged
      || (tieBreakersChanged && rankingChangesWithScoring(category, values)))) {
    if (!window.confirm("Changing scoring rules will clear the current playoff bracket and its results. Continue?")) return;
    category.playoffs = {};
    category.champion = null;
  }
  category.scoring = values;
  errorElement.textContent = "";
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

document.getElementById("adopt-scoring-policy").addEventListener("click", () => {
  const category = getSelectedCategory();
  const tournament = getSelectedTournament();
  if (!category || category.scoring.policyVersion === 2) return;
  const hasPlayoffs = Object.keys(category.playoffs?.matches || {}).length > 0;
  if (!window.confirm(`Adopt scoring policy v2 for ${category.name}? Standings will use win 2, draw 1, loss 0 and the tournament tie-breaker default.${hasPlayoffs ? " The current playoff bracket and results will be cleared." : ""}`)) return;
  category.scoring = {
    ...category.scoring,
    winPoints: 2,
    drawPoints: 1,
    lossPoints: 0,
    policyVersion: 2,
    tieBreakers: TournamentModel.tournamentTieBreakers(tournament)
  };
  delete category.scoring.tieBreakerSource;
  Object.values(category.matches || {}).forEach((match) => {
    if (match.status === undefined) {
      const result = TournamentModel.getMatchResult(match, category.scoring);
      match.status = result.status;
      match.resultType = result.resultType || "no-result";
      match.officialScore = Boolean(result.officialScore);
    }
  });
  if (hasPlayoffs) {
    category.playoffs = {};
    category.champion = null;
  }
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

function renderPlayoffs() {
  const tournament = getSelectedTournament();
  const category = getSelectedCategory();
  const context = document.getElementById("playoff-context");
  const form = document.getElementById("playoff-config-form");
  const container = document.getElementById("playoff-list");
  const championBanner = document.getElementById("champion-banner");

  if (!tournament || !category) {
    context.textContent = "Select a category first.";
    form.hidden = true;
    container.className = "empty-state";
    container.textContent = "Complete group matches before qualifying players.";
    championBanner.hidden = true;
    document.getElementById("qualifier-total").textContent = "";
    document.getElementById("playoff-format-error").textContent = "";
    return;
  }

  form.hidden = false;
  context.textContent = `${tournament.name} / ${category.name} · ${categoryFormatLabel(category)}`;
  document.getElementById("qualifying-positions-label").textContent = isFixedLeague(category)
    ? "Total qualifiers from league standings" : "Qualifiers from each group";
  document.getElementById("qualifying-positions").value = category.qualification.qualifyingPositions;
  document.getElementById("playoff-format").value = ["top-4", "semifinal", "semifinal-third-place", "quarterfinal"]
    .includes(category.playoffFormat)
    ? category.playoffFormat
    : "single-elimination";
  updateQualificationPreview();
  const playoffs = category.playoffs;
  if (!playoffs || !playoffs.matches || Object.keys(playoffs.matches).length === 0) {
    container.className = "empty-state";
    const allDone = Object.values(category.matches||{}).length>0 && Object.values(category.matches).every(m=>["completed","cancelled"].includes(m.status));
    container.textContent = allDone ? "Group/league matches complete. Generate playoffs above." : isFixedLeague(category)
      ? "Complete and resolve the league before qualifying entrants."
      : "Complete group matches before qualifying players.";
    championBanner.hidden = true;
    return;
  }

  const entrants = getCategoryEntrants(category);
  const entrantNames = Object.fromEntries(entrants.map((entrant) => [entrant.id, entrant.name]));
  const matches = Object.values(playoffs.matches).sort((left, right) => left.round - right.round || left.id.localeCompare(right.id));
  const finalMatch = matches.reduce((last, match) => !last || match.round > last.round ? match : last, null);
  const championId = TournamentModel.getPlayoffWinner(playoffs, finalMatch);
  category.champion = championId;
  championBanner.hidden = !championId;
  championBanner.textContent = championId ? `Champion: ${entrantNames[championId] || "Unknown participant"}` : "";

  const rounds = Array.from(new Set(matches.map((match) => match.round)));
  const courtConflictIds = new Set(
    TournamentModel.findCourtConflicts(v2Store).flatMap((conflict) => conflict.matchIds)
  );
  container.className = "";
  container.innerHTML = rounds.map((round) => `
    <section class="playoff-round">
      <h3>${getPlayoffRoundHeading(playoffs.format, round, Math.max(...rounds))}</h3>
      ${matches.filter((match) => match.round === round).map((match) => {
        const firstId = TournamentModel.resolvePlayoffParticipant(playoffs, match.t1);
        const secondId = TournamentModel.resolvePlayoffParticipant(playoffs, match.t2);
        const firstName = firstId ? entrantNames[firstId] || "Unknown participant" : "TBD";
        const secondName = secondId ? entrantNames[secondId] || "Unknown participant" : "TBD";
        const isBye = (match.t1 === null && Boolean(secondId))
          || (match.t2 === null && Boolean(firstId));
        const isReady = Boolean(firstId && secondId && firstId !== secondId);
        return `
          <div class="match-editor" data-playoff-match-id="${escapeHtml(match.id)}" data-match-number="${escapeHtml(TournamentModel.matchNumberOf(match) || "")}">
            <h4><span class="match-code">${escapeHtml(matchCode(match))}</span> · ${escapeHtml(category.name)} · ${escapeHtml(match.title)}${pinnedBadge(match)}</h4>
            ${match.scheduleLocked
              ? `<button class="small-btn" type="button" data-playoff-action="unpin">Unpin</button>`
              : ""}
            ${isBye ? `<p class="context-text">${escapeHtml(firstId ? firstName : secondName)} receives a bye and advances.</p>` : ""}
            <p class="fixture-match"><span>${escapeHtml(firstName)}</span><strong>vs</strong><span>${escapeHtml(secondName)}</span></p>
            ${isReady ? `
              <div class="match-fields">
                ${renderMatchTimeField(match)}
                <label>Court<select data-field="court">${renderCourtOptions(tournament, match.courtId)}</select></label>
              </div>
              ${courtConflictIds.has(match.id) ? `<p class="form-error">Court scheduling conflict: another match uses this court at an overlapping time.</p>` : ""}
              ${renderGameScoreRows(match, playoffs.scoring || category.scoring, firstName, secondName)}
              ${renderMatchSummary(match, playoffs.scoring || category.scoring, firstName, secondName)}
              <button class="small-btn" type="button" data-playoff-action="save">Save match</button>
              <p class="match-error" role="alert"></p>
            ` : ""}
          </div>
        `;
      }).join("")}
    </section>
  `).join("");
}

function getPlayoffRoundHeading(format, round, finalRound) {
  if (format === "top-4") return `Playoff stage ${round}`;
  if (format === "semifinal" || format === "semifinal-third-place") return round === 1 ? "Semifinals" : "Final / third-place";
  if (format === "quarterfinal") {
    return round === 1 ? "Quarterfinals" : round === 2 ? "Semifinals" : "Final";
  }
  return round === finalRound ? "Final round" : `Round ${round}`;
}

function renderDashboard() {
  const tournament = getSelectedTournament();
  const context = document.getElementById("dashboard-context");
  const container = document.getElementById("dashboard-content");
  const exportButton = document.getElementById("export-tournament-csv");
  const errorElement = document.getElementById("dashboard-export-error");
  errorElement.textContent = "";
  if (!tournament) {
    context.textContent = "Select a tournament first.";
    container.className = "empty-state";
    container.textContent = "Select a tournament to view its read-only dashboard.";
    exportButton.disabled = true;
    return;
  }

  exportButton.disabled = false;
  context.textContent = [
    tournament.name,
    tournament.status,
    formatDateRange(tournament),
    tournament.description
  ].filter(Boolean).join(" · ");
  const categories = Object.values(tournament.categories || {});
  if (!categories.length) {
    container.className = "empty-state";
    container.textContent = "This tournament has no categories yet.";
    return;
  }
  container.className = "";
  container.innerHTML = categories.map(renderDashboardCategory).join("");
}

function downloadTextFile(fileName, text, mimeType) {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

function printFixturePdf(tournament, categoryId = null) {
  const documentHtml = TournamentFixturePdf.toHtml(tournament, categoryId);
  const printWindow = window.open("", "_blank");
  if (!printWindow) throw new Error("Allow pop-ups to save the fixture PDF.");
  printWindow.document.open();
  printWindow.document.write(documentHtml);
  printWindow.document.close();
  printWindow.document.getElementById("print-fixture-document")
    .addEventListener("click", () => printWindow.print());
  printWindow.focus();
  printWindow.setTimeout(() => {
    if (!printWindow.closed) printWindow.print();
  }, 150);
}

document.getElementById("export-backup").addEventListener("click", async () => {
  const errorElement = document.getElementById("backup-error");
  errorElement.textContent = "";
  try {
    if (localRecoveryMode && v2Repository === localRepository) {
      const recoveryData = TournamentStorage.getRecoveryData();
      if (recoveryData === null) throw new Error("No preserved recovery copy is available.");
      downloadTextFile(
        "badminton-tournament-manager-recovery-data.txt",
        recoveryData,
        "text/plain;charset=utf-8"
      );
      return;
    }
    const contents = v2Repository !== localRepository && !storageReady
      ? TournamentStorage.exportBackup(v2Store)
      : await v2Repository.exportBackup();
    downloadTextFile(
      `badminton-tournament-manager-backup-${TournamentStorage.schemaVersion}.json`,
      contents,
      "application/json;charset=utf-8"
    );
  } catch (error) {
    errorElement.textContent = `Backup export failed: ${error.message}`;
  }
});

document.getElementById("import-backup-file").addEventListener("change", (event) => {
  document.getElementById("import-backup").disabled = !event.currentTarget.files.length;
  document.getElementById("backup-error").textContent = "";
});

let backupImportInProgress = false;
document.getElementById("import-backup").addEventListener("click", async () => {
  const fileInput = document.getElementById("import-backup-file");
  const importButton = document.getElementById("import-backup");
  const errorElement = document.getElementById("backup-error");
  const file = fileInput.files[0];
  if (!file || backupImportInProgress) return;

  backupImportInProgress = true;
  importButton.disabled = true;
  errorElement.textContent = "";
  try {
    const backupText = await file.text();
    TournamentStorage.parseBackup(backupText);
    if (!window.confirm(localRecoveryMode && v2Repository === localRepository
      ? "The validated backup will replace the unreadable local data. The preserved recovery copy will be kept. Continue?"
      : v2Repository === localRepository
        ? "This will replace every tournament currently saved on this device. Continue?"
        : "This will replace every tournament in cloud storage. Continue?")) {
      return;
    }
    const imported = await persistImportedBackup(backupText);
    if (!imported) return;
    selectedTournamentId = null;
    selectedCategoryId = null;
    fileInput.value = "";
    renderApplication();
  } catch (error) {
    errorElement.textContent = `Backup import failed: ${error.message} Existing data was not replaced.`;
  } finally {
    backupImportInProgress = false;
    importButton.disabled = !fileInput.files.length;
  }
});

document.getElementById("export-tournament-csv").addEventListener("click", () => {
  const tournament = getSelectedTournament();
  const errorElement = document.getElementById("dashboard-export-error");
  if (!tournament) {
    errorElement.textContent = "Select a tournament before exporting.";
    return;
  }
  try {
    const blob = new Blob([TournamentCsv.toCsv(tournament)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = TournamentCsv.fileName(tournament);
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  } catch (error) {
    errorElement.textContent = `CSV export failed: ${error.message}`;
  }
});

function renderDashboardCategory(category) {
  const entrants = getCategoryEntrants(category);
  const entrantNames = Object.fromEntries(entrants.map((entrant) => [entrant.id, entrant.name]));
  const groups = Object.values(category.groups || {});
  const groupMatches = Object.values(category.matches || {});
  const playoffMatches = Object.values(category.playoffs?.matches || {});
  const champion = getDashboardChampion(category, entrants);
  const standings = isFixedLeague(category)
    ? (() => {
      const rows = TournamentModel.calculateStandings(category);
      return `
        <section class="dashboard-section">
          <h4>League</h4>
          <div class="dashboard-table-wrap"><table>
            <thead><tr><th>#</th><th>Entrant</th><th>MP</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>PD</th></tr></thead>
            <tbody>${rows.map((entry, index) => `
              <tr><td>${index + 1}</td><td>${escapeHtml(entry.name)}</td><td>${entry.matchPoints}</td>
              <td>${entry.wins}</td><td>${entry.draws}</td><td>${entry.losses}</td>
              <td>${entry.gameDifference > 0 ? `+${entry.gameDifference}` : entry.gameDifference}</td>
              <td>${entry.pointDifference > 0 ? `+${entry.pointDifference}` : entry.pointDifference}</td></tr>
            `).join("")}</tbody>
          </table></div>
        </section>`;
    })()
    : groups.map((group) => {
    const rows = TournamentModel.calculateStandings(category, group);
    return `
      <section class="dashboard-section">
        <h4>${escapeHtml(group.name)}</h4>
        ${rows.length ? `
          <div class="dashboard-table-wrap">
            <table>
              <thead><tr><th>#</th><th>Entrant</th><th>MP</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>PD</th></tr></thead>
              <tbody>${rows.map((entry, index) => `
                <tr>
                  <td>${index + 1}</td><td>${escapeHtml(entry.name)}</td><td>${entry.matchPoints}</td>
                  <td>${entry.wins}</td><td>${entry.draws}</td><td>${entry.losses}</td>
                  <td>${entry.gameDifference > 0 ? `+${entry.gameDifference}` : entry.gameDifference}</td>
                  <td>${entry.pointDifference > 0 ? `+${entry.pointDifference}` : entry.pointDifference}</td>
                </tr>
              `).join("")}</tbody>
            </table>
          </div>
        ` : `<p class="context-text">No registered entrants in this group.</p>`}
      </section>
    `;
  }).join("");

  const groupSchedule = groupMatches
    .slice()
    .sort((left, right) => left.groupId.localeCompare(right.groupId)
      || left.leg - right.leg || left.round - right.round)
    .map((match) => {
      const group = category.groups[match.groupId];
      const legLabel = category.fixtures?.roundRobinType === "double" ? ` · Leg ${match.leg}` : "";
      return renderDashboardMatch(
        match,
        entrantNames[match.t1],
        entrantNames[match.t2],
        `${isFixedLeague(category) ? "League" : group ? group.name : "Group"} · Round ${match.round}${legLabel}`,
        category.scoring
      );
    }).join("");
  const playoffSchedule = playoffMatches
    .slice()
    .sort((left, right) => left.round - right.round || left.id.localeCompare(right.id))
    .map((match) => renderDashboardMatch(
      match,
      entrantNames[TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t1)],
      entrantNames[TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t2)],
      match.title,
      category.scoring
    )).join("");
  const schedule = `${groupSchedule}${playoffSchedule}`;

  return `
    <article class="card dashboard-category">
      <div class="dashboard-category-heading">
        <div><h3>${escapeHtml(category.name)}</h3><p>${category.type === "singles" ? "Singles" : "Doubles"} · ${escapeHtml(categoryFormatLabel(category))} · ${entrants.length} entrants</p></div>
        <p class="dashboard-champion">${escapeHtml(champion)}</p>
      </div>
      <div class="dashboard-grid">
        <section>
          <h4>Standings</h4>
          ${standings || `<p class="context-text">Set up groups to publish standings.</p>`}
        </section>
        <section>
          <h4>Schedule &amp; results</h4>
          ${schedule
            ? `<ol class="dashboard-match-list">${schedule}</ol>`
            : `<p class="context-text">No fixtures scheduled yet.</p>`}
        </section>
      </div>
    </article>
  `;
}

function getDashboardChampion(category, entrants) {
  const playoffMatches = Object.values(category.playoffs?.matches || {});
  if (playoffMatches.length) {
    const finalMatch = playoffMatches.reduce((latest, match) =>
      !latest || match.round > latest.round ? match : latest, null
    );
    const championId = TournamentModel.getPlayoffWinner(category.playoffs, finalMatch);
    if (championId) {
      return `Playoff champion: ${entrants.find((entrant) => entrant.id === championId)?.name || "Unknown entrant"}`;
    }
    return "Playoffs in progress";
  }

  const result = TournamentModel.getLeagueResult(category);
  if (result.status === "complete") {
    return `League champion: ${entrants.find((entrant) => entrant.id === result.championId)?.name || "Unknown entrant"}`;
  }
  if (result.status === "tied") return "League champion undecided: standings are tied";
  if (result.status === "incomplete") return "League champion pending: matches remain";
  return "Champion not determined";
}

function renderDashboardMatch(match, firstName, secondName, label, scoring) {
  const result = TournamentModel.getMatchResult(match, scoring);
  const status = !result.valid
    ? "Score needs correction"
    : match.status === "cancelled"
      ? "Cancelled"
      : match.status === "suspended"
        ? "Suspended"
        : result.winnerIndex !== null
          ? "Completed"
          : result.isDraw
            ? "Draw"
            : match.status === "in-progress" || result.enteredGamesCount
              ? "In progress"
              : "Scheduled";
  const score = result.valid && result.enteredGamesCount
      && (result.winnerIndex !== null || result.isDraw) && match.officialScore !== false
    ? `Games ${result.gamesWon.join("-")} · ${(match.games || []).filter(g => String(g.s1 ?? "").trim() !== "").map(g => `${g.s1}-${g.s2}`).join(", ")}`
    : "";
  const details = [match.time, match.court].filter(Boolean).join(" · ");
  return `
    <li class="dashboard-match" data-match-number="${escapeHtml(TournamentModel.matchNumberOf(match) || "")}">
      <div class="dashboard-match-heading"><strong>${escapeHtml(matchCode(match))} · ${escapeHtml(label)}</strong><span>${status}</span></div>
      <p>${escapeHtml(firstName || "TBD")} vs ${escapeHtml(secondName || "TBD")}</p>
      ${score ? `<p>${escapeHtml(score)}</p>` : ""}
      ${details ? `<p class="context-text">${escapeHtml(details)}</p>` : ""}
    </li>
  `;
}

function updateQualificationPreview() {
  const category = getSelectedCategory();
  const totalElement = document.getElementById("qualifier-total");
  const formatError = document.getElementById("playoff-format-error");
  if (!category) {
    totalElement.textContent = "";
    formatError.textContent = "";
    return;
  }

  const positions = Number(document.getElementById("qualifying-positions").value);
  if (!Number.isInteger(positions) || positions < 1) {
    totalElement.textContent = "Total qualifiers: —";
    formatError.textContent = "Qualifying positions must be a positive whole number.";
    return;
  }
  const qualifierCount = isFixedLeague(category)
    ? Math.min(positions, TournamentModel.entrantIdsForCategory(category).length)
    : TournamentModel.calculateQualifierCount(
      Object.values(category.groups || {}),
      positions
    );
  totalElement.textContent = `Total qualifiers: ${qualifierCount}`;
  formatError.textContent = TournamentModel.validatePlayoffQualifierCount(
    document.getElementById("playoff-format").value,
    qualifierCount
  );
}

document.getElementById("playoff-config-form").addEventListener("input", updateQualificationPreview);
document.getElementById("playoff-config-form").addEventListener("change", updateQualificationPreview);

document.getElementById("playoff-config-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const category = getSelectedCategory();
  const errorElement = document.getElementById("playoff-error");
  if (!category) {
    errorElement.textContent = "Select a category first.";
    return;
  }
  const positions = Number(document.getElementById("qualifying-positions").value);
  const format = document.getElementById("playoff-format").value;
  if (!Number.isInteger(positions) || positions < 1) {
    errorElement.textContent = "Qualifying positions must be a positive whole number.";
    return;
  }
  if (isFixedLeague(category)) {
    const leagueResult = TournamentModel.getFixedLeagueResult(category);
    if (leagueResult.status === "cancelled-confirmation-required") {
      errorElement.textContent = "Reschedule cancelled fixtures or confirm in Standings that they will not be rescheduled.";
      return;
    }
    if (!["complete", "tied"].includes(leagueResult.status)) {
      errorElement.textContent = "Resolve every scheduled, in-progress or suspended league fixture first.";
      return;
    }
    const standings = TournamentModel.calculateStandings(category);
    if (positions > standings.length) {
      errorElement.textContent = `Only ${standings.length} league entrants are available to qualify.`;
      return;
    }
    const formatError = TournamentModel.validatePlayoffQualifierCount(format, positions);
    if (formatError) {
      document.getElementById("playoff-format-error").textContent = formatError;
      return;
    }
    const cutoffTie = TournamentModel.getQualificationTie(category, null, positions);
    if (cutoffTie && !cutoffTie.resolved) {
      errorElement.textContent = "The league qualification cutoff is tied; resolve it manually in Standings before generating playoffs.";
      return;
    }
    const qualifiers = standings.slice(0, positions).map((entry) => entry.id);
    if (new Set(qualifiers).size !== qualifiers.length || qualifiers.length < 2) {
      errorElement.textContent = "At least two unique qualifiers are required.";
      return;
    }
    try {
      if (!installPlayoffBracket(category,
        TournamentModel.generatePlayoffBracket(qualifiers, format, category.scoring))) return;
    } catch (error) {
      errorElement.textContent = error.message;
      return;
    }
    category.qualification.qualifyingPositions = positions;
    category.playoffFormat = format;
    category.champion = null;
    fillPlayoffReservationsAndWarn(category);
    document.getElementById("playoff-format-error").textContent = "";
    errorElement.textContent = "";
    renderStandings();
    renderPlayoffs();
    saveV2State();
    return;
  }
  if (!category.groupConfig?.approved || !category.fixtures?.groups) {
    errorElement.textContent = "Approve groups and generate group-stage fixtures first.";
    return;
  }

  const groups = Object.values(category.groups);
  const matches = Object.values(category.matches || {});
  const matchesByGroup = Object.fromEntries(groups.map((group) => [
    group.id,
    matches.filter((match) => match.groupId === group.id)
  ]));
  for (const group of groups) {
    if (group.entrantIds.length > 1 && matchesByGroup[group.id].length === 0) {
      errorElement.textContent = `Generate group-stage fixtures for ${group.name} first.`;
      return;
    }
  }
  if (matches.some((match) => ["scheduled", "in-progress", "suspended"].includes(match.status))) {
    errorElement.textContent = "Resolve every scheduled, in-progress or suspended group-stage match first.";
    return;
  }
  if (matches.some((match) => match.status === "cancelled")
      && category.cancelledResolutionConfirmed !== true) {
    errorElement.textContent = "Reschedule cancelled fixtures or confirm in Standings that they will not be rescheduled.";
    return;
  }
  if (matches.some((match) => {
    if (match.status === "cancelled") return false;
    const result = TournamentModel.getMatchResult(match, category.scoring);
    return !result.valid || result.winnerIndex === null && !result.isDraw;
  })) {
    errorElement.textContent = "Enter a valid completed result for every group-stage match first.";
    return;
  }

  const configuredQualifierCount = TournamentModel.calculateQualifierCount(groups, positions);
  const formatError = TournamentModel.validatePlayoffQualifierCount(format, configuredQualifierCount);
  if (formatError) {
    document.getElementById("playoff-format-error").textContent = formatError;
    return;
  }
  const rankedGroups = groups.map((group) => ({
    group,
    standings: TournamentModel.calculateStandings(category, group)
  }));
  for (const { group } of rankedGroups) {
    const cutoffTie = TournamentModel.getQualificationTie(category, group, positions);
    if (cutoffTie && !cutoffTie.resolved) {
      errorElement.textContent = `The qualification cutoff is tied in ${group.name}; resolve the tie before generating playoffs.`;
      return;
    }
  }

  const qualifiers = [];
  for (let position = 0; position < positions; position += 1) {
    rankedGroups.forEach(({ standings }) => {
      if (standings[position]) qualifiers.push(standings[position].id);
    });
  }
  if (new Set(qualifiers).size !== qualifiers.length || qualifiers.length < 2) {
    errorElement.textContent = "At least two unique qualifiers are required.";
    return;
  }
  if (qualifiers.length !== configuredQualifierCount) {
    errorElement.textContent = "The calculated qualifier count does not match the group standings. Refresh standings and try again.";
    return;
  }

  try {
    if (!installPlayoffBracket(category,
      TournamentModel.generatePlayoffBracket(qualifiers, format, category.scoring))) return;
  } catch (error) {
    errorElement.textContent = error.message;
    return;
  }
  category.qualification.qualifyingPositions = positions;
  category.playoffFormat = format;
  category.champion = null;
  fillPlayoffReservationsAndWarn(category);
  document.getElementById("playoff-format-error").textContent = "";
  errorElement.textContent = "";
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

document.getElementById("playoff-list").addEventListener("click", (event) => {
  const button = event.target.closest(
    "button[data-playoff-action='save'], button[data-playoff-action='unpin']");
  if (!button) return;
  const row = button.closest(".match-editor");
  const category = getSelectedCategory();
  const playoffs = category && category.playoffs;
  const match = playoffs && playoffs.matches[row.dataset.playoffMatchId];
  if (!match) return;
  if (button.dataset.playoffAction === "unpin") {
    delete match.scheduleLocked;
    renderPlayoffs();
    saveV2State();
    return;
  }

  const firstId = TournamentModel.resolvePlayoffParticipant(playoffs, match.t1);
  const secondId = TournamentModel.resolvePlayoffParticipant(playoffs, match.t2);
  const errorElement = row.querySelector(".match-error");
  if (!firstId || !secondId || firstId === secondId) {
    errorElement.textContent = "Both distinct participants must be determined before entering a score.";
    return;
  }
  const value = (field) => row.querySelector(`[data-field="${field}"]`).value.trim();
  const scoreResult = readGameScoreInputs(row, category.scoring, match);
  if (!scoreResult.valid) {
    errorElement.textContent = scoreResult.error;
    return;
  }

  if (!isValidMatchTime(value("time"))) {
    errorElement.textContent = "Enter a valid time or time range, for example 10:00 or 10:00-10:20.";
    return;
  }
  const scoreChanged = JSON.stringify(match.games || []) !== JSON.stringify(scoreResult.games);
  if (scoreChanged) {
    const dependents = TournamentModel.getPlayoffDependents(playoffs, match.id);
    const hasDownstreamResults = dependents.some((id) => {
      const dependent = playoffs.matches[id];
      return (dependent.games || []).length > 0;
    });
    if (hasDownstreamResults && !window.confirm("Changing this result will clear scores from dependent playoff matches. Continue?")) {
      return;
    }
    TournamentModel.clearPlayoffDependents(playoffs, match.id);
  }
  const scheduleChanged = (match.time || "") !== value("time")
    || (match.courtId || "") !== value("court");
  Object.assign(match, {
    time: value("time"),
    courtId: value("court"),
    court: tournamentCourtName(getSelectedTournament(), value("court")),
    games: scoreResult.games,
    legacySingleGame: scoreChanged ? false : Boolean(match.legacySingleGame)
  });
  if (scheduleChanged) match.scheduleLocked = true;
  category.champion = null;
  renderPlayoffs();
  saveV2State();
});

document.getElementById("add-player").addEventListener("click", () => openPlayerForm());
document.getElementById("cancel-player").addEventListener("click", closePlayerForm);

document.getElementById("player-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const category = getSelectedCategory();
  if (!category) return;
  if (category.locked) {
    document.getElementById("player-error").textContent = "Locked categories cannot accept player changes.";
    return;
  }
  const id = document.getElementById("player-id").value;
  if (!id && isFixedLeague(category) && Object.keys(category.matches || {}).length) {
    document.getElementById("player-error").textContent = "Regenerate Fixed-Match League fixtures after adding entrants; existing fixtures use the previous entrant list.";
    return;
  }
  if (!id && category.groupConfig?.approved) {
    document.getElementById("player-error").textContent = "Reconfigure groups before adding participants.";
    return;
  }

  const name = document.getElementById("player-name").value.trim();
  if (!name) {
    document.getElementById("player-error").textContent = "Player name is required.";
    return;
  }

  const duplicate = Object.values(category.participants).some((player) =>
    player.id !== id && player.name.toLocaleLowerCase() === name.toLocaleLowerCase()
  );
  if (duplicate) {
    document.getElementById("player-error").textContent = "A player with this name is already registered.";
    return;
  }

  if (id && category.participants[id]) {
    category.participants[id].name = name;
  } else {
    const player = TournamentModel.createParticipant({ name, sortOrder: Object.keys(category.participants).length });
    category.participants[player.id] = player;
    if (category.type === "singles") addEntrantToGroups(category, player.id);
  }
  closePlayerForm();
  renderParticipants();
  renderGroups();
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

document.getElementById("player-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-player-action]");
  if (!button) return;
  const category = getSelectedCategory();
  if (!category) return;
  const player = category.participants[button.dataset.playerId];
  if (!player) return;
  if (category.locked) return;
  if (isFixedLeague(category) && Object.keys(category.matches || {}).length
      && button.dataset.playerAction === "remove") {
    document.getElementById("player-error").textContent = "Regenerate Fixed-Match League fixtures before removing entrants used by the schedule.";
    return;
  }
  if (category.groupConfig?.approved && button.dataset.playerAction === "remove") {
    document.getElementById("player-error").textContent = "Reconfigure groups before removing participants.";
    return;
  }

  if (button.dataset.playerAction === "edit") {
    openPlayerForm(player);
  } else if (window.confirm(`Remove ${player.name}?`)) {
    const usedByTeam = Object.values(category.teams).some((team) =>
      team.playerIds.includes(player.id)
    );
    if (usedByTeam) {
      window.alert("Remove the player's team before removing this player.");
      return;
    }
    delete category.participants[player.id];
    removeEntrantFromGroups(category, player.id);
    renderParticipants();
    renderGroups();
    renderFixtures();
    renderStandings();
    renderPlayoffs();
    saveV2State();
  }
});

function openTeamForm(team = null) {
  const category = getSelectedCategory();
  if (!category || category.type !== "doubles") return;
  if (category.locked) {
    document.getElementById("team-error").textContent = "Locked categories cannot accept team changes.";
    return;
  }
  if (!team && isFixedLeague(category) && Object.keys(category.matches || {}).length) {
    document.getElementById("team-error").textContent = "Regenerate Fixed-Match League fixtures after adding teams; existing fixtures use the previous entrant list.";
    document.getElementById("team-form").hidden = false;
    return;
  }
  if (!team && category.groupConfig?.approved) {
    document.getElementById("team-error").textContent = "Reconfigure groups before adding teams.";
    return;
  }
  if (Object.keys(category.participants).length < 2) {
    document.getElementById("team-error").textContent = "Register at least two players first.";
    document.getElementById("team-form").hidden = false;
    return;
  }
  renderPlayerOptions(team ? team.playerIds[0] : "");
  document.getElementById("team-form").hidden = false;
  document.getElementById("team-error").textContent = "";
  document.getElementById("team-id").value = team ? team.id : "";
  document.getElementById("team-name").value = team ? team.name : "";
  document.getElementById("team-player-1").value = team ? team.playerIds[0] : "";
  document.getElementById("team-player-2").value = team ? team.playerIds[1] : "";
  document.getElementById("team-name").focus();
}

function closeTeamForm() {
  document.getElementById("team-form").reset();
  document.getElementById("team-form").hidden = true;
  document.getElementById("team-error").textContent = "";
}

function renderTeams() {
  const category = getSelectedCategory();
  const container = document.getElementById("team-list");
  if (!category || category.type !== "doubles") return;
  const teams = sortedRecords(category.teams);
  if (teams.length === 0) {
    container.className = "empty-state";
    container.textContent = "No teams configured yet.";
    return;
  }
  container.className = "";
  container.innerHTML = teams.map((team) => {
    const names = team.playerIds.map((id) => category.participants[id]?.name).filter(Boolean);
    return `
      <article class="list-item">
        <h3>${escapeHtml(team.name)}</h3>
        <p>${escapeHtml(names.join(" & "))}</p>
        <div class="list-actions">
          <button class="small-btn" type="button" data-team-action="edit" data-team-id="${escapeHtml(team.id)}">Edit</button>
          <button class="small-btn" type="button" data-team-action="remove" data-team-id="${escapeHtml(team.id)}">Remove</button>
        </div>
      </article>
    `;
  }).join("");
}

document.getElementById("add-team").addEventListener("click", () => openTeamForm());
document.getElementById("cancel-team").addEventListener("click", closeTeamForm);

document.getElementById("team-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const category = getSelectedCategory();
  if (!category || category.locked) return;

  const id = document.getElementById("team-id").value;
  const name = document.getElementById("team-name").value.trim();
  const player1 = document.getElementById("team-player-1").value;
  const player2 = document.getElementById("team-player-2").value;
  const errorElement = document.getElementById("team-error");

  if (!name) {
    errorElement.textContent = "Team name is required.";
    return;
  }
  if (!player1 || !player2 || player1 === player2) {
    errorElement.textContent = "Choose two different players.";
    return;
  }
  const playerIds = [player1, player2];
  const usedByOtherTeam = Object.values(category.teams).some((team) =>
    team.id !== id && team.playerIds.some((playerId) => playerIds.includes(playerId))
  );
  if (usedByOtherTeam) {
    errorElement.textContent = "A player can belong to only one team in this category.";
    return;
  }

  if (id && category.teams[id]) {
    Object.assign(category.teams[id], { name, playerIds });
  } else {
    const team = TournamentModel.createTeam({ name, playerIds, sortOrder: Object.keys(category.teams).length });
    category.teams[team.id] = team;
    addEntrantToGroups(category, team.id);
  }
  closeTeamForm();
  renderParticipants();
  renderGroups();
  renderFixtures();
  renderStandings();
  renderPlayoffs();
  saveV2State();
});

document.getElementById("team-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-team-action]");
  if (!button) return;
  const category = getSelectedCategory();
  if (!category || category.locked) return;
  const team = category.teams[button.dataset.teamId];
  if (!team) return;
  if (isFixedLeague(category) && Object.keys(category.matches || {}).length
      && button.dataset.teamAction === "remove") {
    document.getElementById("team-error").textContent = "Regenerate Fixed-Match League fixtures before removing teams used by the schedule.";
    return;
  }
  if (category.groupConfig?.approved && button.dataset.teamAction === "remove") {
    document.getElementById("team-error").textContent = "Reconfigure groups before removing teams.";
    return;
  }
  if (button.dataset.teamAction === "edit") {
    openTeamForm(team);
  } else if (window.confirm(`Remove ${team.name}?`)) {
    delete category.teams[button.dataset.teamId];
    removeEntrantFromGroups(category, team.id);
    renderParticipants();
    renderGroups();
    renderFixtures();
    renderStandings();
    renderPlayoffs();
    saveV2State();
  }
});

let supabaseAuth = null;
let organizerRole = "visitor";

function setScorerMode(enabled) {
  document.body.classList.toggle("scorer-mode", enabled);
  document.getElementById("scorer-portal").hidden = !enabled;
}

function renderScorerManagement(data) {
  const selector = document.getElementById("scorer-tournament-ids");
  const tournaments = Object.values(v2Store.tournaments || {})
    .filter((tournament) => tournament.status !== "archived");
  selector.innerHTML = tournaments.map((tournament) =>
    `<option value="${escapeHtml(tournament.id)}">${escapeHtml(tournament.name)}</option>`
  ).join("");
  selector.disabled = !tournaments.length || v2Repository === localRepository;
  document.getElementById("scorer-invite-form").querySelector("button[type='submit']").disabled = selector.disabled;

  const entries = [
    ...data.scorers.map((scorer) => `<div class="organizer-list-item">
      <span>${escapeHtml(scorer.email)} · ${scorer.tournamentIds.length} tournaments</span>
      <button class="small-btn" type="button" data-revoke-scorer="${escapeHtml(scorer.uid)}">Revoke</button>
    </div>`),
    ...data.invitations.map((invitation) => `<div class="organizer-list-item">
      <span>${escapeHtml(invitation.email)} · invitation expires ${escapeHtml(invitation.expiresAt)}</span>
    </div>`),
    ...data.requests.map((request) => `<div class="organizer-list-item">
      <span>${escapeHtml(request.email)} · access request</span>
      <span class="form-actions">
        <button class="small-btn" type="button" data-review-scorer="approve" data-scorer-uid="${escapeHtml(request.uid)}">Approve</button>
        <button class="small-btn" type="button" data-review-scorer="reject" data-scorer-uid="${escapeHtml(request.uid)}">Reject</button>
      </span>
    </div>`)
  ];
  const list = document.getElementById("scorer-management-list");
  list.className = entries.length ? "organizer-list" : "empty-state";
  list.innerHTML = entries.join("") || "No scorer access, invitations, or requests.";
}


const matchControlState = { global: { filters: {}, sort: "time-asc" }, organizer: { filters: {}, sort: "number-asc" }, scorer: { filters: {}, sort: "time-asc" } };
const MATCH_FILTERS = [["category","Category"],["status","Status"],["court","Court"],["group","Group"],["stage","Stage"],["team","Team"],["player","Player"]];
const MATCH_SORTS = [["time-asc","Time ↑"],["time-desc","Time ↓"],["number-asc","Match no. ↑"],["number-desc","Match no. ↓"],["alpha","Alphabetical"],["court-asc","Court ↑"],["court-desc","Court ↓"]];
function renderMatchControls(prefix, entries, onChange) {
  const box = document.getElementById(`${prefix}-match-controls`); if (!box) return;
  const state = matchControlState[prefix];
  const cat = state.filters.category?.[0];
  const scoped = cat ? entries.filter((e) => e.category === cat) : entries;
  const opts = TournamentModel.matchSearch.options(scoped);
  box.innerHTML = MATCH_FILTERS.filter(([key]) => key !== "player" || opts.player.length).map(([key, label]) => `
    <label>${label}<select data-match-filter="${escapeHtml(key)}"><option value="">All</option>
    ${opts[key].map((v) => `<option value="${escapeHtml(v)}" ${state.filters[key]?.[0] === v ? "selected" : ""}>${escapeHtml(v)}</option>`).join("")}
    </select></label>`).join("")
    + `<label>Sort<select data-match-sort>${MATCH_SORTS.map(([v, l]) =>
        `<option value="${escapeHtml(v)}" ${state.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
       <button type="button" class="small-btn" data-match-clear>Clear all</button>`;
  box.querySelectorAll("[data-match-filter]").forEach((sel) => sel.addEventListener("change", () => {
    state.filters[sel.dataset.matchFilter] = sel.value ? [sel.value] : []; onChange();
  }));
  box.querySelector("[data-match-sort]").addEventListener("change", (e) => { state.sort = e.target.value; onChange(); });
  box.querySelector("[data-match-clear]").addEventListener("click", () => {
    state.filters = {}; const input = document.getElementById(`${prefix}-match-search`);
    if (input) input.value = ""; onChange();
  });
}
function matchStateActive(prefix, query) {
  const st = matchControlState[prefix];
  return Boolean(query) || Object.values(st.filters).some((v) => v?.length);
}

function organizerMatchSearchEntries() {
  const tournament = getSelectedTournament();
  if (!tournament) return [];
  const entries = [];
  Object.values(tournament.categories || {}).forEach((category) => {
    const entrants = getCategoryEntrants(category);
    const names = Object.fromEntries(entrants.map((e) => [e.id, e.name]));
    const playersOfEntrant = (id) => category.type === "doubles"
      ? (category.teams?.[id]?.playerIds || []).map((pid) => category.participants?.[pid]?.name).filter(Boolean)
      : [category.participants?.[id]?.name].filter(Boolean);
    Object.values(category.matches || {}).forEach((match) => entries.push({
      category, categoryId: category.id, match, stage: "group", routeStage: "group",
      number: TournamentModel.matchNumberOf(match), category: category.name,
      first: names[match.t1] || "", second: names[match.t2] || "",
      players: [...playersOfEntrant(match.t1), ...playersOfEntrant(match.t2)], court: match.court || "",
      time: match.time || "", status: match.status || "", resultType: match.resultType || "",
      group: category.groups?.[match.groupId]?.name || "League", stageName: "Group",
      text: `${matchCode(match)} ${category.name} ${category.groups?.[match.groupId]?.name || "League"} Round ${match.round} Leg ${match.leg || 1} ${names[match.t1] || ""} ${names[match.t2] || ""} ${match.court || ""}`,
      label: `${matchCode(match)} · ${category.name} · ${category.groups?.[match.groupId]?.name || "League"} · Round ${match.round}${match.leg > 1 ? ` · Leg ${match.leg}` : ""}: ${names[match.t1] || "TBD"} vs ${names[match.t2] || "TBD"}`
    }));
    Object.values(category.playoffs?.matches || {}).forEach((match) => {
      const first = names[TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t1)] || "TBD";
      const second = names[TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t2)] || "TBD";
      entries.push({
        category, categoryId: category.id, match, stage: "playoff", routeStage: "playoff",
        number: TournamentModel.matchNumberOf(match), category: category.name,
        first, second, court: match.court || "", time: match.time || "",
        players: [...playersOfEntrant(TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t1)),
                  ...playersOfEntrant(TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t2))],
        status: match.status || "", resultType: match.resultType || "",
        group: "", stageName: match.title || "Playoff",
        text: `${matchCode(match)} ${category.name} ${match.title} ${first} ${second} ${match.court || ""}`,
        label: `${matchCode(match)} · ${category.name} · ${match.title}: ${first} vs ${second}`
      });
    });
  });
  return entries.sort((a, b) => (TournamentModel.matchNumberOf(a.match) || 1e9)
    - (TournamentModel.matchNumberOf(b.match) || 1e9));
}
function renderOrganizerMatchSearch() {
  const input = document.getElementById("organizer-match-search");
  const container = document.getElementById("organizer-match-search-results");
  if (!input || !container) return;
  const query = input.value.trim();
  const entries = organizerMatchSearchEntries().map((e) => ({ ...e, stage: e.stageName }));
  renderMatchControls("organizer", entries, renderOrganizerMatchSearch);
  if (!matchStateActive("organizer", query)) { container.innerHTML = entries.length ? `<p class="context-text">${entries.length} matches — search or filter to find one.</p>` : ""; return; }
  const st = matchControlState.organizer;
  const results = TournamentModel.matchSearch.apply(entries, { q: query, filters: st.filters, sort: st.sort });
  container.innerHTML = results.length ? `<p class="context-text">${results.length} of ${entries.length} matches</p>`
    + results.map((entry) => `<div><button class="small-btn" type="button" data-search-category="${escapeHtml(entry.categoryId || entry.category.id)}" data-search-stage="${escapeHtml(entry.routeStage)}" data-search-match="${escapeHtml(entry.match.id)}">${escapeHtml(entry.label)}${entry.court ? ` · ${escapeHtml(entry.court)}` : ""}${entry.time ? ` · ${escapeHtml(entry.time)}` : ""}</button></div>`).join("")
    : `<p class="context-text">No matches found. <button type="button" class="small-btn" data-match-clear-results>Clear filters</button></p>`;
  container.querySelector("[data-match-clear-results]")?.addEventListener("click", () => {
    matchControlState.organizer.filters = {}; input.value = ""; renderOrganizerMatchSearch();
  });
}
document.getElementById("organizer-match-search")?.addEventListener("input", renderOrganizerMatchSearch);
document.getElementById("organizer-match-search-results")?.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-search-match]");
  if (!button) return;
  selectedCategoryId = button.dataset.searchCategory;
  persistSelection();
  renderApplication();
  switchV2Tab(button.dataset.searchStage === "playoff" ? "playoffs" : "fixtures");
  const target = Array.from(document.querySelectorAll(".match-editor")).find((element) =>
    (element.dataset.playoffMatchId || element.dataset.matchId) === button.dataset.searchMatch);
  target?.scrollIntoView({ behavior: "smooth", block: "center" });
});
function applyScorerMatchSearch() {
  const input = document.getElementById("scorer-match-search");
  const status = document.getElementById("scorer-search-status");
  if (!input) return;
  const query = input.value.trim();
  const forms = [...document.querySelectorAll("#scorer-tournaments form.scorer-match")];
  const entries = forms.map((form) => { try { return { form, ...JSON.parse(form.dataset.entry || "{}") }; } catch { return { form }; } });
  renderMatchControls("scorer", entries, applyScorerMatchSearch);
  const st = matchControlState.scorer;
  const results = TournamentModel.matchSearch.apply(entries, { q: query, filters: st.filters, sort: st.sort });
  const shown = new Set(results.map((e) => e.form));
  forms.forEach((form) => { form.hidden = !shown.has(form); });
  // Reorder within each parent so sorting is visible without breaking grouping.
  const byParent = new Map();
  results.forEach((e) => { const p = e.form.parentElement; if (!byParent.has(p)) byParent.set(p, []); byParent.get(p).push(e.form); });
  byParent.forEach((list, parent) => list.forEach((form) => parent.appendChild(form)));
  if (status) status.textContent = matchStateActive("scorer", query)
    ? `${results.length} of ${entries.length} matches` : `${entries.length} matches`;
}
document.getElementById("scorer-match-search")?.addEventListener("input", applyScorerMatchSearch);
// Global search: persistent bar under header, overlay reusing matchSearch.
let globalSearchPushed = false;
function globalSearchEntries() {
  if (document.body.classList.contains("scorer-mode")) {
    return [...document.querySelectorAll("#scorer-tournaments form.scorer-match")].map((form) => {
      try { const e = JSON.parse(form.dataset.entry || "{}");
        return { form, ...e, label: `${e.number ? "M" + e.number : ""} · ${e.category} · ${e.stage}: ${e.first || "TBD"} vs ${e.second || "TBD"}` };
      } catch { return { form, label: "" }; }
    });
  }
  return organizerMatchSearchEntries().map((e) => ({ ...e, stage: e.stageName }));
}
function renderGlobalSearch() {
  const input = document.getElementById("global-match-search");
  const box = document.getElementById("global-match-results");
  if (!input || !box) return;
  const entries = globalSearchEntries();
  renderMatchControls("global", entries, renderGlobalSearch);
  const st = matchControlState.global;
  const results = TournamentModel.matchSearch.apply(entries, { q: input.value.trim(), filters: st.filters, sort: st.sort });
  box.innerHTML = results.length
    ? `<p class="context-text">${results.length} of ${entries.length} matches</p>` + results.map((e, i) =>
      `<button class="small-btn global-result" type="button" data-global-result="${escapeHtml(i)}">${escapeHtml(e.label)}${e.court ? ` · ${escapeHtml(e.court)}` : ""}${e.time ? ` · ${escapeHtml(e.time)}` : ""} · ${escapeHtml(TournamentModel.matchSearch.statusGroup(e))}</button>`).join("")
    : `<p class="empty-state">No matches found. <button type="button" class="small-btn" data-global-clear>Clear filters</button></p>`;
  box.querySelector("[data-global-clear]")?.addEventListener("click", () => {
    matchControlState.global.filters = {}; input.value = ""; renderGlobalSearch();
  });
  box.querySelectorAll("[data-global-result]").forEach((btn) => btn.addEventListener("click", () => {
    const entry = results[Number(btn.dataset.globalResult)];
    closeGlobalSearch(true);
    if (entry.form) {
      entry.form.hidden = false;
      entry.form.scrollIntoView({ behavior: "smooth", block: "center" });
      entry.form.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
    selectedCategoryId = entry.categoryId || entry.category.id;
    persistSelection(); renderApplication();
    switchV2Tab(entry.routeStage === "playoff" ? "playoffs" : "fixtures");
    const target = Array.from(document.querySelectorAll(".match-editor")).find((el) =>
      (el.dataset.playoffMatchId || el.dataset.matchId) === entry.match.id);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.querySelector("input")?.focus({ preventScroll: true });
  }));
}
function openGlobalSearch() {
  const panel = document.getElementById("global-search");
  if (!panel || !panel.hidden) return;
  panel.hidden = false;
  try { history.pushState({ globalSearch: true }, ""); globalSearchPushed = true; } catch {}
  renderGlobalSearch();
  document.getElementById("global-match-search")?.focus();
}
function closeGlobalSearch(skipHistory) {
  const panel = document.getElementById("global-search");
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  if (!skipHistory && globalSearchPushed) { globalSearchPushed = false; history.back(); }
  else globalSearchPushed = false;
}
document.getElementById("global-search-open")?.addEventListener("click", openGlobalSearch);
document.getElementById("global-search-close")?.addEventListener("click", () => closeGlobalSearch());
document.getElementById("global-match-search")?.addEventListener("input", renderGlobalSearch);
document.getElementById("global-search")?.addEventListener("keydown", (e) => { if (e.key === "Escape") closeGlobalSearch(); });
window.addEventListener?.("popstate", () => { globalSearchPushed = false; closeGlobalSearch(true); });
// Search button / Enter: instant filtering already applied; just close keyboard + show results.
function submitMatchSearch(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.blur();
  const targets = { "global-match-search": "global-match-results",
    "organizer-match-search": "organizer-match-search-results",
    "scorer-match-search": "scorer-search-status" };
  document.getElementById(targets[inputId])?.scrollIntoView({ behavior: "smooth", block: "start" });
}
document.querySelectorAll?.("[data-search-submit]").forEach((btn) =>
  btn.addEventListener("click", () => submitMatchSearch(btn.dataset.searchSubmit)));
["global-match-search", "organizer-match-search", "scorer-match-search"].forEach((id) =>
  document.getElementById(id)?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); submitMatchSearch(id); }
  }));


function renderScorerWorkspace(data) {
  scorerWorkspace = data;
  const tournaments = Object.values(data.tournaments || {});
  const container = document.getElementById("scorer-tournaments");
  container.innerHTML = tournaments.map((tournament) => `
    <section class="scorer-match">
      <h3>${escapeHtml(tournament.name)}</h3>
      ${tournament.categories.map((category) => `
        <h4>${escapeHtml(category.name)}</h4>
        ${category.matches.map((match) => {
          const label = [match.group, match.title, match.stage].filter(Boolean).join(" · ");
          const canSubmit = !match.complete && match.first && match.second
            && !["suspended", "cancelled", "completed"].includes(match.status);
          return `
            <form class="scorer-match" data-score-tournament="${escapeHtml(tournament.id)}"
              data-score-category="${escapeHtml(category.id)}" data-score-match="${escapeHtml(match.id)}"
              data-score-stage="${escapeHtml(match.stage)}" data-match-number="${escapeHtml(match.match_number ?? match.matchNumber ?? "")}"
              data-entry="${escapeHtml(JSON.stringify({ number: match.match_number ?? match.matchNumber ?? null, category: category.name, first: match.first || "", second: match.second || "", players: match.players || [], court: match.court || "", time: match.time || "", status: match.status || "", resultType: match.resultType || "", complete: Boolean(match.complete), group: match.group || "", stage: match.stageLabel || match.stage || match.title || "" }))}"
              data-search-text="${escapeHtml(`${matchCode(match)} ${category.name} ${label} ${match.first || ""} ${match.second || ""} ${match.court || ""}`)}">
              <h3><span class="match-code">${escapeHtml(matchCode(match))}</span> · ${escapeHtml(category.name)}${label ? ` · ${escapeHtml(label)}` : ""}: ${escapeHtml(match.first || "TBD")} vs ${escapeHtml(match.second || "TBD")}</h3>
              <p class="context-text">${escapeHtml([match.status, match.time, match.court].filter(Boolean).join(" · "))}</p>
              ${renderGameScoreRows(match, match.scoring, match.first, match.second)}
              ${match.submittedByMe ? `<p class="context-text">Your score submitted ${escapeHtml(match.submittedAt)}.</p>` : ""}
              <p class="match-error" data-scorer-match-error role="alert"></p>
              ${canSubmit ? `<button class="primary-btn" type="submit">Submit completed score</button>`
                : match.complete ? `<p class="match-summary">Result submitted.</p>`
                : ["suspended", "cancelled"].includes(match.status)
                  ? `<p class="match-summary">This match is ${escapeHtml(match.status)} and cannot be scored.</p>` : ""}
            </form>
          `;
        }).join("")}
      `).join("")}
    </section>
  `).join("") || `<p class="empty-state">No tournaments are assigned to this scorer.</p>`;
}

// (search filter reapplied in loadScorerWorkspace)
async function loadScorerWorkspace(user, version = organizerAuthVersion) {
  const data = await supabaseAuth.getAssignedTournaments();
  if (supabaseAuth.currentUser !== user || version !== organizerAuthVersion || organizerRole !== "scorer") return;
  renderScorerWorkspace(data);
  applyScorerMatchSearch();
  document.getElementById("scorer-status").textContent =
    `Signed in as ${user?.email || "scorer"} · ${Object.keys(data.tournaments).length} assigned tournament(s).`;
}

async function refreshOrganizerAccess(user) {
  const version = ++organizerAuthVersion;
  if (unsubscribeScorerUpdates) unsubscribeScorerUpdates();
  if (unsubscribeScorerRevocation) unsubscribeScorerRevocation();
  unsubscribeScorerUpdates = null;
  unsubscribeScorerRevocation = null;
  const section = document.getElementById("organizer-management");
  const error = document.getElementById("organizer-error");
  section.hidden = true;
  document.getElementById("primary-owner-management").hidden = true;
  document.getElementById("scorer-management").hidden = true;
  setScorerMode(false);
  organizerRole = "visitor";
  if (!user || !supabaseAuth?.getAccess) {
    if (v2Repository !== localRepository) await switchToLocal();
    updateCloudControls();
    return;
  }
  try {
    let access = await supabaseAuth.getAccess();
    if (version !== organizerAuthVersion) return;
    if (access.role === "visitor") {
      const scorerResult = await supabaseAuth.claimScorerInvitation();
      if (version !== organizerAuthVersion) return;
      if (scorerResult.claimed) access = await supabaseAuth.getAccess();
      if (access.role === "visitor") {
        const result = await supabaseAuth.claimInvitation();
        if (version !== organizerAuthVersion) return;
        if (result.claimed) access = await supabaseAuth.getAccess();
      }
    }
    if (version !== organizerAuthVersion) return;
    organizerRole = access.role;
    if (["primary-owner", "organizer"].includes(access.role)) {
      await loadCloudForUser(user, version);
      if (version !== organizerAuthVersion) return;
      section.hidden = false;
      document.getElementById("scorer-management").hidden = false;
      if (access.role === "primary-owner") {
        document.getElementById("primary-owner-management").hidden = false;
        const data = await supabaseAuth.listOrganizers();
        if (version !== organizerAuthVersion) return;
        const entries = [
          ...data.organizers.map((organizer) => ({ ...organizer, pending: false })),
          ...data.invitations.map((invitation) => ({ ...invitation, pending: true }))
        ];
        const list = document.getElementById("organizer-list");
        list.className = entries.length ? "organizer-list" : "empty-state";
        list.innerHTML = entries.length ? entries.map((entry) => `
          <div class="organizer-list-item"><span>${escapeHtml(entry.email)}${entry.pending ? " (invited)" : ""}</span>
          <button class="small-btn" type="button" data-remove-organizer="${escapeHtml(entry.email)}">Remove</button></div>
        `).join("") : "No additional organizers.";
        document.getElementById("organizer-email").disabled = false;
        document.getElementById("add-organizer").disabled = false;
      }
      renderScorerManagement(await supabaseAuth.listScorerAccess());
      document.getElementById("auth-status").textContent = `Supabase access: ${access.role}.`;
      updateCloudControls();
      error.textContent = "";
      return;
    }

    if (v2Repository !== localRepository) await switchToLocal();
    setScorerMode(Boolean(user));
    document.getElementById("request-scorer-access").hidden = access.role !== "visitor";
    document.getElementById("scorer-tournaments").innerHTML = "";
    document.getElementById("scorer-error").textContent = "";
    if (access.role === "scorer") {
      document.getElementById("scorer-status").textContent = "Loading assigned tournaments…";
      await loadScorerWorkspace(user, version);
      if (version === organizerAuthVersion) {
        unsubscribeScorerUpdates = supabaseAuth.subscribeScorerUpdates(
          () => loadScorerWorkspace(user, version).catch((failure) => {
            if (version === organizerAuthVersion) {
              document.getElementById("scorer-error").textContent = failure.message;
            }
          }),
          (failure) => {
            if (version === organizerAuthVersion) {
              document.getElementById("scorer-error").textContent = failure.message;
            }
          }
        );
        unsubscribeScorerRevocation = supabaseAuth.subscribeAccessRevocation(
          () => refreshOrganizerAccess(user),
          (failure) => {
            if (version === organizerAuthVersion) {
              document.getElementById("scorer-error").textContent = failure.message;
            }
          }
        );
      }
    } else {
      document.getElementById("scorer-status").textContent =
        "No organizer access. Request scorer access to view assigned fixtures and submit scores.";
    }
    updateCloudControls();
    document.getElementById("auth-status").textContent = `Supabase access: ${access.role}.`;
  } catch (failure) {
    if (version !== organizerAuthVersion) return;
    organizerRole = "visitor";
    if (v2Repository !== localRepository) await switchToLocal();
    setScorerMode(Boolean(user));
    document.getElementById("request-scorer-access").hidden = !user;
    updateCloudControls();
    document.getElementById("auth-error").textContent = `Unable to verify organizer access: ${failure.message}`;
  }
}

async function changeOrganizer(action, email) {
  if (organizerRole !== "primary-owner" || !supabaseAuth?.currentUser) return;
  const error = document.getElementById("organizer-error");
  const button = document.getElementById("add-organizer");
  button.disabled = true;
  try {
    await supabaseAuth.manageOrganizer(action, email);
    document.getElementById("organizer-form").reset();
    await refreshOrganizerAccess(supabaseAuth.currentUser);
  } catch (failure) {
    error.textContent = `Organizer request failed: ${failure.message}`;
  } finally {
    button.disabled = organizerRole !== "primary-owner";
  }
}

document.getElementById("organizer-form").addEventListener("submit", (event) => {
  event.preventDefault();
  changeOrganizer("add", document.getElementById("organizer-email").value.trim());
});

document.getElementById("organizer-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-remove-organizer]");
  if (button && window.confirm(`Remove organizer or invitation for ${button.dataset.removeOrganizer}?`)) {
    changeOrganizer("remove", button.dataset.removeOrganizer);
  }
});

document.getElementById("scorer-invite-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = document.getElementById("scorer-management-error");
  const tournamentIds = Array.from(document.getElementById("scorer-tournament-ids").selectedOptions)
    .map((option) => option.value);
  try {
    await supabaseAuth.inviteScorer(document.getElementById("scorer-email").value.trim(), tournamentIds);
    document.getElementById("scorer-invite-form").reset();
    renderScorerManagement(await supabaseAuth.listScorerAccess());
    error.textContent = "";
  } catch (failure) {
    error.textContent = `Scorer invitation failed: ${failure.message}`;
  }
});

document.getElementById("scorer-management-list").addEventListener("click", async (event) => {
  const revoke = event.target.closest("button[data-revoke-scorer]");
  const review = event.target.closest("button[data-review-scorer]");
  const selector = document.getElementById("scorer-tournament-ids");
  const tournamentIds = Array.from(selector.selectedOptions).map((option) => option.value);
  const error = document.getElementById("scorer-management-error");
  try {
    if (revoke) await supabaseAuth.revokeScorer(revoke.dataset.revokeScorer);
    else if (review) {
      if (review.dataset.reviewScorer === "approve" && !tournamentIds.length) {
        error.textContent = "Select at least one tournament before approving a scorer.";
        return;
      }
      await supabaseAuth.reviewScorerRequest(
        review.dataset.reviewScorer,
        review.dataset.scorerUid,
        tournamentIds
      );
    } else return;
    renderScorerManagement(await supabaseAuth.listScorerAccess());
    error.textContent = "";
  } catch (failure) {
    error.textContent = `Scorer access update failed: ${failure.message}`;
  }
});

document.getElementById("request-scorer-access").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await supabaseAuth.requestScorerAccess();
    document.getElementById("scorer-status").textContent = "Scorer access request sent. An organizer must approve it.";
    document.getElementById("scorer-error").textContent = "";
  } catch (failure) {
    document.getElementById("scorer-error").textContent = `Scorer access request failed: ${failure.message}`;
  } finally {
    button.disabled = false;
  }
});

document.getElementById("scorer-tournaments").addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-score-tournament]");
  if (!form) return;
  event.preventDefault();
  const tournamentId = form.dataset.scoreTournament;
  const categoryId = form.dataset.scoreCategory;
  const matchId = form.dataset.scoreMatch;
  const stage = form.dataset.scoreStage;
  const category = scorerWorkspace?.tournaments?.[tournamentId]?.categories
    .find((entry) => entry.id === categoryId);
  const match = category?.matches.find((entry) => entry.id === matchId && entry.stage === stage);
  const error = form.querySelector("[data-scorer-match-error]");
  if (!match) {
    error.textContent = "Assigned match data is unavailable. Reload the page.";
    return;
  }
  const result = readGameScoreInputs(form, match.scoring, match);
  if (!result.valid || (result.winnerIndex === null && !result.isDraw)) {
    error.textContent = result.error || "Enter a complete match result.";
    return;
  }
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    await supabaseAuth.submitMatchScore({
      expectedRevision: scorerWorkspace.revision,
      tournamentId,
      categoryId,
      matchId,
      stage,
      games: result.games
    });
    await loadScorerWorkspace(supabaseAuth.currentUser);
    document.getElementById("scorer-error").textContent = "Score submitted.";
  } catch (failure) {
    error.textContent = `Score submission failed: ${failure.message}`;
    if (failure.code === "functions/aborted") await loadScorerWorkspace(supabaseAuth.currentUser);
  } finally {
    button.disabled = false;
  }
});

function renderSupabaseIdentity(user) {
  const status = document.getElementById("auth-status");
  const signInButton = document.getElementById("google-sign-in");
  const signOutButton = document.getElementById("google-sign-out");
  const identity = document.getElementById("auth-identity");
  document.getElementById("auth-error").textContent = "";

  if (!user) {
    identity.hidden = true;
    identity.textContent = "";
    signInButton.hidden = false;
    signOutButton.hidden = true;
    status.textContent = supabaseAuth?.getAccess
      ? "Not signed in. Tournament data remains local."
      : "Not signed in. Organizer authorization is unavailable; tournament data remains local.";
    refreshOrganizerAccess(null);
    return;
  }

  signInButton.hidden = true;
  signOutButton.hidden = false;
  const email = user.email || "No email provided";
  const verifiedLabel = user.emailVerified === true ? "Verified email" : "Email not verified";
  identity.textContent = `${verifiedLabel}: ${email} | Supabase UID: ${user.uid}`;
  identity.hidden = false;
  status.textContent = supabaseAuth?.getAccess
    ? "Signed in. Checking access and loading authorized cloud data."
    : "Signed in, but organizer authorization is unavailable.";
  refreshOrganizerAccess(user);
}

async function initializeSupabaseAuthentication() {
  const config = window.V2_SUPABASE_CONFIG;
  const signInButton = document.getElementById("google-sign-in");
  const status = document.getElementById("auth-status");
  if (!config) {
    status.textContent = "Supabase setup required: add the project URL and publishable anon key to supabase-config.js. LocalStorage remains active.";
    return;
  }

  const supabase = window.TournamentSupabase;
  if (!supabase) {
    status.textContent = "Supabase client failed to load. Check your network and Supabase setup. LocalStorage remains active.";
    document.getElementById("auth-error").textContent = "Supabase JavaScript client is unavailable.";
    return;
  }

  const missing = supabase.getMissingConfiguration(config);
  if (missing.length) {
    status.textContent = "Supabase setup required: add the project URL and publishable anon key to supabase-config.js. LocalStorage remains active.";
    document.getElementById("auth-error").textContent = `Missing Supabase configuration: ${missing.join(", ")}.`;
    return;
  }

  try {
    document.getElementById("auth-mode").textContent =
      "Google sign-in, database authorization, and cloud tournament storage are enabled.";
    supabaseAuth = await supabase.initializeOrganizerAuthorization(config);
    signInButton.disabled = false;
    supabaseAuth.onAuthStateChanged(
      (user) => renderSupabaseIdentity(user),
      (error) => {
        signInButton.disabled = true;
        refreshOrganizerAccess(null);
        document.getElementById("auth-error").textContent =
          `Unable to monitor Supabase sign-in state: ${error.message}`;
      }
    );
    status.textContent = "Google Authentication initialized. Authorized users load cloud tournaments automatically.";
  } catch (error) {
    status.textContent = "Supabase Authentication could not be initialized. LocalStorage remains active.";
    document.getElementById("auth-error").textContent = error.message;
  }
}

document.getElementById("google-sign-in").addEventListener("click", async (event) => {
  if (!supabaseAuth) return;
  const button = event.currentTarget;
  button.disabled = true;
  document.getElementById("auth-error").textContent = "";
  try {
    await supabaseAuth.signIn();
  } catch (error) {
    document.getElementById("auth-error").textContent = `Google sign-in failed: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});

async function handleSignOut(event) {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await supabaseAuth.signOut();
  } catch (error) {
    const message = `Sign-out failed: ${error.message}`;
    document.getElementById("auth-error").textContent = message;
    document.getElementById("scorer-error").textContent = message;
  } finally {
    button.disabled = false;
  }
}

document.getElementById("google-sign-out").addEventListener("click", handleSignOut);
document.getElementById("scorer-sign-out").addEventListener("click", handleSignOut);

loadApplicationState().then(initializeSupabaseAuthentication);

let csvImportRows=null;
document.getElementById("csv-import-file")?.addEventListener("change",async e=>{const f=e.target.files[0];if(f)document.getElementById("csv-import-text").value=await f.text();});
document.getElementById("csv-preview")?.addEventListener("click",()=>{
  const category=getSelectedCategory(); const box=document.getElementById("csv-preview-result");
  if(!category){box.textContent="Select a category first.";return;}
  const existing=Object.values(category.participants).map(p=>p.name);
  const result=TournamentModel.parsePlayerCsv(document.getElementById("csv-import-text").value,category.type,existing);
  csvImportRows=result.errors.length?null:result.rows;
  document.getElementById("csv-confirm").disabled=!csvImportRows;
  box.innerHTML=(result.errors.length?result.errors.map(e=>`<p class="form-error">${escapeHtml(e)}</p>`).join(""):"")
    + result.rows.map(r=>`<p>${escapeHtml(r.player)}${r.partner?" + "+escapeHtml(r.partner):""}${r.team?" ("+escapeHtml(r.team)+")":""}</p>`).join("");
});
document.getElementById("csv-cancel")?.addEventListener("click",()=>{csvImportRows=null;document.getElementById("csv-confirm").disabled=true;document.getElementById("csv-preview-result").textContent="Import cancelled; no data changed.";});
document.getElementById("csv-confirm")?.addEventListener("click",()=>{
  const category=getSelectedCategory(); if(!category||!csvImportRows)return;
  csvImportRows.forEach(r=>{
    const p1=TournamentModel.createParticipant({name:r.player,sortOrder:Object.keys(category.participants).length});
    category.participants[p1.id]=p1;
    if(r.partner){const p2=TournamentModel.createParticipant({name:r.partner,sortOrder:Object.keys(category.participants).length});category.participants[p2.id]=p2;
      const team=TournamentModel.createTeam({name:r.team,playerIds:[p1.id,p2.id],sortOrder:Object.keys(category.teams).length});category.teams[team.id]=team;addEntrantToGroups(category,team.id);}
    else if(category.type==="singles") addEntrantToGroups(category,p1.id);
  });
  csvImportRows=null;document.getElementById("csv-confirm").disabled=true;
  document.getElementById("csv-preview-result").textContent="Import complete.";
  renderParticipants();renderGroups();saveV2State();
});
