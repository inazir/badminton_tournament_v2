const TournamentRepository = (() => {
  function createLocalStorageRepository(storage) {
    function getAdapter() {
      return storage || window.localStorage;
    }
    const repository = {
      async load() {
        return TournamentStorage.load(getAdapter());
      },
      async save(store) {
        return TournamentStorage.save(store, getAdapter());
      },
      async exportBackup() {
        return TournamentStorage.exportBackup(await repository.load());
      },
      async importBackup(text) {
        const store = TournamentStorage.parseBackup(text);
        await repository.save(store);
        return store;
      }
    };
    return Object.freeze(repository);
  }

  function createCloudRepository(transport) {
    let revision = null;
    let persistedStore = null;

    function decode(record) {
      if (record === null) return { revision: 0, store: { tournaments: {} } };
      if (!record || !Number.isSafeInteger(record.revision) || record.revision < 1
          || typeof record.payload !== "string") throw new Error("Invalid cloud snapshot.");
      let store;
      try { store = JSON.parse(record.payload); } catch { throw new Error("Invalid cloud snapshot JSON."); }
      TournamentStorage.validateStore(store);
      return { revision: record.revision, store };
    }

    const repository = {
      async load() {
        const snapshot = decode(await transport.read());
        revision = snapshot.revision;
        persistedStore = JSON.parse(JSON.stringify(snapshot.store));
        return snapshot.store;
      },
      async save(store) {
        if (revision === null) throw new Error("Load cloud data before saving.");
        TournamentStorage.validateStore(store);
        const expected = revision;
        const payload = JSON.stringify(store);
        const saved = await transport.write(expected, { revision: expected + 1, payload });
        if (!saved) throw new Error("Cloud data changed on another device. Reload before retrying.");
        revision = expected + 1;
        persistedStore = JSON.parse(payload);
        return new Date().toISOString();
      },
      async exportBackup() {
        if (revision === null) throw new Error("Load cloud data before exporting.");
        return TournamentStorage.exportBackup(persistedStore);
      },
      async importBackup(text) {
        const store = TournamentStorage.parseBackup(text);
        await repository.save(store);
        return store;
      },
      async mergeLocal(localStore) {
        if (revision === null) throw new Error("Load cloud data before importing.");
        TournamentStorage.validateStore(localStore);
        const duplicates = Object.keys(localStore.tournaments).filter((id) =>
          Object.prototype.hasOwnProperty.call(persistedStore.tournaments, id)
        );
        if (duplicates.length) throw new Error("Local and cloud data contain matching tournament IDs; no data was imported.");
        const merged = { tournaments: { ...persistedStore.tournaments, ...localStore.tournaments } };
        await repository.save(merged);
        return merged;
      },
      getRevision() { return revision; },
      subscribe(onChange, onError) {
        return transport.subscribe((record) => {
          try {
            const snapshot = decode(record);
            if (revision !== null && snapshot.revision !== revision) onChange(snapshot);
          } catch (error) { onError(error); }
        }, onError);
      }
    };
    return Object.freeze(repository);
  }

  return { createLocalStorageRepository, createCloudRepository };
})();
