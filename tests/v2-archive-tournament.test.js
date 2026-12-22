const assert = require("node:assert/strict");
const test = require("node:test");

global.window = globalThis;
const Model = require("../v2-model.js");
const Storage = require("../v2-storage.js");
const FunctionsStorage = require("../functions/v2-storage.js");

function storeWith(tournament) {
  return { tournaments: { [tournament.id]: tournament } };
}

test("archive preserves the previous status and restore returns to it", () => {
  for (const status of ["draft", "published", "completed"]) {
    const tournament = Model.createTournament({ id: `t-${status}`, name: "Cup", status });
    Model.archiveTournament(tournament);
    assert.equal(tournament.status, "archived");
    assert.equal(tournament.preArchiveStatus, status);
    Model.restoreTournament(tournament);
    assert.equal(tournament.status, status);
    assert.equal("preArchiveStatus" in tournament, false);
  }
});

test("archiving an archived tournament keeps its original pre-archive status", () => {
  const tournament = Model.createTournament({ id: "t1", name: "Cup", status: "published" });
  Model.archiveTournament(tournament);
  Model.archiveTournament(tournament);
  assert.equal(tournament.preArchiveStatus, "published");
});

test("restore without a pre-archive status falls back to draft", () => {
  const tournament = Model.createTournament({ id: "t2", name: "Old", status: "archived" });
  delete tournament.preArchiveStatus;
  Model.restoreTournament(tournament);
  assert.equal(tournament.status, "draft");
  assert.equal("preArchiveStatus" in tournament, false);
});

test("edit-form status changes set and clear preArchiveStatus", () => {
  const tournament = Model.createTournament({ id: "t3", name: "Cup", status: "completed" });
  Model.applyTournamentStatus(tournament, "archived");
  assert.equal(tournament.status, "archived");
  assert.equal(tournament.preArchiveStatus, "completed");
  // Re-saving the form while still archived must not overwrite the original.
  Model.applyTournamentStatus(tournament, "archived");
  assert.equal(tournament.preArchiveStatus, "completed");
  Model.applyTournamentStatus(tournament, "published");
  assert.equal(tournament.status, "published");
  assert.equal("preArchiveStatus" in tournament, false);
});

test("creating a tournament directly as archived restores to draft", () => {
  const tournament = Model.createTournament({ id: "t4", name: "New", status: "archived" });
  assert.equal(tournament.preArchiveStatus, "draft");
  const kept = Model.createTournament({
    id: "t5", name: "Kept", status: "archived", preArchiveStatus: "published"
  });
  assert.equal(kept.preArchiveStatus, "published");
});

test("storage validation allows archived tournaments with a valid preArchiveStatus", () => {
  for (const status of ["draft", "published", "completed"]) {
    const tournament = Model.createTournament({
      id: `ok-${status}`, name: "Cup", status: "archived", preArchiveStatus: status
    });
    assert.equal(Storage.validateStore(storeWith(tournament)).tournaments[tournament.id]
      .preArchiveStatus, status);
    assert.equal(FunctionsStorage.validateStore(storeWith(tournament)).tournaments[tournament.id]
      .preArchiveStatus, status);
  }
  const noPre = Model.createTournament({ id: "ok-none", name: "Cup", status: "archived" });
  delete noPre.preArchiveStatus;
  Storage.validateStore(storeWith(noPre));
  const nullPre = Model.createTournament({ id: "ok-null", name: "Cup", status: "published" });
  nullPre.preArchiveStatus = null;
  Storage.validateStore(storeWith(nullPre));
});

test("storage validation rejects an invalid preArchiveStatus", () => {
  for (const bad of ["archived", "bogus", 42]) {
    const tournament = Model.createTournament({ id: "bad", name: "Cup", status: "archived" });
    tournament.preArchiveStatus = bad;
    assert.throws(() => Storage.validateStore(storeWith(tournament)),
      /Invalid pre-archive status/);
    assert.throws(() => FunctionsStorage.validateStore(storeWith(tournament)),
      /Invalid pre-archive status/);
  }
});

test("export and import retain archived status and preArchiveStatus", () => {
  const tournament = Model.createTournament({ id: "keep", name: "Cup", status: "published" });
  Model.archiveTournament(tournament);
  const backup = Storage.exportBackup(storeWith(tournament));
  const imported = Storage.parseBackup(backup);
  assert.equal(imported.tournaments.keep.status, "archived");
  assert.equal(imported.tournaments.keep.preArchiveStatus, "published");
});
