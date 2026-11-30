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

  return { createLocalStorageRepository };
})();
