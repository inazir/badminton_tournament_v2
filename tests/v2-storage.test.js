const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const context = vm.createContext({ window: {} });
const model = vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-model.js"), "utf8")}\nTournamentModel;`,
  context
);
const storage = vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-storage.js"), "utf8")}\nTournamentStorage;`,
  context
);
const repositoryApi = vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-repository.js"), "utf8")}\nTournamentRepository;`,
  context
);

test("cloud repository preserves schema and rejects stale revisions", async () => {
  let record = null;
  const transport = {
    async read() { return record; },
    async write(expected, next) {
      if ((record?.revision || 0) !== expected) return false;
      record = next;
      return true;
    },
    subscribe() { return () => {}; }
  };
  const first = repositoryApi.createCloudRepository(transport);
  const second = repositoryApi.createCloudRepository(transport);
  await first.load();
  await second.load();
  const store = createValidStore();
  await first.save(store);
  assert.deepEqual(JSON.parse(record.payload), JSON.parse(JSON.stringify(store)));
  await assert.rejects(second.save(store), /changed on another device/);
  assert.equal(record.revision, 1);
  await second.exportBackup();
  await assert.rejects(second.save(store), /changed on another device/);
  await second.load();
  await assert.rejects(second.mergeLocal(store), /matching tournament IDs/);
  assert.equal(record.revision, 1);
  const otherStore = { tournaments: { other: model.createTournament({ id: "other", name: "Other" }) } };
  await second.mergeLocal(otherStore);
  assert.equal(record.revision, 2);
  assert.deepEqual(Object.keys(JSON.parse(record.payload).tournaments).sort(), ["other", "tournament-a"]);
});

test("cloud controls retain local data and pause edits on remote changes", async () => {
  const source = fs.readFileSync(path.join(root, "v2-app.js"), "utf8");
  const end = source.indexOf("\nfunction renderApplication()");
  assert.ok(end > 0);
  const elements = {};
  const localStore = createValidStore();
  let record = null;
  let listener;
  const local = { load: async () => JSON.parse(JSON.stringify(localStore)) };
  const transport = {
    read: async () => record,
    write: async (expected, next) => {
      if ((record?.revision || 0) !== expected) return false;
      record = next;
      return true;
    },
    subscribe: (callback) => { listener = callback; return () => {}; }
  };
  const ui = vm.createContext({
    TournamentModel: model,
    TournamentRepository: { createLocalStorageRepository: () => local, createCloudRepository: repositoryApi.createCloudRepository },
    document: {
      getElementById(id) { return elements[id] ||= { addEventListener(_type, callback) { this.handler = callback; } }; },
      querySelector: () => ({ classList: { toggle() {} } })
    },
    supabaseAuth: { currentUser: {}, createCloudTransport: () => transport },
    organizerRole: "organizer",
    renderApplication: () => {},
    window: { confirm: () => true }
  });
  vm.runInContext(source.slice(0, end), ui);
  await elements["use-cloud"].handler();
  assert.equal(vm.runInContext("v2Repository !== localRepository && storageReady", ui), true);
  await elements["import-local-cloud"].handler();
  assert.equal(JSON.parse(record.payload).tournaments["tournament-a"].name, localStore.tournaments["tournament-a"].name);
  assert.ok(localStore.tournaments["tournament-a"]);
  listener({ revision: 2, payload: record.payload });
  assert.equal(vm.runInContext("storageReady", ui), false);
  assert.match(elements["sync-status"].textContent, /Cloud data changed/);
});

test("cloud failures are classified without marking cloud data stale", async () => {
  const source = fs.readFileSync(path.join(root, "v2-app.js"), "utf8");
  const end = source.indexOf("\nfunction renderApplication()");
  assert.ok(end > 0);
  const elements = {};
  let record = null;
  let errorListener;
  const local = { load: async () => JSON.parse(JSON.stringify(createValidStore())) };
  const transport = {
    read: async () => record,
    write: async (expected, next) => {
      if ((record?.revision || 0) !== expected) return false;
      record = next;
      return true;
    },
    subscribe: (_onChange, onError) => { errorListener = onError; return () => {}; }
  };
  const ui = vm.createContext({
    TournamentModel: model,
    TournamentRepository: { createLocalStorageRepository: () => local, createCloudRepository: repositoryApi.createCloudRepository },
    document: {
      getElementById(id) { return elements[id] ||= { addEventListener(_type, callback) { this.handler = callback; } }; },
      querySelector: () => ({ classList: { toggle() {} } })
    },
    supabaseAuth: { currentUser: {}, createCloudTransport: () => transport },
    organizerRole: "organizer",
    renderApplication: () => {},
    window: { confirm: () => true }
  });
  vm.runInContext(source.slice(0, end), ui);
  await elements["use-cloud"].handler();
  assert.equal(vm.runInContext("storageReady", ui), true);

  errorListener({ category: "auth", message: "JWT expired" });
  assert.equal(vm.runInContext("storageReady", ui), true);
  assert.match(elements["cloud-error"].textContent, /authentication failed/i);
  assert.match(elements["cloud-error"].textContent, /sign in again/i);

  errorListener({ category: "permission", message: "permission denied" });
  assert.equal(vm.runInContext("storageReady", ui), true);
  assert.match(elements["cloud-error"].textContent, /access was denied/i);

  errorListener({ category: "schema", message: "Could not find the 'games' column in the schema cache" });
  assert.equal(vm.runInContext("storageReady", ui), true);
  assert.match(elements["cloud-error"].textContent, /schema mismatch/i);

  errorListener({ category: "network", message: "connect ECONNREFUSED" });
  assert.equal(vm.runInContext("storageReady", ui), true);
  assert.match(elements["cloud-error"].textContent, /connection failed/i);

  errorListener({ category: "revision-conflict", code: "functions/aborted" });
  assert.equal(vm.runInContext("storageReady", ui), false);
  assert.match(elements["sync-status"].textContent, /Cloud data changed/);
});

function createValidStore() {
  const tournament = model.createTournament({ id: "tournament-a", name: "Local Open" });
  const category = model.createCategory({ id: "category-a", name: "Singles", type: "singles" });
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" }
  };
  category.groups = {
    "group-a": { id: "group-a", name: "Group A", entrantIds: ["a", "b"] }
  };
  category.groupConfig = {
    groupCount: 1,
    allocationMethod: "manual",
    roundRobinType: "single",
    approved: true
  };
  category.fixtures = {
    type: "round-robin",
    roundRobinType: "single",
    groups: { "group-a": { rounds: 1, byes: [] } }
  };
  category.matches = {
    "match-a": {
      id: "match-a",
      groupId: "group-a",
      leg: 1,
      round: 1,
      t1: "a",
      t2: "b",
      games: []
    }
  };
  category.playoffFormat = "single-elimination";
  category.playoffs = model.generatePlayoffBracket(["a", "b"], "single-elimination", category.scoring);

  const doubles = model.createCategory({ id: "category-b", name: "Doubles", type: "doubles" });
  doubles.participants = {
    p1: { id: "p1", name: "Player 1" },
    p2: { id: "p2", name: "Player 2" },
    p3: { id: "p3", name: "Player 3" },
    p4: { id: "p4", name: "Player 4" }
  };
  doubles.teams = {
    "team-a": { id: "team-a", name: "Team A", playerIds: ["p1", "p2"] },
    "team-b": { id: "team-b", name: "Team B", playerIds: ["p3", "p4"] }
  };
  doubles.groups = {
    "group-b": { id: "group-b", name: "Group B", entrantIds: ["team-a", "team-b"] }
  };
  doubles.groupConfig = {
    groupCount: 1,
    allocationMethod: "manual",
    roundRobinType: "single",
    approved: true
  };
  doubles.fixtures = {
    type: "round-robin",
    roundRobinType: "single",
    groups: { "group-b": { rounds: 1, byes: [] } }
  };
  doubles.matches = {
    "match-b": {
      id: "match-b",
      groupId: "group-b",
      leg: 1,
      round: 1,
      t1: "team-a",
      t2: "team-b",
      games: [{ s1: "21", s2: "18" }]
    }
  };
  doubles.playoffFormat = "single-elimination";
  doubles.playoffs = model.generatePlayoffBracket(
    ["team-a", "team-b"],
    "single-elimination",
    doubles.scoring
  );
  tournament.categories[doubles.id] = doubles;
  tournament.categories[category.id] = category;
  const store = model.createStore();
  store.tournaments[tournament.id] = tournament;
  return store;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createMemoryStorage(initialValue = null, options = {}) {
  const values = new Map(initialValue === null ? [] : [[storage.storageKey, initialValue]]);
  let setCalls = 0;
  return {
    getItem(key) {
      if (options.failGet) throw new Error("storage read failed");
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      setCalls += 1;
      if (options.failSet) throw new Error("storage write failed");
      values.set(key, value);
    },
    get value() {
      return values.get(storage.storageKey) ?? null;
    },
    get setCalls() {
      return setCalls;
    }
  };
}

function backupEnvelope(data, overrides = {}) {
  return {
    format: storage.backupFormat,
    applicationVersion: storage.applicationVersion,
    schemaVersion: storage.schemaVersion,
    backupCreatedAt: "2026-01-02T03:04:05.000Z",
    data,
    ...overrides
  };
}

test("JSON backups include metadata and round-trip the complete application data", () => {
  const store = createValidStore();
  const createdAt = "2026-02-03T04:05:06.000Z";
  const text = storage.exportBackup(store, createdAt);
  const backup = JSON.parse(text);

  assert.equal(backup.format, storage.backupFormat);
  assert.equal(backup.applicationVersion, storage.applicationVersion);
  assert.equal(backup.schemaVersion, storage.schemaVersion);
  assert.equal(backup.backupCreatedAt, createdAt);
  assert.deepEqual(backup.data, clone(store));
  assert.deepEqual(clone(storage.parseBackup(text)), clone(store));
});

test("court configuration, assignments, and legacy court names round-trip through JSON backups", () => {
  const store = createValidStore();
  const tournament = store.tournaments["tournament-a"];
  tournament.courts = {
    "court-a": { id: "court-a", name: "Court One" }
  };
  tournament.categories["category-a"].matches["match-a"].courtId = "court-a";
  tournament.categories["category-a"].matches["match-a"].court = "Court One";

  const text = storage.exportBackup(store, "2026-03-01T10:00:00.000Z");
  const restored = storage.parseBackup(text);
  assert.equal(restored.tournaments["tournament-a"].courts["court-a"].name, "Court One");
  assert.equal(restored.tournaments["tournament-a"].categories["category-a"].matches["match-a"].courtId, "court-a");
  assert.equal(restored.tournaments["tournament-a"].categories["category-a"].matches["match-a"].court, "Court One");

  const legacy = createValidStore();
  legacy.tournaments["tournament-a"].courts = {};
  legacy.tournaments["tournament-a"].categories["category-a"].matches["match-a"].court = "Center Court";
  const legacyRestored = storage.parseBackup(storage.exportBackup(legacy));
  const legacyMatch = legacyRestored.tournaments["tournament-a"].categories["category-a"].matches["match-a"];
  assert.equal(legacyMatch.court, "Center Court");
  assert.equal(typeof legacyMatch.courtId, "string");
  assert.ok(legacyRestored.tournaments["tournament-a"].courts[legacyMatch.courtId]);
});

test("invalid JSON, unsupported versions, and invalid nested records are rejected", () => {
  assert.throws(() => storage.parseBackup("{"), /not valid JSON/);
  assert.throws(
    () => storage.parseBackup(JSON.stringify(backupEnvelope({}, { schemaVersion: 999 }))),
    /Unsupported backup schema version/
  );
  assert.throws(
    () => storage.parseBackup(JSON.stringify({ ...backupEnvelope({}), format: "other-app" })),
    /not a Badminton Tournament Manager V2 backup/
  );

  const invalidCases = [
    (store) => { store.tournaments["tournament-a"].name = ""; },
    (store) => {
      store.tournaments["tournament-a"].categories["category-a"].participants.a.name = "";
    },
    (store) => {
      store.tournaments["tournament-a"].categories["category-a"].groups["group-a"].entrantIds = ["missing"];
    },
    (store) => {
      store.tournaments["tournament-a"].categories["category-a"].matches["match-a"].games = [
        { s1: "not-a-score", s2: "18" }
      ];
    },
    (store) => {
      store.tournaments["tournament-a"].categories["category-a"].scoring.gamesPerMatch = 2;
    },
    (store) => {
      const category = store.tournaments["tournament-a"].categories["category-a"];
      category.matches["duplicate"] = {
        ...category.matches["match-a"],
        id: "duplicate"
      };
    }
  ];
  invalidCases.forEach((mutate) => {
    const data = createValidStore();
    mutate(data);
    assert.throws(() => storage.parseBackup(JSON.stringify(backupEnvelope(data))));
  });
});

test("valid playoff brackets retain empty bye slots during validation", () => {
  const store = createValidStore();
  const category = store.tournaments["tournament-a"].categories["category-a"];
  ["c", "d", "e"].forEach((id) => {
    category.participants[id] = { id, name: `Player ${id.toUpperCase()}` };
    category.groups["group-a"].entrantIds.push(id);
  });
  category.playoffFormat = "single-elimination";
  category.playoffs = model.generatePlayoffBracket(
    ["a", "b", "c", "d", "e"],
    "single-elimination",
    category.scoring
  );
  assert.equal(storage.validateStore(store), store);
});

test("cloud snapshots accept empty playoffs but reject configured playoffs without a supported format", async () => {
  const store = createValidStore();
  const category = store.tournaments["tournament-a"].categories["category-a"];
  category.playoffs = { matches: {} };
  const repository = repositoryApi.createCloudRepository({
    async read() { return { revision: 3, payload: JSON.stringify(store) }; }
  });

  const loaded = await repository.load();
  assert.equal(JSON.stringify(loaded.tournaments["tournament-a"].categories["category-a"].playoffs), '{"matches":{}}');

  category.playoffs = {};
  assert.equal(storage.validateStore(store), store);

  const invalidPlayoffs = [
    { qualifierIds: ["a", "b"], matches: {} },
    { format: "unsupported", matches: {} },
    { matches: {}, scoring: {} },
    { matches: { "playoff-a": { id: "playoff-a" } } }
  ];
  invalidPlayoffs.forEach((playoffs) => {
    const invalidStore = createValidStore();
    invalidStore.tournaments["tournament-a"].categories["category-a"].playoffs = playoffs;
    assert.throws(() => storage.validateStore(invalidStore), /Invalid playoff format/);
  });
});

test("group size configuration validates existing group capacity", () => {
  const store = model.createStore();
  const tournament = model.createTournament({ id: "capacity-tournament", name: "Capacity" });
  const category = model.createCategory({ id: "capacity-category", name: "Pairs" });
  category.participants = Object.fromEntries(Array.from({ length: 6 }, (_, index) => {
    const id = `player-${index + 1}`;
    return [id, { id, name: id }];
  }));
  category.teams = {
    a: { id: "a", name: "A", playerIds: ["player-1", "player-2"] },
    b: { id: "b", name: "B", playerIds: ["player-3", "player-4"] },
    c: { id: "c", name: "C", playerIds: ["player-5", "player-6"] }
  };
  category.groupConfig = {
    groupCount: 1,
    groupSize: 2,
    allocationMethod: "manual",
    approved: false
  };
  category.groups = {
    "group-a": { id: "group-a", name: "Group A", entrantIds: ["a", "b", "c"] }
  };
  tournament.categories[category.id] = category;
  store.tournaments[tournament.id] = tournament;

  assert.throws(() => storage.validateStore(store), /exceeds configured capacity/);
  category.groupConfig.groupSize = 3;
  assert.doesNotThrow(() => storage.validateStore(store));
});

test("invalid backup imports never write and a valid import replaces data only after validation", async () => {
  const existing = createValidStore();
  existing.tournaments["tournament-a"].name = "Existing";
  const existingRaw = JSON.stringify({ schemaVersion: storage.schemaVersion, data: existing });
  const memoryStorage = createMemoryStorage(existingRaw);
  const repository = repositoryApi.createLocalStorageRepository(memoryStorage);
  const invalidText = JSON.stringify(backupEnvelope({ tournaments: {} }, { schemaVersion: 50 }));

  await assert.rejects(repository.importBackup(invalidText), /Unsupported backup schema version/);
  assert.equal(memoryStorage.setCalls, 0);
  assert.equal(memoryStorage.value, existingRaw);

  const invalidNestedData = createValidStore();
  invalidNestedData.tournaments["tournament-a"].categories["category-a"].participants.a.name = "";
  await assert.rejects(
    repository.importBackup(JSON.stringify(backupEnvelope(invalidNestedData))),
    /Invalid V2 data/
  );
  assert.equal(memoryStorage.setCalls, 0);
  assert.equal(memoryStorage.value, existingRaw);

  const replacement = createValidStore();
  replacement.tournaments["tournament-a"].name = "Restored";
  const imported = await repository.importBackup(storage.exportBackup(replacement));
  assert.equal(imported.tournaments["tournament-a"].name, "Restored");
  assert.equal(JSON.parse(memoryStorage.value).schemaVersion, storage.schemaVersion);
  assert.equal(JSON.parse(memoryStorage.value).data.tournaments["tournament-a"].name, "Restored");
});

test("repository reports read and write failures without replacing saved data", async () => {
  const readFailure = repositoryApi.createLocalStorageRepository(createMemoryStorage(null, { failGet: true }));
  await assert.rejects(readFailure.load(), /storage read failed/);

  const originalWindow = context.window;
  context.window = Object.defineProperty({}, "localStorage", {
    get() {
      throw new Error("storage access denied");
    }
  });
  const inaccessibleRepository = repositoryApi.createLocalStorageRepository();
  await assert.rejects(inaccessibleRepository.load(), /storage access denied/);
  context.window = originalWindow;

  const existingRaw = JSON.stringify({
    schemaVersion: storage.schemaVersion,
    data: createValidStore()
  });
  const writeFailureStorage = createMemoryStorage(existingRaw, { failSet: true });
  const repository = repositoryApi.createLocalStorageRepository(writeFailureStorage);
  await assert.rejects(repository.save(createValidStore()), /storage write failed/);
  await assert.rejects(repository.importBackup(storage.exportBackup(createValidStore())), /storage write failed/);
  assert.equal(writeFailureStorage.value, existingRaw);
});

test("local repository loads empty storage and exports the persisted snapshot", async () => {
  const memoryStorage = createMemoryStorage();
  const repository = repositoryApi.createLocalStorageRepository(memoryStorage);
  assert.deepEqual(clone(await repository.load()), { tournaments: {} });

  const store = createValidStore();
  await repository.save(store);
  const backup = JSON.parse(await repository.exportBackup());
  assert.deepEqual(backup.data, clone(store));
});

test("partial fixture draws persist unchanged with independent group match counts", async () => {
  const tournament = model.createTournament({ id: "partial-tournament", name: "Partial Draw" });
  const category = model.createCategory({ id: "partial-category", name: "Singles", type: "singles" });
  category.participants = Object.fromEntries(Array.from({ length: 14 }, (_, index) => {
    const id = `entrant-${index + 1}`;
    return [id, { id, name: id }];
  }));
  const firstGroup = {
    id: "group-a",
    name: "Group A",
    entrantIds: Object.keys(category.participants).slice(0, 8)
  };
  const secondGroup = {
    id: "group-b",
    name: "Group B",
    entrantIds: Object.keys(category.participants).slice(8)
  };
  category.groups = { [firstGroup.id]: firstGroup, [secondGroup.id]: secondGroup };
  category.groupConfig = {
    groupCount: 2,
    groupSize: 8,
    allocationMethod: "manual",
    approved: true
  };
  const configurations = [
    [firstGroup, 5],
    [secondGroup, 3]
  ];
  const fixtureGroups = {};
  category.matches = {};
  configurations.forEach(([group, matchesPerTeam]) => {
    const schedule = model.generatePartialRoundRobin(group, matchesPerTeam);
    fixtureGroups[group.id] = {
      rounds: schedule.rounds,
      byes: schedule.byes,
      roundRobinType: "partial",
      matchesPerTeam
    };
    schedule.matches.forEach((match) => {
      category.matches[match.id] = match;
    });
  });
  category.fixtures = {
    type: "round-robin",
    roundRobinType: "partial",
    groups: fixtureGroups
  };
  tournament.categories[category.id] = category;
  const store = model.createStore();
  store.tournaments[tournament.id] = tournament;
  const memoryStorage = createMemoryStorage();
  const repository = repositoryApi.createLocalStorageRepository(memoryStorage);

  await repository.save(store);
  const loaded = await repository.load();
  const restoredCategory = loaded.tournaments[tournament.id].categories[category.id];
  assert.deepEqual(clone(restoredCategory.fixtures), clone(category.fixtures));
  assert.deepEqual(clone(restoredCategory.matches), clone(category.matches));
  assert.deepEqual(
    Object.values(restoredCategory.fixtures.groups).map((group) => group.matchesPerTeam),
    [5, 3]
  );
});

test("existing schema-v2 local data remains readable without being rewritten", async () => {
  const store = createValidStore();
  const raw = JSON.stringify({
    schemaVersion: storage.schemaVersion,
    savedAt: "2026-03-04T05:06:07.000Z",
    data: store
  });
  const memoryStorage = createMemoryStorage(raw);
  const repository = repositoryApi.createLocalStorageRepository(memoryStorage);

  const loaded = await repository.load();
  // Legacy matches are backfilled with permanent numbers in memory only;
  // the stored raw value is not rewritten on load.
  assert.ok(Object.values(loaded.tournaments["tournament-a"].categories["category-a"].matches)
    .every((match) => Number.isInteger(match.match_number) && match.match_number >= 1));
  assert.equal(memoryStorage.setCalls, 0);
  assert.equal(memoryStorage.value, raw);
});

test("legacy backup migration preserves existing scoring settings and match results", () => {
  const store = createValidStore();
  const category = store.tournaments["tournament-a"].categories["category-a"];
  category.scoring = {
    ...category.scoring,
    gamePointsToWin: 15,
    gamesPerMatch: 1,
    winningMargin: 0,
    maxPoints: null
  };
  category.matches["match-a"].games = [{ s1: "15", s2: "10" }];
  const legacyData = clone(store);
  delete legacyData.tournaments["tournament-a"].startDate;

  const backup = backupEnvelope(legacyData, { schemaVersion: 1 });
  const migrated = storage.parseBackup(JSON.stringify(backup));
  const migratedCategory = migrated.tournaments["tournament-a"].categories["category-a"];
  assert.equal(migratedCategory.scoring.gamePointsToWin, 15);
  assert.equal(migratedCategory.scoring.gamesPerMatch, 1);
  assert.equal(migratedCategory.matches["match-a"].games[0].s1, "15");
  assert.equal(migrated.tournaments["tournament-a"].startDate, "");
});

test("corrupt local data is preserved and can be recovered from a validated backup", async () => {
  const corruptRaw = '{"schemaVersion":2,"data":';
  const memoryStorage = createMemoryStorage(corruptRaw);
  const repository = repositoryApi.createLocalStorageRepository(memoryStorage);

  await assert.rejects(repository.load(), /preserved for recovery/);
  assert.equal(memoryStorage.value, corruptRaw, "original corrupt value remains untouched");
  assert.equal(storage.getRecoveryData(memoryStorage), corruptRaw);

  const recoveredStore = createValidStore();
  const imported = await repository.importBackup(storage.exportBackup(recoveredStore));
  assert.deepEqual(clone(imported), clone(recoveredStore));
  assert.deepEqual(clone(await repository.load()), clone(recoveredStore));
  assert.equal(storage.getRecoveryData(memoryStorage), corruptRaw,
    "recovery copy remains available after importing a replacement backup");
});

test("schema-v1 local migration preserves original data and empty-games legacy scores", async () => {
  const legacyStore = createValidStore();
  const category = legacyStore.tournaments["tournament-a"].categories["category-a"];
  category.matches["match-a"].games = [];
  category.matches["match-a"].s1 = 21;
  category.matches["match-a"].s2 = 19;
  category.matches["match-a"].time = "10:00-10:20";
  const raw = JSON.stringify({ schemaVersion: 1, data: legacyStore });
  const memoryStorage = createMemoryStorage(raw);
  const repository = repositoryApi.createLocalStorageRepository(memoryStorage);

  const migrated = await repository.load();
  const migratedMatch = migrated.tournaments["tournament-a"]
    .categories["category-a"].matches["match-a"];
  assert.deepEqual(clone(migratedMatch.games), [{ s1: "21", s2: "19" }]);
  assert.equal(migratedMatch.legacySingleGame, true);
  assert.equal(migratedMatch.time, "10:00-10:20");
  assert.equal(storage.getPreMigrationBackup(memoryStorage), raw);
  assert.equal(JSON.parse(memoryStorage.value).schemaVersion, storage.schemaVersion);
});

test("legacy match time ranges render as editable text and validate safely", () => {
  const source = fs.readFileSync(path.join(root, "v2-app.js"), "utf8");
  const helpers = source.match(/function isValidMatchTime\(value\) \{[\s\S]*?\n\}\n\nfunction renderMatchTimeField\(match\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(helpers, "match time helpers must remain defined");
  const context = vm.createContext({ escapeHtml: (value) => String(value) });
  vm.runInContext(helpers, context);

  assert.match(
    vm.runInContext('renderMatchTimeField({ time: "10:00-10:20" })', context),
    /type="text"[^>]*value="10:00-10:20"/
  );
  assert.match(
    vm.runInContext('renderMatchTimeField({ time: "10:00" })', context),
    /type="time"[^>]*value="10:00"/
  );
  assert.equal(vm.runInContext('isValidMatchTime("10:00-10:20")', context), true);
  assert.equal(vm.runInContext('isValidMatchTime("10:20-10:00")', context), false);
  assert.equal(vm.runInContext('isValidMatchTime("25:00")', context), false);
});

test("auto-schedule settings and match locks validate and round-trip in backups", () => {
  const store = createValidStore();
  const tournament = store.tournaments["tournament-a"];
  tournament.scheduling = {
    matchDurationMinutes: 12,
    minRestMinutes: 12,
    startTime: "09:00",
    hallEndTime: "19:30",
    knockoutGapMinutes: 24,
    knockoutDurationMinutes: 15,
    warningsEnabled: true,
    playoffPlan: { "category-a": { format: "single-elimination", qualifiers: 4 } },
    reservations: { "court-1": [{ startTime: "12:00", endTime: "12:30" }] }
  };
  tournament.categories["category-a"].matches["match-a"].scheduleLocked = true;
  const backup = storage.exportBackup(store);
  const imported = storage.parseBackup(backup);
  assert.deepEqual(clone(imported), clone(store));

  const invalid = (mutate, pattern) => {
    const candidate = clone(store);
    mutate(candidate.tournaments["tournament-a"]);
    assert.throws(() => storage.validateStore(candidate), pattern);
  };
  invalid((t) => { t.scheduling = "fast"; }, /scheduling/);
  invalid((t) => { t.scheduling.matchDurationMinutes = 0; }, /matchDurationMinutes/);
  invalid((t) => { t.scheduling.minRestMinutes = 121; }, /minRestMinutes/);
  invalid((t) => { t.scheduling.knockoutGapMinutes = 241; }, /knockoutGapMinutes/);
  invalid((t) => { t.scheduling.knockoutDurationMinutes = 121; }, /knockoutDurationMinutes/);
  invalid((t) => { t.scheduling.startTime = "9am"; }, /startTime/);
  invalid((t) => { t.scheduling.hallEndTime = "24:00"; }, /hallEndTime/);
  invalid((t) => { t.scheduling.warningsEnabled = "yes"; }, /warningsEnabled/);
  invalid((t) => { t.scheduling.playoffPlan["category-a"].qualifiers = 1; }, /qualifiers/);
  invalid((t) => { t.scheduling.playoffPlan["category-a"].format = 4; }, /format/);
  invalid((t) => { t.scheduling.reservations = []; }, /reservations/);
  invalid((t) => {
    t.categories["category-a"].matches["match-a"].scheduleLocked = "yes";
  }, /scheduleLocked/);
  invalid((t) => {
    const playoff = Object.values(t.categories["category-a"].playoffs.matches)[0];
    playoff.scheduleLocked = 1;
  }, /scheduleLocked/);

  // Absent scheduling stays valid (app defaults apply).
  const bare = createValidStore();
  delete bare.tournaments["tournament-a"].scheduling;
  assert.doesNotThrow(() => storage.validateStore(bare));
});
