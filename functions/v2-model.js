const TournamentModel = (() => {
  const allowedStatuses = ["draft", "published", "completed", "archived"];
  const preArchiveStatuses = ["draft", "published", "completed"];
  const categoryFormats = ["group-round-robin", "single-league-fixed-matches"];
  const matchStatuses = ["scheduled", "in-progress", "suspended", "completed", "cancelled"];
  const matchResultTypes = ["win", "draw", "no-result", "walkover", "retirement", "disqualification"];
  const fixedLeagueLimits = Object.freeze({
    minEntrants: 2,
    maxEntrants: 64,
    minMatchesPerEntrant: 1,
    maxMatchesPerEntrant: 32,
    maxFixtures: 512,
    maxRounds: 64,
    defaultSearchBudget: 200000,
    maxSearchBudget: 1000000
  });

  function createId(prefix) {
    if (globalThis.crypto && globalThis.crypto.randomUUID) {
      return `${prefix}_${globalThis.crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }

  function archiveTournament(tournament) {
    if (!tournament || tournament.status === "archived") return tournament;
    tournament.preArchiveStatus = preArchiveStatuses.includes(tournament.status)
      ? tournament.status : "draft";
    tournament.status = "archived";
    return tournament;
  }

  function restoreTournament(tournament) {
    if (!tournament || tournament.status !== "archived") return tournament;
    tournament.status = preArchiveStatuses.includes(tournament.preArchiveStatus)
      ? tournament.preArchiveStatus : "draft";
    delete tournament.preArchiveStatus;
    return tournament;
  }

  function applyTournamentStatus(tournament, status) {
    if (!tournament || !allowedStatuses.includes(status)) return tournament;
    if (status === "archived") {
      if (tournament.status !== "archived") archiveTournament(tournament);
    } else {
      tournament.status = status;
      delete tournament.preArchiveStatus;
    }
    return tournament;
  }

  function createTournament(input = {}) {
    const status = allowedStatuses.includes(input.status) ? input.status : "draft";
    return {
      id: input.id || createId("tournament"),
      name: String(input.name || "").trim(),
      startDate: input.startDate || "",
      endDate: input.endDate || "",
      description: String(input.description || "").trim(),
      status,
      ...(status === "archived" ? {
        preArchiveStatus: preArchiveStatuses.includes(input.preArchiveStatus)
          ? input.preArchiveStatus : "draft"
      } : {}),
      courts: input.courts && typeof input.courts === "object" ? input.courts : {},
      nextMatchNumber: Number.isSafeInteger(input.nextMatchNumber) && input.nextMatchNumber >= 1 ? input.nextMatchNumber : 1,
      referees: input.referees && typeof input.referees === "object" ? input.referees : {},
      scheduling: input.scheduling && typeof input.scheduling === "object" ? input.scheduling : { matchDurationMinutes: 30, minRestMinutes: 0, warningsEnabled: true },
      // Optional tournament tie-breaker default (policy v2). Absent means
      // the universal default order; it is never materialised on save.
      ...(isValidTieBreakerOrder(input.tieBreakers)
        ? { tieBreakers: input.tieBreakers.slice() } : {}),
      categories: {}
    };
  }


  // Permanent tournament-wide match numbering. match_number is the persisted
  // field name (matchNumber accepted on read for compatibility). Numbers are
  // allocated only from the tournament counter, never from MAX(existing)+1
  // during normal operation, so deleted numbers are never reused.
  function matchNumberOf(match) {
    const value = match?.match_number ?? match?.matchNumber;
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
  }
  function matchLabel(match) {
    const number = typeof match === "number" ? match : matchNumberOf(match);
    return number ? `M${number}` : "M—";
  }
  function allTournamentMatches(tournament) {
    const entries = [];
    Object.values(tournament?.categories || {}).forEach((category) => {
      Object.values(category.matches || {}).forEach((match) => entries.push({ category, match, stage: "group" }));
      Object.values(category.playoffs?.matches || {}).forEach((match) => entries.push({ category, match, stage: "playoff" }));
    });
    return entries;
  }
  function deterministicMatchOrder(tournament) {
    const entries = [];
    Object.values(tournament?.categories || {}).forEach((category, categoryIndex) => {
      const groupOrder = new Map(Object.keys(category.groups || {}).map((id, index) => [id, index]));
      Object.values(category.matches || {}).forEach((match, index) => entries.push({
        category, match, stage: "group",
        key: [categoryIndex, 0, match.round || 1, groupOrder.get(match.groupId) ?? 999, match.leg || 1, index]
      }));
      Object.values(category.playoffs?.matches || {}).forEach((match, index) => entries.push({
        category, match, stage: "playoff",
        key: [categoryIndex, 1, match.round || 1, 0, 0, index]
      }));
    });
    return entries.sort((a, b) => {
      for (let i = 0; i < a.key.length; i += 1) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
      return String(a.match.id).localeCompare(String(b.match.id));
    });
  }
  // Backfill/allocate missing numbers. Existing valid numbers are preserved.
  // Duplicate/invalid numbers are repaired by allocating fresh counter values
  // to later duplicates (first occurrence in deterministic order keeps it).
  function assignMatchNumbers(tournament, options = {}) {
    if (!tournament || typeof tournament !== "object") return tournament;
    const ordered = options.backfill ? deterministicMatchOrder(tournament) : allTournamentMatches(tournament);
    const used = new Set();
    let maxUsed = 0;
    ordered.forEach(({ match }) => {
      const number = matchNumberOf(match);
      if (number && !used.has(number)) { used.add(number); maxUsed = Math.max(maxUsed, number); }
    });
    let next = Number.isSafeInteger(tournament.nextMatchNumber) && tournament.nextMatchNumber >= 1
      ? tournament.nextMatchNumber : 1;
    // Counter repair only: never let the persisted counter reuse a live number.
    if (next <= maxUsed) next = maxUsed + 1;
    const seen = new Set();
    let changed = false;
    ordered.forEach(({ match }) => {
      const number = matchNumberOf(match);
      if (number && !seen.has(number)) {
        seen.add(number);
        if (match.match_number !== number) { match.match_number = number; changed = true; }
        delete match.matchNumber;
        return;
      }
      while (used.has(next)) next += 1;
      match.match_number = next;
      delete match.matchNumber;
      used.add(next); seen.add(next); next += 1; changed = true;
    });
    if (tournament.nextMatchNumber !== next) { tournament.nextMatchNumber = next; changed = true; }
    return changed;
  }
  function matchHasScore(match) {
    return Boolean(match && ((match.games || []).some((game) =>
      String(game.s1 ?? "").trim() || String(game.s2 ?? "").trim())
      || ["completed", "cancelled", "suspended"].includes(match.status)
      || match.scoreSubmittedBy));
  }
  function entrantPairKey(match) {
    const pair = [match?.t1, match?.t2].filter((value) => typeof value === "string").sort();
    return pair.length === 2 ? pair.join("|") : "";
  }
  // Reconcile regenerated fixtures with existing records by logical identity,
  // never array position. keyFor(match, occurrence) returns the logical key;
  // repeated identical keys are matched in round/number order.
  function reconcileMatches(existingMatches, generatedMatches, keyFor) {
    const existingByKey = new Map();
    Object.values(existingMatches || {})
      .slice()
      .sort((a, b) => (matchNumberOf(a) || 1e9) - (matchNumberOf(b) || 1e9)
        || (a.round || 0) - (b.round || 0) || String(a.id).localeCompare(String(b.id)))
      .forEach((match) => {
        const key = keyFor(match);
        if (!key) return;
        if (!existingByKey.has(key)) existingByKey.set(key, []);
        existingByKey.get(key).push(match);
      });
    const result = {};
    const preserved = [];
    const added = [];
    const usedExistingIds = new Set();
    generatedMatches.forEach((generated) => {
      const key = keyFor(generated);
      const queue = key ? existingByKey.get(key) : null;
      const existing = queue && queue.length ? queue.shift() : null;
      if (!existing) {
        result[generated.id] = generated;
        added.push(generated);
        return;
      }
      usedExistingIds.add(existing.id);
      const merged = { ...existing };
      // Schedule shape may move; identity, number, score and assignments stay.
      merged.round = generated.round;
      if (generated.leg !== undefined) merged.leg = generated.leg;
      if (generated.groupId !== undefined) merged.groupId = generated.groupId;
      if (generated.title !== undefined) merged.title = generated.title;
      if (generated.stage !== undefined) merged.stage = generated.stage;
      // Playoff participants are slot-defined; group/fixed orientation is
      // preserved so entered game scores keep their meaning.
      if (generated.title !== undefined || !entrantPairKey(existing)
          || entrantPairKey(existing) !== entrantPairKey(generated)) {
        merged.t1 = generated.t1;
        merged.t2 = generated.t2;
      }
      result[merged.id] = merged;
      preserved.push(merged);
    });
    const removed = Object.values(existingMatches || {}).filter((match) => !usedExistingIds.has(match.id));
    return {
      matches: result,
      preserved,
      added,
      removed,
      removedScored: removed.filter(matchHasScore)
    };
  }
  function groupMatchLogicalKey(match) {
    const pair = entrantPairKey(match);
    return pair ? `group|${match.groupId || ""}|${match.leg || 1}|${pair}` : "";
  }
  function fixedMatchLogicalKey(match) {
    const pair = entrantPairKey(match);
    return pair ? `league|${pair}` : "";
  }
  function playoffMatchLogicalKey(match) {
    return match?.id ? `playoff|${match.id}` : "";
  }

  function createCategory(input = {}) {
    return {
      id: input.id || createId("category"),
      name: String(input.name || "").trim(),
      type: input.type === "singles" ? "singles" : "doubles",
      format: categoryFormats.includes(input.format) ? input.format : "group-round-robin",
      fixedLeague: input.format === "single-league-fixed-matches"
        ? {
          matchesPerEntrant: Number.isInteger(input.matchesPerEntrant) ? input.matchesPerEntrant : 3,
          entrantIds: [],
          targetDegrees: {},
          adjustment: null,
          generation: null,
          cancelledResolutionConfirmed: false
        }
        : null,
      locked: false,
      participants: {},
      teams: {},
      groups: {},
      groupConfig: {
        groupCount: 0,
        allocationMethod: "manual",
        roundRobinType: "single",
        approved: false
      },
      fixtures: {},
      matches: {},
      playoffs: {},
      scoring: {
        gamePointsToWin: 21,
        gamesPerMatch: 3,
        winningMargin: 2,
        maxPoints: 30,
        winPoints: 2,
        lossPoints: 0,
        drawPoints: 1,
        policyVersion: 2,
        // Effective order. New categories inherit the tournament default
        // (input.tieBreakers / input.tournamentTieBreakers) and follow it
        // until an organizer switches the category to its own order.
        tieBreakers: isValidTieBreakerOrder(input.tieBreakers)
          ? input.tieBreakers.slice()
          : isValidTieBreakerOrder(input.tournamentTieBreakers)
            ? input.tournamentTieBreakers.slice()
            : defaultTieBreakers(),
        tieBreakerSource: input.tieBreakerSource === "category" ? "category" : "tournament"
      },
      qualification: {
        qualifyingPositions: 2
      },
      playoffFormat: "none",
      champion: null
    };
  }

  function createParticipant(input = {}) {
    return {
      id: input.id || createId("player"),
      name: String(input.name || "").trim(),
      ...(Number.isInteger(input.sortOrder)?{sortOrder:input.sortOrder}:{}) 
    };
  }

  function createTeam(input = {}) {
    return {
      id: input.id || createId("team"),
      name: String(input.name || "").trim(),
      playerIds: Array.isArray(input.playerIds) ? input.playerIds.slice(0, 2) : [],
      ...(Number.isInteger(input.sortOrder)?{sortOrder:input.sortOrder}:{})
    };
  }

  function createCourt(input = {}) {
    return {
      id: input.id || createId("court"),
      name: String(input.name || "").trim()
    };
  }

  function validateGroupConfiguration(entrantCount, groupCount, groupSize) {
    if (!Number.isInteger(entrantCount) || entrantCount < 1) {
      return "Register participants or teams before creating groups.";
    }
    if (!Number.isInteger(groupCount) || groupCount < 1 || groupCount > entrantCount) {
      return `Choose between 1 and ${entrantCount} groups.`;
    }
    if (!Number.isInteger(groupSize) || groupSize < 1) {
      return "Maximum teams per group must be a positive whole number.";
    }
    if (groupCount * groupSize < entrantCount) {
      return `These settings allow ${groupCount * groupSize} entrants, but ${entrantCount} are registered. Increase the group count or group size.`;
    }
    return "";
  }

  function calculateQualifierCount(groups, qualifyingPositions) {
    if (!Array.isArray(groups) || !Number.isInteger(qualifyingPositions) || qualifyingPositions < 1) {
      throw new TypeError("Groups and a positive qualifying position are required.");
    }
    return groups.reduce((total, group) =>
      total + Math.min(qualifyingPositions, group.entrantIds.length), 0);
  }

  function validatePlayoffQualifierCount(format, qualifierCount) {
    if (!Number.isInteger(qualifierCount) || qualifierCount < 2) {
      return "At least two qualifiers are required for playoffs.";
    }
    const requiredQualifiers = {
      "top-4": 4,
      semifinal: 4,
      "semifinal-third-place": 4,
      quarterfinal: 8
    }[format];
    if (requiredQualifiers !== undefined && qualifierCount !== requiredQualifiers) {
      const formatName = format === "top-4" ? "Top-four" : format === "semifinal" ? "Semifinal" : "Quarterfinal";
      return `${formatName} playoffs require exactly ${requiredQualifiers} qualifiers; this configuration yields ${qualifierCount}.`;
    }
    return "";
  }

  function generateRoundRobin(group, roundRobinType = "single") {
    if (!group || !Array.isArray(group.entrantIds)) {
      throw new TypeError("A group with entrantIds is required.");
    }
    if (roundRobinType !== "single" && roundRobinType !== "double") {
      throw new RangeError("Round-robin type must be single or double.");
    }
    if (new Set(group.entrantIds).size !== group.entrantIds.length) {
      throw new Error("A participant cannot appear more than once in a group.");
    }

    const entrants = group.entrantIds.slice();
    if (entrants.length % 2 === 1) entrants.push(null);
    const matches = [];
    const byes = [];
    const rounds = entrants.length > 1 ? entrants.length - 1 : 0;
    const legs = roundRobinType === "double" ? 2 : 1;

    for (let leg = 1; leg <= legs; leg += 1) {
      const rotation = entrants.slice();
      for (let round = 1; round <= rounds; round += 1) {
        for (let index = 0; index < rotation.length / 2; index += 1) {
          let team1 = rotation[index];
          let team2 = rotation[rotation.length - 1 - index];
          if (team1 === null || team2 === null) {
            byes.push({
              leg,
              round,
              entrantId: team1 === null ? team2 : team1
            });
            continue;
          }
          if (leg === 2) [team1, team2] = [team2, team1];
          const match = {
            id: createId("match"),
            groupId: group.id,
            leg,
            round,
            t1: team1,
            t2: team2,
            games: [],
            time: "",
            court: ""
          };
          matches.push(match);
        }
        rotation.splice(1, 0, rotation.pop());
      }
    }

    return { matches, byes };
  }

  function validatePartialRoundRobinConfiguration(teamCount, matchesPerTeam) {
    if (!Number.isInteger(teamCount) || teamCount < 1) {
      return "A partial round-robin requires at least one team.";
    }
    if (!Number.isInteger(matchesPerTeam) || matchesPerTeam < 0 || matchesPerTeam >= teamCount) {
      return `Matches per team must be a whole number from 0 to ${teamCount - 1}.`;
    }
    if ((teamCount * matchesPerTeam) % 2 !== 0) {
      return `${teamCount} teams with ${matchesPerTeam} matches each is impossible because the total match count would not be a whole number.`;
    }
    return "";
  }

  function shuffle(values) {
    const shuffled = values.slice();
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const otherIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[otherIndex]] = [shuffled[otherIndex], shuffled[index]];
    }
    return shuffled;
  }

  function generatePartialRoundRobin(group, matchesPerTeam) {
    if (!group || !Array.isArray(group.entrantIds)) {
      throw new TypeError("A group with entrantIds is required.");
    }
    if (new Set(group.entrantIds).size !== group.entrantIds.length) {
      throw new Error("A participant cannot appear more than once in a group.");
    }
    const configurationError = validatePartialRoundRobinConfiguration(
      group.entrantIds.length,
      matchesPerTeam
    );
    if (configurationError) throw new RangeError(configurationError);

    const entrants = shuffle(group.entrantIds);
    if (matchesPerTeam === 0) return { matches: [], byes: [], rounds: 0 };

    if (entrants.length % 2 === 0) {
      const fullSchedule = generateRoundRobin({ ...group, entrantIds: entrants }, "single");
      const rounds = Array.from({ length: Math.max(...fullSchedule.matches.map((match) => match.round)) }, (_, index) =>
        fullSchedule.matches.filter((match) => match.round === index + 1)
      );
      const selectedRounds = shuffle(rounds).slice(0, matchesPerTeam);
      const matches = selectedRounds.flatMap((roundMatches, index) =>
        shuffle(roundMatches).map((match) => ({
          ...match,
          id: createId("match"),
          round: index + 1
        }))
      );
      return { matches, byes: [], rounds: selectedRounds.length };
    }

    const finiteCount = entrants.length - 1;
    const half = finiteCount / 2;
    const infinity = entrants[finiteCount];
    const cycles = Array.from({ length: half }, (_, center) => {
      const cycle = [infinity, entrants[center]];
      for (let offset = 1; offset < half; offset += 1) {
        cycle.push(entrants[(center - offset + finiteCount) % finiteCount]);
        cycle.push(entrants[(center + offset) % finiteCount]);
      }
      cycle.push(entrants[(center - half + finiteCount) % finiteCount]);
      return cycle;
    });
    const selectedCycles = shuffle(cycles).slice(0, matchesPerTeam / 2);
    const edges = shuffle(selectedCycles.flatMap((cycle) =>
      cycle.map((entrant, index) => [entrant, cycle[(index + 1) % cycle.length]])
    ));
    const rounds = [];
    const roundParticipants = [];
    edges.forEach(([t1, t2]) => {
      let roundIndex = roundParticipants.findIndex((participants) =>
        !participants.has(t1) && !participants.has(t2)
      );
      if (roundIndex === -1) {
        roundIndex = rounds.length;
        rounds.push([]);
        roundParticipants.push(new Set());
      }
      roundParticipants[roundIndex].add(t1);
      roundParticipants[roundIndex].add(t2);
      rounds[roundIndex].push({
        id: createId("match"),
        groupId: group.id,
        leg: 1,
        round: roundIndex + 1,
        t1,
        t2,
        games: [],
        time: "",
        court: ""
      });
    });
    return { matches: rounds.flat(), byes: [], rounds: rounds.length };
  }

  function isFixedLeagueCategory(category) {
    return Boolean(category && category.format === "single-league-fixed-matches");
  }

  function entrantIdsForCategory(category, useSnapshot = true) {
    if (!category) return [];
    if (useSnapshot && isFixedLeagueCategory(category)
        && Array.isArray(category.fixedLeague?.entrantIds)
        && category.fixedLeague.entrantIds.length) {
      return category.fixedLeague.entrantIds.slice();
    }
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    return Object.keys(entrants || {});
  }

  function seededRandom(seed) {
    let state = (Number(seed) || 1) >>> 0;
    return () => {
      state += 0x6D2B79F5;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function planFixedLeagueSchedule(entrantIds, matchesPerEntrant, adjustment = null) {
    if (!Array.isArray(entrantIds) || new Set(entrantIds).size !== entrantIds.length
        || entrantIds.some((id) => typeof id !== "string" || !id)) {
      return { status: "invalid", error: "Fixed-Match League entrants must be unique IDs." };
    }
    if (entrantIds.length < fixedLeagueLimits.minEntrants
        || entrantIds.length > fixedLeagueLimits.maxEntrants) {
      return {
        status: "invalid",
        error: `Fixed-Match League supports ${fixedLeagueLimits.minEntrants} to ${fixedLeagueLimits.maxEntrants} entrants.`
      };
    }
    if (!Number.isInteger(matchesPerEntrant)
        || matchesPerEntrant < fixedLeagueLimits.minMatchesPerEntrant
        || matchesPerEntrant > fixedLeagueLimits.maxMatchesPerEntrant) {
      return {
        status: "invalid",
        error: `Matches per entrant must be a whole number from ${fixedLeagueLimits.minMatchesPerEntrant} to ${fixedLeagueLimits.maxMatchesPerEntrant}.`
      };
    }
    const adjustmentRequired = (entrantIds.length * matchesPerEntrant) % 2 === 1;
    if (!adjustmentRequired && adjustment) {
      return { status: "invalid", error: "No adjustment is required for this configuration." };
    }
    if (adjustmentRequired && !adjustment) {
      return {
        status: "adjustment-required",
        entrantIds: entrantIds.slice(),
        matchesPerEntrant,
        options: [
          {
            mode: "one-fewer",
            description: "One selected entrant plays one fewer match; every other entrant plays the requested number."
          },
          {
            mode: "one-extra",
            description: "One selected entrant plays one extra match; every other entrant plays the requested number."
          }
        ]
      };
    }
    const targetDegrees = Object.fromEntries(entrantIds.map((id) => [id, matchesPerEntrant]));
    let normalizedAdjustment = null;
    if (adjustmentRequired) {
      if (!adjustment || !["one-fewer", "one-extra"].includes(adjustment.mode)
          || !entrantIds.includes(adjustment.entrantId)
          || adjustment.confirmed !== true) {
        return {
          status: "adjustment-required",
          entrantIds: entrantIds.slice(),
          matchesPerEntrant,
          error: "Choose and confirm which entrant receives the adjusted match count."
        };
      }
      targetDegrees[adjustment.entrantId] += adjustment.mode === "one-extra" ? 1 : -1;
      normalizedAdjustment = {
        mode: adjustment.mode,
        entrantId: adjustment.entrantId,
        confirmed: true
      };
    }
    const fixtureCount = Object.values(targetDegrees).reduce((sum, degree) => sum + degree, 0) / 2;
    if (!Number.isInteger(fixtureCount) || fixtureCount > fixedLeagueLimits.maxFixtures) {
      return {
        status: "invalid",
        error: `This configuration exceeds the ${fixedLeagueLimits.maxFixtures}-fixture safety limit.`
      };
    }
    const maxDegree = Math.max(...Object.values(targetDegrees));
    const roundLowerBound = Math.max(
      maxDegree,
      Math.ceil(fixtureCount / Math.floor(entrantIds.length / 2))
    );
    if (roundLowerBound > fixedLeagueLimits.maxRounds) {
      return {
        status: "invalid",
        error: `This configuration exceeds the ${fixedLeagueLimits.maxRounds}-round safety limit.`
      };
    }
    return {
      status: "ready",
      entrantIds: entrantIds.slice(),
      matchesPerEntrant,
      targetDegrees,
      adjustment: normalizedAdjustment,
      fixtureCount,
      roundLowerBound
    };
  }

  function validateFixedLeagueSchedule(entrantIds, targetDegrees, matches) {
    const errors = [];
    if (!Array.isArray(entrantIds) || !targetDegrees || !Array.isArray(matches)) {
      return { valid: false, errors: ["Entrants, target degrees and matches are required."] };
    }
    const entrantSet = new Set(entrantIds);
    const degrees = Object.fromEntries(entrantIds.map((id) => [id, 0]));
    const ids = new Set();
    const roundEntrants = new Map();
    matches.forEach((match, index) => {
      if (!match || typeof match !== "object") {
        errors.push(`Match ${index + 1} is invalid.`);
        return;
      }
      if (match.id) {
        if (ids.has(match.id)) errors.push(`Duplicate fixture ID ${match.id}.`);
        ids.add(match.id);
      }
      if (!entrantSet.has(match.t1) || !entrantSet.has(match.t2) || match.t1 === match.t2) {
        errors.push(`Match ${index + 1} has invalid entrants.`);
        return;
      }
      if (!Number.isInteger(match.round) || match.round < 1
          || match.round > fixedLeagueLimits.maxRounds) {
        errors.push(`Match ${index + 1} has an invalid round.`);
        return;
      }
      degrees[match.t1] += 1;
      degrees[match.t2] += 1;
      if (!roundEntrants.has(match.round)) roundEntrants.set(match.round, new Set());
      const inRound = roundEntrants.get(match.round);
      if (inRound.has(match.t1) || inRound.has(match.t2)) {
        errors.push(`An entrant plays twice in round ${match.round}.`);
      }
      inRound.add(match.t1);
      inRound.add(match.t2);
    });
    entrantIds.forEach((id) => {
      if (degrees[id] !== targetDegrees[id]) {
        errors.push(`${id} has ${degrees[id]} matches instead of ${targetDegrees[id]}.`);
      }
    });
    return { valid: errors.length === 0, errors, degrees };
  }

  // Maximum-cardinality matching in a general graph (Edmonds' blossom
  // algorithm). Used to find a perfect matching for the playing entrants in
  // one round while avoiding repeated opponents where possible.
  function maximumMatching(vertexCount, adjacency) {
    const mate = Array(vertexCount).fill(-1);
    const parent = Array(vertexCount).fill(-1);
    const orig = Array(vertexCount).fill(0);
    const used = Array(vertexCount).fill(false);
    const blossom = Array(vertexCount).fill(false);
    const queue = [];

    function lowestCommonAncestor(left, right) {
      const seen = Array(vertexCount).fill(false);
      let a = left;
      while (true) {
        a = orig[a];
        seen[a] = true;
        if (mate[a] === -1) break;
        a = parent[mate[a]];
      }
      let b = right;
      while (true) {
        b = orig[b];
        if (seen[b]) return b;
        if (mate[b] === -1) break;
        b = parent[mate[b]];
      }
      return -1;
    }

    function markPath(vertex, base, child) {
      let current = vertex;
      let nextChild = child;
      while (orig[current] !== base) {
        blossom[orig[current]] = true;
        blossom[orig[mate[current]]] = true;
        parent[current] = nextChild;
        nextChild = mate[current];
        current = parent[mate[current]];
      }
    }

    function augmentPath(finish) {
      let current = finish;
      while (current !== -1) {
        const previous = parent[current];
        const next = previous === -1 ? -1 : mate[previous];
        mate[current] = previous;
        if (previous !== -1) mate[previous] = current;
        current = next;
      }
    }

    function findPath(root) {
      used.fill(false);
      parent.fill(-1);
      for (let index = 0; index < vertexCount; index += 1) orig[index] = index;
      queue.length = 0;
      used[root] = true;
      queue.push(root);
      for (let queueIndex = 0; queueIndex < queue.length; queueIndex += 1) {
        const vertex = queue[queueIndex];
        for (const to of adjacency[vertex]) {
          if (orig[vertex] === orig[to] || mate[vertex] === to) continue;
          if (to === root || (mate[to] !== -1 && parent[mate[to]] !== -1)) {
            const base = lowestCommonAncestor(vertex, to);
            blossom.fill(false);
            markPath(vertex, base, to);
            markPath(to, base, vertex);
            for (let index = 0; index < vertexCount; index += 1) {
              if (blossom[orig[index]]) {
                orig[index] = base;
                if (!used[index]) {
                  used[index] = true;
                  queue.push(index);
                }
              }
            }
          } else if (parent[to] === -1) {
            parent[to] = vertex;
            if (mate[to] === -1) {
              augmentPath(to);
              return true;
            }
            const next = mate[to];
            used[next] = true;
            queue.push(next);
          }
        }
      }
      return false;
    }

    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      if (mate[vertex] !== -1) continue;
      for (const to of adjacency[vertex]) {
        if (mate[to] === -1) {
          mate[vertex] = to;
          mate[to] = vertex;
          break;
        }
      }
    }
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      if (mate[vertex] === -1) findPath(vertex);
    }
    return mate;
  }

  function generateFixedLeagueSchedule(entrantIds, matchesPerEntrant, options = {}) {
    const plan = planFixedLeagueSchedule(entrantIds, matchesPerEntrant, options.adjustment || null);
    if (plan.status !== "ready") return { ...plan, matches: [], byes: [] };

    const requestedBudget = options.searchBudget === undefined
      ? fixedLeagueLimits.defaultSearchBudget
      : options.searchBudget;
    if (!Number.isInteger(requestedBudget) || requestedBudget < 1
        || requestedBudget > fixedLeagueLimits.maxSearchBudget) {
      return {
        status: "invalid",
        error: `Search budget must be a whole number from 1 to ${fixedLeagueLimits.maxSearchBudget}.`,
        matches: [],
        byes: []
      };
    }
    const seed = Number.isInteger(options.seed) ? options.seed : 1;
    // A search node is one bounded construction/evaluation step: one round
    // matching search, one complete-graph cycle, or one round-ordering pass.
    // The counter is checked before it is incremented, so the reported
    // searchNodesUsed can never exceed searchBudget.
    const budget = { used: 0, limit: requestedBudget, exhausted: false };
    const consume = (amount = 1) => {
      if (budget.used + amount > budget.limit) {
        budget.exhausted = true;
        return false;
      }
      budget.used += amount;
      return true;
    };

    const entrantCount = entrantIds.length;
    const target = entrantIds.map((id) => plan.targetDegrees[id]);
    const possiblePairs = entrantCount * (entrantCount - 1) / 2;
    const repeatLowerBound = Math.max(
      0,
      plan.fixtureCount - possiblePairs,
      Math.ceil(target.reduce((sum, degree) =>
        sum + Math.max(0, degree - (entrantCount - 1)), 0) / 2)
    );
    const roundLowerBound = plan.roundLowerBound;

    const shuffle = (values, random) => {
      const result = values.slice();
      for (let index = result.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        [result[index], result[swap]] = [result[swap], result[index]];
      }
      return result;
    };

    // Circle-method 1-factorisation. For an even entrant count this gives
    // entrantCount-1 perfect-matching rounds covering every pair once. For
    // an odd count a dummy bye entrant gives entrantCount near-perfect
    // rounds covering every pair once, with each entrant bye exactly once.
    function circleRounds(order) {
      const vertices = entrantCount % 2 === 0 ? order.slice() : [...order, -1];
      const size = vertices.length;
      let arrangement = vertices.slice();
      const rounds = [];
      for (let round = 0; round < size - 1; round += 1) {
        const matches = [];
        for (let index = 0; index < size / 2; index += 1) {
          const left = arrangement[index];
          const right = arrangement[size - 1 - index];
          if (left !== -1 && right !== -1) matches.push([left, right]);
        }
        rounds.push(matches);
        arrangement = [
          arrangement[0],
          arrangement[size - 1],
          ...arrangement.slice(1, size - 1)
        ];
      }
      return rounds;
    }

    function evenEntrantRounds(random) {
      // Repeated circle cycles: each full cycle contributes entrantCount-1
      // rounds and one match against every opponent, so the total round
      // count equals the target degree (the mathematical lower bound) and
      // repeated opponents are balanced across cycles.
      const rounds = [];
      let remaining = target[0];
      while (remaining > 0) {
        if (!consume()) return null;
        const cycle = circleRounds(shuffle(
          Array.from({ length: entrantCount }, (_, index) => index),
          random
        ));
        const take = Math.min(remaining, entrantCount - 1);
        rounds.push(...cycle.slice(0, take));
        remaining -= take;
      }
      return rounds;
    }

    // Odd entrant counts: decompose the target degrees into complete-graph
    // cycles (each entrantCount rounds, every pair once) plus a remainder
    // whose maximum degree is at most entrantCount-1. The remainder is built
    // directly by bye quota: in R rounds entrant i must be bye exactly
    // R-target[i] times, so exact degrees and the lower-bound round count
    // are guaranteed by construction if every round's playing entrants can
    // be perfectly matched. Maximum matching first tries pairs that have
    // not met yet, then progressively allows repeats.
    function remainderRounds(remainderTarget, remainderRoundCount, random) {
      const byeCounts = remainderTarget.map((degree) => remainderRoundCount - degree);
      const totalByes = byeCounts.reduce((sum, count) => sum + count, 0);
      // Bye-group sizes must have the same parity as the entrant count so
      // the playing entrants can be perfectly matched. Sizes are balanced
      // in steps of two to spread byes evenly across rounds.
      const byeSizes = Array(remainderRoundCount).fill(1);
      let unassigned = totalByes - remainderRoundCount;
      let sizeIndex = 0;
      while (unassigned > 0) {
        byeSizes[sizeIndex % remainderRoundCount] += 2;
        unassigned -= 2;
        sizeIndex += 1;
      }

      const byeGroups = Array.from({ length: remainderRoundCount }, () => []);
      const byeStubs = [];
      byeCounts.forEach((count, entrant) => {
        for (let index = 0; index < count; index += 1) byeStubs.push(entrant);
      });
      for (const entrant of shuffle(byeStubs, random)) {
        const candidates = byeGroups
          .map((group, index) => ({ group, index }))
          .filter(({ group, index }) =>
            group.length < byeSizes[index] && !group.includes(entrant));
        if (!candidates.length) return null;
        candidates.sort((left, right) =>
          (byeSizes[right.index] - right.group.length)
          - (byeSizes[left.index] - left.group.length)
          || random() - 0.5);
        byeGroups[candidates[0].index].push(entrant);
      }

      const pairCounts = Array.from(
        { length: entrantCount },
        () => Array(entrantCount).fill(0)
      );
      const rounds = [];
      const groupOrder = byeGroups
        .map((group, index) => index)
        .sort((left, right) => byeGroups[right].length - byeGroups[left].length);
      for (const groupIndex of groupOrder) {
        if (!consume()) return null;
        const bye = new Set(byeGroups[groupIndex]);
        const playing = Array.from({ length: entrantCount }, (_, index) => index)
          .filter((entrant) => !bye.has(entrant));
        let mate = null;
        const maxPairCount = Math.max(
          0,
          ...playing.flatMap((left) => playing.map((right) => pairCounts[left][right]))
        );
        for (let threshold = 0; threshold <= maxPairCount && !mate; threshold += 1) {
          const adjacency = Array.from({ length: entrantCount }, () => []);
          for (const left of playing) {
            for (const right of playing) {
              if (left !== right && pairCounts[left][right] <= threshold) {
                adjacency[left].push(right);
              }
            }
            adjacency[left] = shuffle(adjacency[left], random);
          }
          const candidate = maximumMatching(entrantCount, adjacency);
          if (playing.every((entrant) => candidate[entrant] !== -1)) mate = candidate;
        }
        if (!mate) return null;
        const matches = [];
        for (const left of playing) {
          if (left < mate[left]) {
            matches.push([left, mate[left]]);
            pairCounts[left][mate[left]] += 1;
            pairCounts[mate[left]][left] += 1;
          }
        }
        rounds.push(matches);
      }
      return rounds;
    }

    function oddEntrantRounds(random) {
      const minimumDegree = Math.min(...target);
      const completeCycles = Math.floor(minimumDegree / (entrantCount - 1));
      const remainderTarget = target.map(
        (degree) => degree - completeCycles * (entrantCount - 1)
      );
      const remainderFixtures = remainderTarget.reduce((sum, degree) => sum + degree, 0) / 2;
      const remainderRoundsCount = remainderFixtures === 0
        ? 0
        : Math.max(
          Math.max(...remainderTarget),
          Math.ceil(remainderFixtures / Math.floor(entrantCount / 2))
        );
      const rounds = [];
      for (let cycle = 0; cycle < completeCycles; cycle += 1) {
        if (!consume()) return null;
        rounds.push(...circleRounds(shuffle(
          Array.from({ length: entrantCount }, (_, index) => index),
          random
        )));
      }
      if (remainderFixtures > 0) {
        const remainder = remainderRounds(remainderTarget, remainderRoundsCount, random);
        if (!remainder) return null;
        rounds.push(...remainder);
      }
      return rounds;
    }

    function evaluateRounds(rounds) {
      const pairCounts = new Map();
      let repeatCount = 0;
      rounds.forEach((round) => round.forEach(([left, right]) => {
        const key = left < right ? `${left}:${right}` : `${right}:${left}`;
        const count = pairCounts.get(key) || 0;
        if (count > 0) repeatCount += 1;
        pairCounts.set(key, count + 1);
      }));
      const completedEntrantByes = (orderedRounds) => {
        const played = Array(entrantCount).fill(0);
        let completed = 0;
        orderedRounds.forEach((round) => {
          const playing = new Set(round.flat());
          for (let entrant = 0; entrant < entrantCount; entrant += 1) {
            if (!playing.has(entrant) && played[entrant] >= target[entrant]) {
              completed += 1;
            }
          }
          round.flat().forEach((entrant) => { played[entrant] += 1; });
        });
        return completed;
      };

      // Order rounds so entrants who have already reached their target are
      // bye as rarely as possible: greedy choice, then pairwise-swap local
      // improvement. This only permutes rounds; pairings and degrees are
      // unchanged.
      const played = Array(entrantCount).fill(0);
      const remaining = rounds.slice();
      const ordered = [];
      while (remaining.length) {
        let bestIndex = 0;
        let bestScore = null;
        remaining.forEach((round, index) => {
          const playing = new Set(round.flat());
          let completed = 0;
          for (let entrant = 0; entrant < entrantCount; entrant += 1) {
            if (!playing.has(entrant) && played[entrant] >= target[entrant]) {
              completed += 1;
            }
          }
          const score = [completed, -round.length, index];
          if (!bestScore
              || score[0] < bestScore[0]
              || (score[0] === bestScore[0] && score[1] < bestScore[1])) {
            bestScore = score;
            bestIndex = index;
          }
        });
        const [round] = remaining.splice(bestIndex, 1);
        ordered.push(round);
        round.flat().forEach((entrant) => { played[entrant] += 1; });
      }
      let improved = true;
      while (improved) {
        improved = false;
        const current = completedEntrantByes(ordered);
        for (let left = 0; left < ordered.length && !improved; left += 1) {
          for (let right = left + 1; right < ordered.length; right += 1) {
            [ordered[left], ordered[right]] = [ordered[right], ordered[left]];
            if (completedEntrantByes(ordered) < current) {
              improved = true;
              break;
            }
            [ordered[left], ordered[right]] = [ordered[right], ordered[left]];
          }
        }
      }

      const byeCounts = Object.fromEntries(entrantIds.map((id) => [id, 0]));
      const byes = [];
      ordered.forEach((round, roundIndex) => {
        const playing = new Set(round.flat());
        entrantIds.forEach((id, entrant) => {
          if (!playing.has(entrant)) {
            byes.push({ round: roundIndex + 1, entrantId: id });
            byeCounts[id] += 1;
          }
        });
      });
      const byeValues = Object.values(byeCounts);
      const byeMean = byeValues.reduce((sum, value) => sum + value, 0) / byeValues.length;
      const byeVariance = byeValues.reduce(
        (sum, value) => sum + ((value - byeMean) ** 2),
        0
      );
      return {
        rounds: ordered,
        byes,
        byeCounts,
        repeatCount,
        completedEntrantByes: completedEntrantByes(ordered),
        byeVariance
      };
    }

    // Bounded deterministic attempts: each attempt uses a different seeded
    // permutation. Attempts stop early once repeat count reaches its lower
    // bound and completed-entrant byes are at most one; otherwise the best
    // complete schedule found within the budget is retained. A partial
    // schedule is never returned.
    let best = null;
    const maxAttempts = 16;
    for (let attempt = 0; attempt < maxAttempts && !budget.exhausted; attempt += 1) {
      if (!consume()) break;
      const random = seededRandom(seed + attempt * 7919);
      const rounds = entrantCount % 2 === 0
        ? evenEntrantRounds(random)
        : oddEntrantRounds(random);
      if (!rounds) continue;
      if (!consume()) break;
      const candidate = evaluateRounds(rounds);
      const objective = [
        candidate.repeatCount,
        candidate.rounds.length,
        candidate.completedEntrantByes,
        candidate.byeVariance
      ];
      if (!best
          || objective.some((value, index) => value !== best.objective[index])
            && objective.find((value, index) => value !== best.objective[index])
              < best.objective[objective.findIndex(
                (value, index) => value !== best.objective[index]
              )]) {
        best = { ...candidate, objective };
      }
      if (best.repeatCount === repeatLowerBound
          && best.rounds.length === roundLowerBound
          && best.completedEntrantByes <= 1) {
        break;
      }
      // Limit optimisation attempts once a lower-bound-repeat,
      // lower-bound-round schedule exists; further attempts only improve
      // bye timing.
      if (attempt >= 7
          && best.repeatCount === repeatLowerBound
          && best.rounds.length === roundLowerBound) {
        break;
      }
    }

    if (!best) {
      return {
        status: budget.exhausted ? "budget-exhausted" : "invalid",
        error: budget.exhausted
          ? "The fixture search budget was exhausted before a complete schedule was found."
          : "A valid Fixed-Match League schedule could not be generated.",
        matches: [],
        byes: [],
        searchNodesUsed: budget.used,
        searchBudget: budget.limit,
        budgetExhausted: budget.exhausted
      };
    }

    const matches = [];
    best.rounds.forEach((round, roundIndex) => {
      round.forEach(([left, right]) => {
        matches.push({
          id: createId("match"),
          groupId: "league",
          leg: 1,
          round: roundIndex + 1,
          t1: entrantIds[left],
          t2: entrantIds[right],
          games: [],
          time: "",
          court: "",
          courtId: "",
          status: "scheduled",
          resultType: null,
          officialScore: false
        });
      });
    });
    const validation = validateFixedLeagueSchedule(entrantIds, plan.targetDegrees, matches);
    if (!validation.valid) {
      return {
        status: "invalid",
        error: validation.errors.join(" "),
        matches: [],
        byes: [],
        searchNodesUsed: budget.used,
        searchBudget: budget.limit,
        budgetExhausted: budget.exhausted
      };
    }
    return {
      status: "ready",
      entrantIds: entrantIds.slice(),
      matchesPerEntrant,
      targetDegrees: { ...plan.targetDegrees },
      adjustment: plan.adjustment,
      matches,
      byes: best.byes,
      metadata: {
        seed,
        fixtureCount: matches.length,
        rounds: best.rounds.length,
        repeatCount: best.repeatCount,
        byeCounts: best.byeCounts,
        completedEntrantByes: best.completedEntrantByes,
        repeatLowerBound,
        roundLowerBound,
        minimumRematchesProven: best.repeatCount === repeatLowerBound,
        minimumRoundsProven: best.rounds.length === roundLowerBound,
        searchNodesUsed: budget.used,
        searchBudget: budget.limit,
        budgetExhausted: budget.exhausted
      }
    };
  }


  const scoringStages = ["group", "semifinal", "final", "thirdPlace"];
  function defaultStageFormats() {
    const format = () => ({ gamesPerMatch: 3, gamePointsToWin: 21, winningMargin: 2, maxPoints: 30 });
    return { group: format(), semifinal: format(), final: format(), thirdPlace: format() };
  }
  function cloneScoring(scoring) {
    if (!scoring) return scoring;
    const copy = { ...scoring };
    if (scoring.tieBreakers) copy.tieBreakers = scoring.tieBreakers.slice();
    if (scoring.stageFormats) {
      copy.stageFormats = {};
      Object.entries(scoring.stageFormats).forEach(([k, v]) => { copy.stageFormats[k] = v ? { ...v } : v; });
    }
    return copy;
  }
  // Stage of a match: explicit field wins; playoff ids/titles derive it for
  // brackets created before stage fields existed; everything else is group.
  function stageForMatch(match) {
    if (!match) return "group";
    if (scoringStages.includes(match.stage)) return match.stage;
    const id = String(match.id || "");
    const title = String(match.title || "");
    if (id === "THIRD" || /third[- ]place/i.test(title)) return "thirdPlace";
    if (id === "FINAL" || title === "Final") return "final";
    if (/^SF\d+$/.test(id) || /^Semifinal/i.test(title)) return "semifinal";
    if (/^R\d+M\d+$/.test(id) || ["Q1", "Q2", "EL"].includes(id)) return "semifinal";
    return "group";
  }
  // Effective scoring for a stage. Categories without stageFormats (all
  // existing tournaments) keep their saved base rules for every stage.
  function scoringForStage(scoring, stage) {
    if (!scoring || !scoring.stageFormats) return scoring;
    const format = scoring.stageFormats[stage] || scoring.stageFormats.group;
    if (!format) return scoring;
    const { stageFormats, ...rest } = scoring;
    return { ...rest, gamesPerMatch: format.gamesPerMatch,
      gamePointsToWin: format.gamePointsToWin, winningMargin: format.winningMargin,
      maxPoints: format.maxPoints === undefined ? null : format.maxPoints };
  }
  function scoringForMatch(match, scoring) {
    return scoringForStage(scoring, stageForMatch(match));
  }
  // Generic game classification. A terminal score is only valid if the
  // previous rally state was not already terminal (reachable score), which
  // rejects e.g. 21-21 / 22-20 at margin 1 cap 21 and 23-20 / 30-30 at
  // margin 2 cap 30 without special cases.
  function classifyGameScore(score1, score2, scoring) {
    const target = scoring.gamePointsToWin, margin = scoring.winningMargin;
    const max = scoring.maxPoints;
    const hi = Math.max(score1, score2), lo = Math.min(score1, score2);
    const diff = hi - lo;
    if (max !== null && max !== undefined && hi > max) return { state: "invalid", error: `Game scores cannot exceed the ${max}-point cap.` };
    const terminal = (h, d) => d > 0 && h >= target && (d >= margin || (max !== null && max !== undefined && h === max));
    if (max !== null && max !== undefined && hi === max && diff === 0) {
      return { state: "invalid", error: "A game cannot end tied at the maximum-point cap." };
    }
    if (lo >= target && margin === 1) {
      return { state: "invalid", error: `Score ${score1}-${score2} is impossible: the game would already have ended earlier under these rules.` };
    }
    if (!terminal(hi, diff)) return { state: "in-progress", winner: null };
    if (terminal(hi - 1, diff - 1)) {
      return { state: "invalid", error: `Score ${score1}-${score2} is impossible: the game would already have ended earlier under these rules.` };
    }
    return { state: "complete", winner: score1 > score2 ? 0 : 1 };
  }

  function scoringPolicyVersion(scoring) {
    return scoring && scoring.policyVersion === 2 ? 2 : 1;
  }

  function effectiveMatchPoints(scoring) {
    if (scoringPolicyVersion(scoring) === 2) return { win: 2, draw: 1, loss: 0 };
    return {
      win: scoring?.winPoints ?? 2,
      draw: scoring?.drawPoints ?? 0,
      loss: scoring?.lossPoints ?? 0
    };
  }

  function relevantLeagueMatches(category, group) {
    return Object.values(category.matches || {}).filter((match) => {
      if (group) return match.groupId === group.id;
      if (isFixedLeagueCategory(category)) return match.groupId === "league";
      return true;
    });
  }

  function headToHeadComparison(category, group, leftId, rightId) {
    const points = effectiveMatchPoints(category.scoring);
    const totals = {
      [leftId]: { matchPoints: 0, rallyFor: 0, rallyAgainst: 0 },
      [rightId]: { matchPoints: 0, rallyFor: 0, rallyAgainst: 0 }
    };
    let directMatches = 0;
    relevantLeagueMatches(category, group).forEach((match) => {
      if (!((match.t1 === leftId && match.t2 === rightId)
          || (match.t1 === rightId && match.t2 === leftId))) return;
      const result = getMatchResult(match, category.scoring);
      if (!result.valid || (result.winnerIndex === null && !result.isDraw)) return;
      directMatches += 1;
      const first = totals[match.t1];
      const second = totals[match.t2];
      first.rallyFor += result.pointsScored[0];
      first.rallyAgainst += result.pointsScored[1];
      second.rallyFor += result.pointsScored[1];
      second.rallyAgainst += result.pointsScored[0];
      if (result.isDraw) {
        first.matchPoints += points.draw;
        second.matchPoints += points.draw;
      } else if (result.winnerIndex === 0) {
        first.matchPoints += points.win;
        second.matchPoints += points.loss;
      } else {
        second.matchPoints += points.win;
        first.matchPoints += points.loss;
      }
    });
    if (!directMatches) return 0;
    const left = totals[leftId];
    const right = totals[rightId];
    return (right.matchPoints - left.matchPoints)
      || ((right.rallyFor - right.rallyAgainst) - (left.rallyFor - left.rallyAgainst))
      || (right.rallyFor - left.rallyFor);
  }

  // Single ranking + tie-detection routine for both policies.
  // Policy v2: matchPoints is fixed first, then the category's effective
  // permutation of pointDifference / headToHead / pointsScored / matchWins.
  // Tied blocks are split criterion by criterion: each step only splits the
  // blocks still tied after every earlier step. Head-to-head therefore
  // applies only when the block reaching its step contains exactly two
  // entrants (aggregated over their meetings: match points, rally-point
  // difference, rally points); a block that shrinks to two at a later step
  // never goes back to head-to-head. Entrants still tied after every
  // criterion form a manual tie block, displayed in name order.
  // Policy v1 keeps its saved legacy order unchanged.
  function rankStandingsAndTies(category, group, stats) {
    const scoring = category.scoring || {};
    if (scoringPolicyVersion(scoring) !== 2) {
      const standings = stats.slice().sort((left, right) =>
        compareRankCriteria(left, right, scoring) || left.name.localeCompare(right.name)
      );
      const tieBlocks = [];
      let start = 0;
      while (start < standings.length) {
        let end = start + 1;
        while (end < standings.length
            && compareRankCriteria(standings[start], standings[end], scoring) === 0) {
          end += 1;
        }
        if (end - start > 1) {
          tieBlocks.push({ start, end, entries: standings.slice(start, end) });
        }
        start = end;
      }
      return { standings, tieBlocks };
    }
    const values = {
      matchPoints: (entry) => entry.matchPoints,
      pointDifference: (entry) => entry.pointDifference,
      pointsScored: (entry) => entry.totalPointsScored,
      matchWins: (entry) => entry.wins
    };
    let blocks = [stats.slice().sort((left, right) =>
      left.name.localeCompare(right.name))];
    for (const criterion of effectiveTieBreakers(scoring)) {
      const next = [];
      for (const block of blocks) {
        if (block.length < 2) {
          next.push(block);
        } else if (criterion === "headToHead") {
          if (block.length !== 2) {
            next.push(block);
          } else {
            const comparison = headToHeadComparison(
              category, group, block[0].id, block[1].id);
            if (comparison === 0) next.push(block);
            else if (comparison < 0) next.push([block[0]], [block[1]]);
            else next.push([block[1]], [block[0]]);
          }
        } else {
          const sorted = block.slice().sort((left, right) =>
            (values[criterion](right) - values[criterion](left))
            || left.name.localeCompare(right.name));
          let start = 0;
          while (start < sorted.length) {
            let end = start + 1;
            while (end < sorted.length
                && values[criterion](sorted[end]) === values[criterion](sorted[start])) {
              end += 1;
            }
            next.push(sorted.slice(start, end));
            start = end;
          }
        }
      }
      blocks = next;
    }
    const standings = stats.slice(0, 0);
    const tieBlocks = [];
    for (const block of blocks) {
      const start = standings.length;
      standings.push(...block);
      if (block.length > 1) {
        tieBlocks.push({ start, end: standings.length, entries: block.slice() });
      }
    }
    return { standings, tieBlocks };
  }

  function getTieBlocks(category, group, standings) {
    // Re-derive blocks with the same routine that ranked the standings.
    // A manual resolution only reorders inside a block, so block spans in
    // the passed standings are unchanged; entries keep standings order.
    return rankStandingsAndTies(category, group, standings).tieBlocks
      .map(({ start, end }) => ({ start, end, entries: standings.slice(start, end) }));
  }

  function calculateStandings(category, group) {
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    const entrantIds = group ? group.entrantIds : entrantIdsForCategory(category);
    const stats = entrantIds
      .filter((id) => entrants[id])
      .map((id) => ({
        id,
        name: entrants[id].name,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        gamesWon: 0,
        gamesLost: 0,
        gameDifference: 0,
        pointsFor: 0,
        pointsAgainst: 0,
        pointDifference: 0,
        points: 0
      }));
    const byId = Object.fromEntries(stats.map((entry) => [entry.id, entry]));
    const scoring = category.scoring || { winPoints: 2, drawPoints: 0, lossPoints: 0 };
    const matchPoints = effectiveMatchPoints(scoring);

    Object.values(category.matches || {}).forEach((match) => {
      const first = byId[match.t1];
      const second = byId[match.t2];
      if ((group && match.groupId !== group.id)
          || (!group && isFixedLeagueCategory(category) && match.groupId !== "league")
          || !first || !second) return;
      const result = getMatchResult(match, scoring);
      if (!result.valid || result.winnerIndex === null && !result.isDraw) return;

      const firstPoints = result.pointsScored[0];
      const secondPoints = result.pointsScored[1];
      first.played += 1;
      second.played += 1;
      first.gamesWon += result.gamesWon[0];
      first.gamesLost += result.gamesWon[1];
      second.gamesWon += result.gamesWon[1];
      second.gamesLost += result.gamesWon[0];
      first.pointsFor += firstPoints;
      first.pointsAgainst += secondPoints;
      second.pointsFor += secondPoints;
      second.pointsAgainst += firstPoints;
      if (result.winnerIndex === 0) {
        first.wins += 1;
        second.losses += 1;
        first.points += matchPoints.win;
        second.points += matchPoints.loss;
      } else if (result.winnerIndex === 1) {
        second.wins += 1;
        first.losses += 1;
        second.points += matchPoints.win;
        first.points += matchPoints.loss;
      } else {
        first.draws += 1;
        second.draws += 1;
        first.points += matchPoints.draw;
        second.points += matchPoints.draw;
      }
    });

    stats.forEach((entry) => {
      entry.pointDifference = entry.pointsFor - entry.pointsAgainst;
      entry.gameDifference = entry.gamesWon - entry.gamesLost;
      entry.matchPoints = entry.points;
      entry.totalPointsScored = entry.pointsFor;
      entry.totalPointsConceded = entry.pointsAgainst;
    });
    const { standings, tieBlocks } = rankStandingsAndTies(category, group, stats);
    return applyTieResolutions(category, group, standings, tieBlocks);
  }

  function getTieResolutionSignature(category, group) {
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    const entrantIds = group ? group.entrantIds.slice() : entrantIdsForCategory(category);
    if (scoringPolicyVersion(category.scoring) !== 2 && !isFixedLeagueCategory(category)) {
      const matches = Object.entries(category.matches || {})
        .filter(([, match]) => !group || match.groupId === group.id)
        .sort(([leftId], [rightId]) => leftId.localeCompare(rightId))
        .map(([id, match]) => [
          id,
          match.groupId,
          match.leg,
          match.t1,
          match.t2,
          match.games,
          Boolean(match.legacySingleGame)
        ]);
      return JSON.stringify({
        scope: group ? group.id : "league",
        entrantIds: entrantIds.slice().sort(),
        scoring: category.scoring,
        matches
      });
    }
    const relevantIds = new Set(entrantIds);
    const matches = Object.entries(category.matches || {})
      .filter(([, match]) => (!group || match.groupId === group.id)
        && (!isFixedLeagueCategory(category) || group || match.groupId === "league")
        && relevantIds.has(match.t1) && relevantIds.has(match.t2))
      .map(([id, match]) => {
        const result = getMatchResult(match, category.scoring);
        const officialRallyScore = result.valid
          && (result.winnerIndex !== null || result.isDraw)
          ? result.pointsScored
          : [0, 0];
        return [
          id,
          match.t1,
          match.t2,
          match.status || null,
          match.resultType || null,
          match.officialScore === true,
          officialRallyScore,
          Boolean(match.legacySingleGame)
        ];
      })
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
    const order = effectiveTieBreakers(category.scoring);
    return JSON.stringify({
      scope: group ? "group" : "league",
      entrantIds: entrantIds.slice().sort(),
      policyVersion: 2,
      // Only a non-default order enters the fingerprint, so manual
      // resolutions saved under the default order stay valid, while
      // changing the order invalidates resolutions made under another one.
      ...(scoringPolicyVersion(category.scoring) === 2
          && JSON.stringify(order) !== JSON.stringify(defaultTieBreakers())
        ? { tieBreakers: order } : {}),
      matches
    });
  }

  function getTieResolution(category, group, entrantIds) {
    const scope = group ? group.id : "league";
    const tieKey = JSON.stringify(entrantIds.slice().sort());
    const resolution = category.tieResolutions
      && category.tieResolutions[scope]
      && category.tieResolutions[scope][tieKey];
    if (!resolution
        || resolution.signature !== getTieResolutionSignature(category, group)
        || !Array.isArray(resolution.order)
        || resolution.order.length !== entrantIds.length
        || new Set(resolution.order).size !== entrantIds.length
        || entrantIds.some((id) => !resolution.order.includes(id))) {
      return null;
    }
    return resolution;
  }

  function applyTieResolutions(category, group, standings, tieBlocks) {
    (tieBlocks || getTieBlocks(category, group, standings))
      .forEach(({ start, entries }) => {
      const resolution = getTieResolution(category, group, entries.map((entry) => entry.id));
      if (!resolution) return;
      const positions = new Map(resolution.order.map((id, index) => [id, index]));
      const ordered = entries.slice().sort((left, right) =>
        positions.get(left.id) - positions.get(right.id)
      );
      standings.splice(start, entries.length, ...ordered);
    });
    return standings;
  }

  function getStandingsTieGroups(category, group) {
    const standings = calculateStandings(category, group);
    return getTieBlocks(category, group, standings).map(({ entries }) => {
      const entrantIds = entries.map((entry) => entry.id);
      const resolution = getTieResolution(category, group, entrantIds);
      return {
        entries,
        entrantIds,
        order: resolution ? resolution.order.slice() : entrantIds,
        resolved: Boolean(resolution)
      };
    });
  }

  function setManualTieResolution(category, group, order) {
    if (!Array.isArray(order) || new Set(order).size !== order.length) {
      throw new TypeError("A manual tie order must list each participant once.");
    }
    const tie = getStandingsTieGroups(category, group).find((entry) =>
      entry.entrantIds.length === order.length
      && entry.entrantIds.every((id) => order.includes(id))
    );
    if (!tie) throw new RangeError("The selected participants are not currently tied.");

    const scope = group ? group.id : "league";
    const tieKey = JSON.stringify(tie.entrantIds.slice().sort());
    if (!category.tieResolutions) category.tieResolutions = {};
    if (!category.tieResolutions[scope]) category.tieResolutions[scope] = {};
    category.tieResolutions[scope][tieKey] = {
      signature: getTieResolutionSignature(category, group),
      order: order.slice()
    };
  }

  function isManualTieResolved(category, group, firstId, secondId) {
    return getStandingsTieGroups(category, group).some((tie) =>
      tie.resolved && tie.entrantIds.includes(firstId) && tie.entrantIds.includes(secondId)
    );
  }


  function getFixedLeagueResult(category) {
    const entrantIds = entrantIdsForCategory(category);
    const matches = Object.values(category.matches || {})
      .filter((match) => match.groupId === "league");
    if (!entrantIds.length || !category.fixedLeague?.generation) {
      return { status: "not-ready", championId: null };
    }
    const validation = validateFixedLeagueSchedule(
      entrantIds,
      category.fixedLeague.targetDegrees || {},
      matches
    );
    if (!validation.valid || category.fixtures?.type !== "single-league-fixed-matches") {
      return { status: "incomplete", championId: null };
    }
    const unresolved = matches.filter((match) =>
      ["scheduled", "in-progress", "suspended"].includes(match.status)
      || (!match.status && (() => {
        const result = getMatchResult(match, category.scoring);
        return !result.valid || (result.winnerIndex === null && !result.isDraw);
      })())
    );
    if (unresolved.length) {
      return { status: "incomplete", championId: null, unresolvedMatchIds: unresolved.map((match) => match.id) };
    }
    const cancelled = matches.filter((match) => match.status === "cancelled");
    if (cancelled.length && category.fixedLeague.cancelledResolutionConfirmed !== true) {
      return {
        status: "cancelled-confirmation-required",
        championId: null,
        cancelledMatchIds: cancelled.map((match) => match.id)
      };
    }
    const standings = calculateStandings(category);
    if (standings.length > 1
        && getTieBlocks(category, null, standings)
          .some((block) => block.start === 0)
        && !isManualTieResolved(category, null, standings[0].id, standings[1].id)) {
      return { status: "tied", championId: null, standings };
    }
    return { status: "complete", championId: standings[0]?.id || null, standings };
  }

  function getQualificationTie(category, group, qualifierCount) {
    const standings = calculateStandings(category, group);
    if (!Number.isInteger(qualifierCount) || qualifierCount < 1
        || qualifierCount >= standings.length) return null;
    const block = getTieBlocks(category, group, standings).find(({ start, end }) =>
      start < qualifierCount && end > qualifierCount
    );
    if (!block) return null;
    const entrantIds = block.entries.map((entry) => entry.id);
    return {
      ...block,
      entrantIds,
      resolved: Boolean(getTieResolution(category, group, entrantIds))
    };
  }

  function getLeagueResult(category) {
    if (isFixedLeagueCategory(category)) return getFixedLeagueResult(category);
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    const groups = Object.values(category.groups || {});
    const matches = Object.values(category.matches || {});
    const entrantIds = Object.keys(entrants || {});
    if (!groups.length || !entrantIds.length) return { status: "not-ready", championId: null };

    const assignedIds = groups.flatMap((group) => group.entrantIds || []);
    if (assignedIds.length !== entrantIds.length
        || new Set(assignedIds).size !== entrantIds.length
        || entrantIds.some((id) => !assignedIds.includes(id))) {
      return { status: "not-ready", championId: null };
    }

    const fixtures = category.fixtures;
    if (!fixtures || !fixtures.groups
        || !["single", "double", "partial"].includes(fixtures.roundRobinType)) {
      return { status: "incomplete", championId: null };
    }
    const groupIds = new Set(groups.map((group) => group.id));
    const groupByEntrant = Object.fromEntries(groups.flatMap((group) =>
      (group.entrantIds || []).map((id) => [id, group.id])
    ));
    const expectedLegs = fixtures.roundRobinType === "double" ? 2 : 1;
    const scheduledPairings = new Set();
    const scheduleValid = matches.every((match) => {
      const fixtureGroup = fixtures.groups[match.groupId];
      const groupFormat = fixtureGroup?.roundRobinType || fixtures.roundRobinType;
      const expectedLegs = groupFormat === "double" ? 2 : 1;
      if (!groupIds.has(match.groupId)
          || !fixtureGroup
          || !["single", "double", "partial"].includes(groupFormat)
          || !match.t1 || !match.t2 || match.t1 === match.t2
          || groupByEntrant[match.t1] !== match.groupId
          || groupByEntrant[match.t2] !== match.groupId
          || !Number.isInteger(match.leg) || match.leg < 1 || match.leg > expectedLegs) {
        return false;
      }
      const pair = [match.t1, match.t2].sort();
      const key = groupFormat === "partial"
        ? JSON.stringify([match.groupId, pair[0], pair[1]])
        : JSON.stringify([match.groupId, pair[0], pair[1], match.leg]);
      if (scheduledPairings.has(key)) return false;
      scheduledPairings.add(key);
      return true;
    });
    const schedulesComplete = scheduleValid && groups.every((group) => {
      const fixtureGroup = fixtures.groups[group.id];
      if (!fixtureGroup) return false;
      const groupFormat = fixtureGroup.roundRobinType || fixtures.roundRobinType;
      const ids = group.entrantIds;
      if (groupFormat === "partial") {
        const playedCounts = new Map(ids.map((id) => [id, 0]));
        matches.filter((match) => match.groupId === group.id).forEach((match) => {
          if (playedCounts.has(match.t1)) playedCounts.set(match.t1, playedCounts.get(match.t1) + 1);
          if (playedCounts.has(match.t2)) playedCounts.set(match.t2, playedCounts.get(match.t2) + 1);
        });
        return playedCounts.size === ids.length
          && Array.from(playedCounts.values()).every((count) => count === fixtureGroup.matchesPerTeam);
      }
      const expectedLegs = groupFormat === "double" ? 2 : 1;
      for (let first = 0; first < ids.length; first += 1) {
        for (let second = first + 1; second < ids.length; second += 1) {
          for (let leg = 1; leg <= expectedLegs; leg += 1) {
            const pair = [ids[first], ids[second]].sort();
            if (!scheduledPairings.has(JSON.stringify([group.id, pair[0], pair[1], leg]))) {
              return false;
            }
          }
        }
      }
      return true;
    });
    if (!schedulesComplete) return { status: "incomplete", championId: null };

    const allMatchesComplete = matches.every((match) => {
      if (match.status === "cancelled") {
        return category.cancelledResolutionConfirmed === true;
      }
      if (["scheduled", "in-progress", "suspended"].includes(match.status)) return false;
      const result = getMatchResult(match, category.scoring);
      return result.valid && (result.winnerIndex !== null || result.isDraw);
    });
    if (!allMatchesComplete) return { status: "incomplete", championId: null };

    const standings = calculateStandings(category);
    if (standings.length > 1
        && getTieBlocks(category, null, standings)
          .some((block) => block.start === 0)
        && !isManualTieResolved(category, null, standings[0].id, standings[1].id)) {
      return { status: "tied", championId: null, standings };
    }
    return { status: "complete", championId: standings[0].id, standings };
  }

  function legacyTieBreakers() {
    return ["matchPoints", "matchWins", "gameDifference", "pointDifference", "pointsScored"];
  }

  // Policy-v2 criteria after the fixed matchPoints step, in default order.
  const tieBreakerCriteria = Object.freeze(
    ["pointDifference", "headToHead", "pointsScored", "matchWins"]);

  function defaultTieBreakers() {
    return ["matchPoints", ...tieBreakerCriteria];
  }

  // A valid policy-v2 order: matchPoints fixed first, then each of the four
  // criteria exactly once (any of the 24 permutations).
  function isValidTieBreakerOrder(order) {
    return Array.isArray(order) && order.length === 5
      && order[0] === "matchPoints"
      && new Set(order.slice(1)).size === 4
      && order.slice(1).every((key) => tieBreakerCriteria.includes(key));
  }

  // Effective order for a scoring config: its saved permutation, or the
  // universal default when absent/invalid (validation rejects invalid
  // saved data before it reaches ranking).
  function effectiveTieBreakers(scoring) {
    return isValidTieBreakerOrder(scoring?.tieBreakers)
      ? scoring.tieBreakers.slice() : defaultTieBreakers();
  }

  // Tournament default order; tournament.tieBreakers is optional.
  function tournamentTieBreakers(tournament) {
    return isValidTieBreakerOrder(tournament?.tieBreakers)
      ? tournament.tieBreakers.slice() : defaultTieBreakers();
  }

  // Where a category's effective order comes from. A missing source means
  // the category follows the tournament default (all pre-existing saves);
  // the missing field is preserved on save, never materialised.
  function tieBreakerSource(scoring) {
    return scoring?.tieBreakerSource === "category" ? "category" : "tournament";
  }

  function categoryUsesTournamentTieBreakers(category) {
    return scoringPolicyVersion(category?.scoring) === 2
      && tieBreakerSource(category.scoring) === "tournament";
  }

  // Categories whose effective order a tournament-default change would move.
  function tournamentTieBreakerFollowers(tournament, order) {
    const next = isValidTieBreakerOrder(order) ? order : defaultTieBreakers();
    return Object.values(tournament?.categories || {}).filter((category) =>
      categoryUsesTournamentTieBreakers(category)
      && JSON.stringify(effectiveTieBreakers(category.scoring)) !== JSON.stringify(next));
  }

  // Save a new tournament default and push it into every following
  // category's effective order. Category-owned orders and legacy policy-v1
  // categories are untouched; a missing tieBreakerSource stays missing.
  // Returns the categories that changed.
  function applyTournamentTieBreakers(tournament, order) {
    if (!isValidTieBreakerOrder(order)) {
      throw new TypeError("Invalid tournament tie-breaker order.");
    }
    const affected = tournamentTieBreakerFollowers(tournament, order);
    tournament.tieBreakers = order.slice();
    affected.forEach((category) => {
      category.scoring = { ...category.scoring, tieBreakers: order.slice() };
    });
    return affected;
  }

  function compareRankCriteria(left, right, scoring) {
    const values = {
      matchPoints: (entry) => entry.matchPoints,
      matchWins: (entry) => entry.wins,
      gameDifference: (entry) => entry.gameDifference,
      pointDifference: (entry) => entry.pointDifference,
      pointsScored: (entry) => entry.totalPointsScored,
      // Head-to-head is pairwise/block-dependent and is applied only by
      // rankStandingsAndTies; this scalar comparison never decides a tie.
      headToHead: () => 0
    };
    const tieBreakers = scoringPolicyVersion(scoring) === 2
      ? effectiveTieBreakers(scoring)
      : (scoring.tieBreakers || legacyTieBreakers());
    for (const key of tieBreakers) {
      if (!values[key]) continue;
      const difference = values[key](right) - values[key](left);
      if (difference) return difference;
    }
    return 0;
  }

  function getMatchResult(match, scoring) {
    if (!match || typeof match !== "object") return { valid: false, error: "Match is required." };
    scoring = scoringForMatch(match, scoring);
    if (match.status !== undefined && match.status !== null) {
      if (!matchStatuses.includes(match.status)) {
        return { valid: false, error: "Invalid match status." };
      }
      if (match.resultType !== undefined && match.resultType !== null
          && !matchResultTypes.includes(match.resultType)) {
        return { valid: false, error: "Invalid match result type." };
      }
      const entered = validateMatchGames(match.games || [], scoring);
      const base = {
        valid: true,
        status: match.status,
        resultType: match.resultType || null,
        games: entered.valid ? entered.games : [],
        gamesWon: [0, 0],
        gameWinners: [],
        pointsScored: [0, 0],
        winnerIndex: null,
        isDraw: false,
        enteredGamesCount: entered.valid ? entered.enteredGamesCount : 0,
        lastGameInProgress: entered.valid ? entered.lastGameInProgress : false
      };
      if (["scheduled", "in-progress", "suspended"].includes(match.status)) {
        if (match.resultType && match.resultType !== "no-result") {
          return { valid: false, error: "An unresolved match cannot have a win or draw result." };
        }
        return { ...base, unresolved: true };
      }
      if (match.status === "cancelled") {
        if (match.resultType && match.resultType !== "no-result") {
          return { valid: false, error: "A cancelled match must have no result." };
        }
        return { ...base, resultType: "no-result", cancelled: true, unresolved: false };
      }
      if (match.resultType === "draw") {
        if (match.officialScore === true) {
          if (!entered.valid || !entered.enteredGamesCount) {
            return { valid: false, error: "A scored draw requires official rally scores." };
          }
          return {
            ...base,
            gamesWon: entered.gamesWon,
            gameWinners: entered.gameWinners,
            pointsScored: entered.pointsScored,
            isDraw: true,
            officialScore: true,
            unresolved: false
          };
        }
        return { ...base, isDraw: true, officialScore: false, unresolved: false };
      }
      if (["walkover","retirement","disqualification"].includes(match.resultType)) {
        const wi = match.winnerId === match.t1 ? 0 : match.winnerId === match.t2 ? 1 : null;
        if (wi === null) return { valid: false, error: "Administrative outcome requires a winner who is a match entrant." };
        const useScore = match.resultType === "retirement" && match.officialScore === true && entered.valid;
        return { ...base, winnerIndex: wi, officialScore: Boolean(useScore),
          pointsScored: useScore ? entered.pointsScored : [0,0],
          gamesWon: useScore ? entered.gamesWon : [0,0], unresolved: false, administrative: true };
      }
      if (match.resultType && match.resultType !== "win") {
        return { valid: false, error: "A completed match must have a win or draw result." };
      }
      if (!entered.valid) return entered;
      if (entered.winnerIndex === null) {
        return { valid: false, error: "A completed win requires a decided official score." };
      }
      return {
        ...entered,
        status: "completed",
        resultType: "win",
        officialScore: true,
        unresolved: false
      };
    }
    const legacy = match.legacySingleGame
      ? getLegacySingleGameResult(match, scoring)
      : validateMatchGames(match.games || [], scoring);
    return {
      ...legacy,
      status: legacy.valid && (legacy.winnerIndex !== null || legacy.isDraw)
        ? "completed"
        : legacy.enteredGamesCount ? "in-progress" : "scheduled",
      resultType: legacy.isDraw ? "draw" : legacy.winnerIndex !== null ? "win" : null,
      officialScore: Boolean(legacy.valid && (legacy.winnerIndex !== null || legacy.isDraw)),
      unresolved: !(legacy.valid && (legacy.winnerIndex !== null || legacy.isDraw))
    };
  }

  function validateMatchGames(games, scoring, stage) {
    const configError = validateScoringConfig(scoring);
    if (!configError && stage) scoring = scoringForStage(scoring, stage);
    else if (!configError && scoring && scoring.stageFormats) scoring = scoringForStage(scoring, "group");
    if (configError) return { valid: false, error: configError };
    if (!Array.isArray(games) || games.length > scoring.gamesPerMatch) {
      return { valid: false, error: "The number of game scores exceeds the configured match format." };
    }

    const normalizedGames = [];
    const gamesWon = [0, 0];
    const gameWinners = [];
    const pointsScored = [0, 0];
    const gamesToWin = Math.floor(scoring.gamesPerMatch / 2) + 1;
    let winnerIndex = null;
    let sawEmptySlot = false;
    let lastGameInProgress = false;

    for (let index = 0; index < scoring.gamesPerMatch; index += 1) {
      const game = games[index] || {};
      const score1Text = game.s1 == null ? "" : String(game.s1).trim();
      const score2Text = game.s2 == null ? "" : String(game.s2).trim();
      if (!score1Text && !score2Text) {
        sawEmptySlot = true;
        continue;
      }
      if (sawEmptySlot) {
        return { valid: false, error: "Game scores must be entered in order without gaps." };
      }
      if (!score1Text || !score2Text) {
        return { valid: false, error: `Enter both scores for game ${index + 1}.` };
      }
      const score1 = Number(score1Text);
      const score2 = Number(score2Text);
      if (!/^\d+$/.test(score1Text) || !/^\d+$/.test(score2Text)
          || !Number.isInteger(score1) || !Number.isInteger(score2)) {
        return { valid: false, error: "Game scores must be non-negative whole numbers." };
      }
      if (scoring.maxPoints !== null && (score1 > scoring.maxPoints || score2 > scoring.maxPoints)) {
        return { valid: false, error: `Game scores cannot exceed the ${scoring.maxPoints}-point cap.` };
      }
      if (winnerIndex !== null) {
        return { valid: false, error: "No additional games may be entered after the match is decided." };
      }

      normalizedGames.push({ s1: String(score1), s2: String(score2) });
      pointsScored[0] += score1;
      pointsScored[1] += score2;
      const classified = classifyGameScore(score1, score2, scoring);
      if (classified.state === "invalid") return { valid: false, error: classified.error };
      const gameWinner = classified.winner;

      if (gameWinner === null) {
        gameWinners.push(null);
        lastGameInProgress = true;
        const laterGame = games.slice(index + 1).some((next) => next && (String(next.s1 || "").trim() || String(next.s2 || "").trim()));
        if (laterGame) return { valid: false, error: "Finish the current game before entering another game." };
      } else {
        gameWinners.push(gameWinner);
        gamesWon[gameWinner] += 1;
        lastGameInProgress = false;
        if (gamesWon[gameWinner] >= gamesToWin) winnerIndex = gameWinner;
      }
    }

    return {
      valid: true,
      games: normalizedGames,
      gamesWon,
      gameWinners,
      pointsScored,
      winnerIndex,
      isDraw: false,
      enteredGamesCount: normalizedGames.length,
      lastGameInProgress
    };
  }

  function validateScoringConfig(scoring) {
    if (!scoring || !Number.isInteger(scoring.gamePointsToWin) || scoring.gamePointsToWin < 1) {
      return "Points required to win a game must be a positive whole number.";
    }
    if (!Number.isInteger(scoring.gamesPerMatch) || scoring.gamesPerMatch < 1
        || scoring.gamesPerMatch > 7 || scoring.gamesPerMatch % 2 === 0) {
      return "Games per match must be an odd whole number from 1 to 7.";
    }
    if (!Number.isInteger(scoring.winningMargin) || scoring.winningMargin < 0) {
      return "Winning margin must be a non-negative whole number.";
    }
    if (scoring.maxPoints !== null
        && (!Number.isInteger(scoring.maxPoints) || scoring.maxPoints < scoring.gamePointsToWin)) {
      return "Maximum points must be blank or at least the points-to-win value.";
    }
    if (![scoring.winPoints, scoring.drawPoints, scoring.lossPoints]
      .every((points) => Number.isInteger(points) && points >= 0)) {
      return "Match points must be non-negative whole numbers.";
    }
    if (scoring.policyVersion !== undefined
        && ![1, 2].includes(scoring.policyVersion)) {
      return "Unsupported scoring policy version.";
    }
    if (scoring.policyVersion === 2
        && (scoring.winPoints !== 2 || scoring.drawPoints !== 1 || scoring.lossPoints !== 0)) {
      return "Scoring policy version 2 requires 2 points for a win, 1 for a draw and 0 for a loss.";
    }
    if (scoring.tieBreakerSource !== undefined
        && !["tournament", "category"].includes(scoring.tieBreakerSource)) {
      return "Tie-breaker source must be the tournament default or the category's own order.";
    }
    if (scoring.policyVersion === 2) {
      // Match points fixed first, then any permutation of rally-point
      // difference, head-to-head, total rally points and wins.
      if (scoring.tieBreakers !== undefined
          && !isValidTieBreakerOrder(scoring.tieBreakers)) {
        return "Scoring policy version 2 tie-breakers must start with match points, "
          + "followed by rally-point difference, head-to-head, total rally points "
          + "and wins in some order, each exactly once, then manual resolution.";
      }
    } else {
      const expectedTieBreakers = legacyTieBreakers();
      const tieBreakers = scoring.tieBreakers || expectedTieBreakers;
      if (!Array.isArray(tieBreakers)
          || JSON.stringify(tieBreakers) !== JSON.stringify(expectedTieBreakers)) {
        return "Choose each supported legacy tie-break rule exactly once in its saved order.";
      }
    }
    if (scoring.stageFormats !== undefined) {
      if (!scoring.stageFormats || typeof scoring.stageFormats !== "object" || Array.isArray(scoring.stageFormats)) {
        return "Stage scoring formats must be an object.";
      }
      for (const stage of scoringStages) {
        const f = scoring.stageFormats[stage];
        if (f === undefined) continue;
        if (!f || typeof f !== "object" || Array.isArray(f)) return `Invalid ${stage} scoring format.`;
        if (![1, 3].includes(f.gamesPerMatch)) return `${stage} games must be 1 game or best of 3.`;
        if (!Number.isInteger(f.gamePointsToWin) || f.gamePointsToWin < 1) return `${stage} target points must be a positive whole number.`;
        if (!Number.isInteger(f.winningMargin) || f.winningMargin < 1 || f.winningMargin > f.gamePointsToWin) return `${stage} winning margin must be between 1 and the target points.`;
        if (f.maxPoints !== null && f.maxPoints !== undefined
            && (!Number.isInteger(f.maxPoints) || f.maxPoints < f.gamePointsToWin)) {
          return `${stage} maximum points must be blank or at least the target points.`;
        }
      }
      const unknown = Object.keys(scoring.stageFormats).filter((k) => !scoringStages.includes(k));
      if (unknown.length) return `Unknown scoring stage: ${unknown[0]}.`;
    }
    return "";
  }

  function getLegacySingleGameResult(match, scoring) {
    const game = match.games && match.games[0];
    const score1 = game && game.s1 !== "" ? Number(game.s1) : NaN;
    const score2 = game && game.s2 !== "" ? Number(game.s2) : NaN;
    if (!Number.isInteger(score1) || !Number.isInteger(score2) || score1 < 0 || score2 < 0) {
      return { valid: false };
    }
    return {
      valid: true,
      gamesWon: score1 === score2 ? [0, 0] : score1 > score2 ? [1, 0] : [0, 1],
      gameWinners: [score1 === score2 ? null : score1 > score2 ? 0 : 1],
      pointsScored: [score1, score2],
      winnerIndex: score1 === score2 ? null : score1 > score2 ? 0 : 1,
      isDraw: score1 === score2,
      enteredGamesCount: 1
    };
  }

  function generatePlayoffBracket(qualifierIds, format, scoring) {
    if (!Array.isArray(qualifierIds) || new Set(qualifierIds).size !== qualifierIds.length) {
      throw new TypeError("Playoff qualifiers must be a list of unique participant IDs.");
    }
    if (format === "semifinal-third-place") {
      if (qualifierIds.length !== 4) throw new RangeError("Semifinals with third-place require exactly four qualifiers.");
      const matches = {
        SF1: createPlayoffMatch("SF1", 1, "Semifinal 1", qualifierIds[0], qualifierIds[3]),
        SF2: createPlayoffMatch("SF2", 1, "Semifinal 2", qualifierIds[1], qualifierIds[2]),
        THIRD: createPlayoffMatch("THIRD", 2, "Third-place match", {sourceMatchId:"SF1",outcome:"loser"}, {sourceMatchId:"SF2",outcome:"loser"}),
        FINAL: createPlayoffMatch("FINAL", 2, "Final", {sourceMatchId:"SF1",outcome:"winner"}, {sourceMatchId:"SF2",outcome:"winner"})
      };
      return { format, qualifierIds: qualifierIds.slice(), scoring: scoring ? cloneScoring(scoring):null, matches, championId:null };
    }
    if (format === "top-4") {
      if (qualifierIds.length !== 4) {
        throw new RangeError("The top-four playoff requires exactly four qualifiers.");
      }
      const matches = {
        Q1: createPlayoffMatch("Q1", 1, "Qualifier 1", qualifierIds[0], qualifierIds[1]),
        EL: createPlayoffMatch("EL", 1, "Eliminator", qualifierIds[2], qualifierIds[3]),
        Q2: createPlayoffMatch("Q2", 2, "Qualifier 2", { sourceMatchId: "Q1", outcome: "loser" }, { sourceMatchId: "EL", outcome: "winner" }),
        FINAL: createPlayoffMatch("FINAL", 3, "Final", { sourceMatchId: "Q1", outcome: "winner" }, { sourceMatchId: "Q2", outcome: "winner" })
      };
      return { format, qualifierIds: qualifierIds.slice(), scoring: scoring ? cloneScoring(scoring) : null, matches, championId: null };
    }
    const requiredQualifiers = {
      semifinal: 4,
      "semifinal-third-place": 4,
      quarterfinal: 8
    }[format];
    if (format !== "single-elimination" && requiredQualifiers === undefined) {
      throw new RangeError("Playoff format must be single-elimination, semifinal, quarterfinal, or top-4.");
    }
    if (requiredQualifiers !== undefined && qualifierIds.length !== requiredQualifiers) {
      throw new RangeError(`${format === "semifinal" ? "Semifinal" : "Quarterfinal"} playoffs require exactly ${requiredQualifiers} qualifiers.`);
    }
    if (qualifierIds.length < 2) {
      throw new RangeError("At least two qualifiers are required for playoffs.");
    }

    let bracketSize = 2;
    while (bracketSize < qualifierIds.length) bracketSize *= 2;
    let seedPositions = [1, 2];
    let currentBracketSize = 2;
    while (currentBracketSize < bracketSize) {
      currentBracketSize *= 2;
      const next = [];
      seedPositions.forEach((seed) => next.push(seed, currentBracketSize + 1 - seed));
      seedPositions = next;
    }

    const slots = seedPositions.map((seed) => qualifierIds[seed - 1] || null);
    const matches = {};
    let previousRoundIds = [];
    let roundNumber = 1;
    while (slots.length > 1) {
      const currentRoundIds = [];
      for (let index = 0; index < slots.length; index += 2) {
        const id = `R${roundNumber}M${index / 2 + 1}`;
        const matchNumber = index / 2 + 1;
        const title = slots.length === 2
          ? "Final"
          : format === "quarterfinal" && roundNumber === 1
            ? `Quarterfinal ${matchNumber}`
            : (format === "quarterfinal" && roundNumber === 2)
              || (format === "semifinal" && roundNumber === 1)
              ? `Semifinal ${matchNumber}`
              : `Round ${roundNumber} match ${matchNumber}`;
        const first = roundNumber === 1 ? slots[index] : { sourceMatchId: previousRoundIds[index], outcome: "winner" };
        const second = roundNumber === 1 ? slots[index + 1] : { sourceMatchId: previousRoundIds[index + 1], outcome: "winner" };
        matches[id] = createPlayoffMatch(id, roundNumber, title, first, second);
        currentRoundIds.push(id);
      }
      previousRoundIds = currentRoundIds;
      slots.splice(0, slots.length, ...currentRoundIds.map((id) => ({ sourceMatchId: id, outcome: "winner" })));
      roundNumber += 1;
    }
    return { format, qualifierIds: qualifierIds.slice(), scoring: scoring ? cloneScoring(scoring) : null, matches, championId: null };
  }

  function createPlayoffMatch(id, round, title, t1, t2) {
    const match = { id, round, title, t1, t2, games: [], time: "", court: "" };
    match.stage = stageForMatch(match);
    return match;
  }

  function resolvePlayoffParticipant(playoffs, participant) {
    if (typeof participant === "string") return participant;
    if (!participant || !participant.sourceMatchId) return null;
    const source = playoffs.matches[participant.sourceMatchId];
    if (!source) return null;
    const first = resolvePlayoffParticipant(playoffs, source.t1);
    const second = resolvePlayoffParticipant(playoffs, source.t2);
    const result = source.legacySingleGame
      ? getLegacySingleGameResult(source, playoffs.scoring || {})
      : validateMatchGames(source.games || [], scoringForMatch(source, playoffs.scoring || defaultScoring()));
    let winner = null;
    let loser = null;
    if (first && source.t2 === null) {
      winner = first;
    } else if (second && source.t1 === null) {
      winner = second;
    } else if (first && second && result.valid && result.winnerIndex !== null) {
      winner = result.winnerIndex === 0 ? first : second;
      loser = result.winnerIndex === 0 ? second : first;
    }
    return participant.outcome === "loser" ? loser : winner;
  }

  function getPlayoffWinner(playoffs, match) {
    if (!playoffs || !match) return null;
    return resolvePlayoffParticipant(playoffs, {
      sourceMatchId: match.id,
      outcome: "winner"
    });
  }

  function getPlayoffDependents(playoffs, sourceId) {
    const dependentIds = new Set([sourceId]);
    let changed = true;
    while (changed) {
      changed = false;
      Object.values(playoffs.matches).forEach((match) => {
        if (dependentIds.has(match.id)) return;
        const dependsOnExisting = [match.t1, match.t2].some((participant) =>
          participant && typeof participant === "object" && dependentIds.has(participant.sourceMatchId)
        );
        if (dependsOnExisting) {
          dependentIds.add(match.id);
          changed = true;
        }
      });
    }
    dependentIds.delete(sourceId);
    return Array.from(dependentIds);
  }

  function clearPlayoffDependents(playoffs, sourceId) {
    const dependentIds = getPlayoffDependents(playoffs, sourceId);
    dependentIds.forEach((id) => {
      playoffs.matches[id].games = [];
      playoffs.matches[id].legacySingleGame = false;
    });
    return dependentIds;
  }

  function defaultScoring() {
    return {
      gamePointsToWin: 21,
      gamesPerMatch: 3,
      winningMargin: 2,
      maxPoints: 30,
      winPoints: 2,
      drawPoints: 1,
      lossPoints: 0,
      policyVersion: 2,
      tieBreakers: defaultTieBreakers(),
      tieBreakerSource: "tournament"
    };
  }

  function createStore() {
    return { tournaments: {} };
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function parseTimeRange(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    const match = trimmed.match(/^(\d{1,2}:\d{2})(?:\s*(?:-|–|—)\s*(\d{1,2}:\d{2}))?$/);
    if (!match) return null;
    const parse = (time) => {
      const parts = time.split(":").map(Number);
      if (parts.length !== 2 || parts[0] > 23 || parts[1] > 59) return null;
      return parts[0] * 60 + parts[1];
    };
    const start = parse(match[1]);
    const end = match[2] ? parse(match[2]) : null;
    if (start === null) return null;
    return { start, end: end === null ? start : end };
  }

  // ---- Auto-scheduling -------------------------------------------------
  // Deterministic court/time planner (merged from the Claude prototype in
  // .tmp-sched/v2-schedule.js). Pure: no DOM, no Date, no randomness.
  // All times are minutes after midnight.
  // matches: [{key, order, players:[], pool?:[], category, deps?:[],
  //            gapAfterDeps?, duration?, fixed?:{start,end,court}}]
  // (pool = possible players of an unresolved knockout match)
  // options: {courts:[ids], start, duration, rest}
  function planSchedule(matches, options) {
    const { courts, start, duration, rest = 0 } = options || {};
    if (!Array.isArray(matches)) throw new TypeError("Matches are required.");
    if (!courts || !courts.length || !(duration > 0)) throw new RangeError("Courts and a positive match duration are required.");
    const all = matches.slice().sort((a, b) => a.order - b.order);
    const byKey = new Map(all.map((m) => [m.key, m]));
    const placed = new Map();
    all.forEach((m) => { if (m.fixed) placed.set(m.key, { ...m.fixed }); });
    const who = (m) => (m.pool || m.players || []);
    // Two unresolved knockouts of one category and round never share a player.
    const clash = (a, b) => {
      if (a.pool && b.pool && a.category === b.category) return false;
      const set = new Set(who(a));
      return who(b).some((p) => set.has(p));
    };
    const length = (m) => m.duration || duration;
    const load = {};
    all.forEach((m) => { if (!placed.has(m.key)) (m.players || []).forEach((p) => { load[p] = (load[p] || 0) + 1; }); });
    const lastEnd = {};

    let t = start;
    for (let guard = 0; guard < 10000 && placed.size < all.length; guard += 1) {
      const booked = [...placed].map(([key, slot]) => ({ m: byKey.get(key), ...slot }));
      const free = courts.filter((c) => !booked.some((b) => b.court === c && b.start <= t && t < b.end));
      const playable = all.filter((m) => !placed.has(m.key)
        && (m.deps || []).every((d) => !byKey.has(d)
          || (placed.has(d) && placed.get(d).end + (m.gapAfterDeps || 0) <= t))
        && !booked.some((b) => clash(m, b.m) && t < b.end + rest && b.start < t + length(m) + rest));
      const urgency = (m) => Math.max(0, ...(m.players || []).map((p) => load[p] || 0));
      const idle = (m) => Math.min(...(m.players || []).map((p) => (lastEnd[p] ?? -1e6)), 1e6);
      playable.sort((a, b) => urgency(b) - urgency(a) || idle(a) - idle(b) || a.order - b.order);

      const chosen = [];
      const open = free.slice();
      for (const m of playable) {
        if (!open.length) break;
        if (chosen.some((c) => clash(m, c.m))) continue;
        const usable = open.filter((c) => !booked.some((b) => b.court === c && b.start < t + length(m) && t < b.end));
        if (!usable.length) continue;
        chosen.push({ m, court: usable[0] });
        open.splice(open.indexOf(usable[0]), 1);
      }
      chosen.forEach(({ m, court }) => {
        placed.set(m.key, { start: t, end: t + length(m), court });
        (m.players || []).forEach((p) => { load[p] -= 1; lastEnd[p] = t + length(m); });
      });
      const events = [...placed.values()].flatMap((s) => [s.end, s.end + rest]);
      all.forEach((m) => { if (m.gapAfterDeps) (m.deps || []).forEach((d) => { if (placed.has(d)) events.push(placed.get(d).end + m.gapAfterDeps); }); });
      const next = Math.min(...events.filter((v) => v > t));
      if (!Number.isFinite(next)) break;
      t = next;
    }
    balanceScheduleCourts(byKey, placed, courts);
    const slots = Object.fromEntries(placed);
    return {
      slots,
      unscheduled: all.filter((m) => !placed.has(m.key)).map((m) => m.key),
      finish: Math.max(start, ...[...placed.values()].map((s) => s.end))
    };
  }

  // Swap courts between matches that start and end together while it evens out court use.
  function balanceScheduleCourts(byKey, placed, courts) {
    const use = {};
    const add = (m, court, n) => (m.players || []).forEach((p) => {
      use[p] = use[p] || {};
      use[p][court] = (use[p][court] || 0) + n;
    });
    const cost = (m, court) => (m.players || []).reduce((sum, p) => sum + (use[p]?.[court] || 0), 0);
    placed.forEach((s, key) => add(byKey.get(key), s.court, 1));
    const movable = [...placed.keys()].filter((k) => !byKey.get(k).fixed);
    for (let pass = 0, changed = true; changed && pass < 20; pass += 1) {
      changed = false;
      for (const key of movable) {
        const a = byKey.get(key), sa = placed.get(key);
        for (const court of courts) {
          if (court === sa.court) continue;
          const overlapping = [...placed].filter(([k, s]) => k !== key && s.court === court && s.start < sa.end && sa.start < s.end);
          let other = null;
          if (overlapping.length) {
            const [k, s] = overlapping[0];
            if (overlapping.length > 1 || byKey.get(k).fixed || s.start !== sa.start || s.end !== sa.end) continue;
            other = { m: byKey.get(k), s };
          }
          const from = sa.court;
          add(a, from, -1); if (other) add(other.m, court, -1);
          const before = cost(a, from) + (other ? cost(other.m, court) : 0);
          const after = cost(a, court) + (other ? cost(other.m, from) : 0);
          if (after < before) { sa.court = court; if (other) other.s.court = from; changed = true; }
          add(a, sa.court, 1); if (other) add(other.m, other.s.court, 1);
        }
      }
    }
  }

  // "HH:MM" -> minutes after midnight, or null when invalid.
  function parseScheduleTime(value) {
    if (typeof value !== "string") return null;
    const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) return null;
    return hours * 60 + minutes;
  }

  // Minutes after midnight -> "HH:MM"; null outside 00:00-23:59.
  function formatScheduleTime(minutes) {
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1439) return null;
    const hours = Math.floor(minutes / 60);
    return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  }

  // "HH:MM" or "HH:MM-HH:MM" -> {start, end|null}, or null when invalid.
  function parseScheduleRange(value) {
    if (typeof value !== "string") return null;
    const match = value.trim().match(/^(\d{1,2}:\d{2})(?:\s*(?:-|–|—)\s*(\d{1,2}:\d{2}))?$/);
    if (!match) return null;
    const start = parseScheduleTime(match[1]);
    if (start === null) return null;
    const end = match[2] ? parseScheduleTime(match[2]) : null;
    if (match[2] && end === null) return null;
    return { start, end };
  }

  function normalizePlayerName(name) {
    return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  }

  // Player identities for one entrant: team playerIds resolved to participant
  // names, singles participant name; entrant id as the fallback identity.
  function entrantPlayerNames(category, entrantId) {
    if (typeof entrantId !== "string" || !entrantId) return [];
    const team = category?.teams?.[entrantId];
    if (team) {
      const names = (team.playerIds || []).map((playerId) => {
        const participant = category.participants?.[playerId];
        return participant?.name ? normalizePlayerName(participant.name) : normalizePlayerName(playerId);
      }).filter(Boolean);
      return names.length ? [...new Set(names)] : [normalizePlayerName(entrantId)];
    }
    const participant = category?.participants?.[entrantId];
    return [participant?.name ? normalizePlayerName(participant.name) : normalizePlayerName(entrantId)];
  }

  // Every player identity registered in a category (the unresolved-knockout pool).
  function categoryPlayerNames(category) {
    const names = new Set();
    Object.values(category?.participants || {}).forEach((participant) => {
      if (participant?.name) names.add(normalizePlayerName(participant.name));
    });
    Object.keys(category?.teams || {}).forEach((teamId) => {
      entrantPlayerNames(category, teamId).forEach((name) => names.add(name));
    });
    if (!names.size) {
      [...Object.values(category?.matches || {}), ...Object.values(category?.playoffs?.matches || {})]
        .forEach((match) => [match.t1, match.t2].forEach((entrantId) => {
          entrantPlayerNames(category, entrantId).forEach((name) => names.add(name));
        }));
    }
    return [...names];
  }

  function scheduleCourts(tournament) {
    return Object.entries(tournament?.courts || {}).map(([id, court]) => ({
      id,
      name: typeof court === "string" ? court : (court?.name || id)
    }));
  }

  function parseScheduleOptionTime(value, label) {
    if (value === null || value === undefined || value === "") return null;
    const minutes = Number.isInteger(value) ? value : parseScheduleTime(value);
    if (minutes === null || minutes < 0 || minutes > 1439) {
      throw new RangeError(`${label} must be a time between 00:00 and 23:59.`);
    }
    return minutes;
  }

  function normalizeAutoScheduleOptions(tournament, options = {}) {
    if (!tournament || typeof tournament !== "object") throw new TypeError("A tournament is required.");
    if (!options || typeof options !== "object" || Array.isArray(options)) throw new TypeError("Scheduling options are required.");
    const cfg = tournament.scheduling || {};
    const startMinutes = parseScheduleOptionTime(options.startTime ?? cfg.startTime ?? "09:00", "Start time");
    const hallEndMinutes = parseScheduleOptionTime(options.hallEndTime ?? cfg.hallEndTime ?? null, "Hall end time");
    const fromMinutes = parseScheduleOptionTime(options.fromTime ?? null, "Re-plan from time");
    const matchDurationMinutes = options.matchDurationMinutes ?? cfg.matchDurationMinutes ?? 30;
    const minRestMinutes = options.minRestMinutes ?? cfg.minRestMinutes ?? 0;
    const knockoutGapMinutes = options.knockoutGapMinutes ?? cfg.knockoutGapMinutes ?? 0;
    let knockoutDurationMinutes = options.knockoutDurationMinutes ?? cfg.knockoutDurationMinutes ?? null;
    if (knockoutDurationMinutes === "" || knockoutDurationMinutes === 0) knockoutDurationMinutes = null;
    if (!Number.isInteger(matchDurationMinutes) || matchDurationMinutes <= 0) {
      throw new RangeError("Match duration must be a positive whole number of minutes.");
    }
    if (!Number.isInteger(minRestMinutes) || minRestMinutes < 0) {
      throw new RangeError("Minimum rest must be a non-negative whole number of minutes.");
    }
    if (!Number.isInteger(knockoutGapMinutes) || knockoutGapMinutes < 0) {
      throw new RangeError("Knockout gap must be a non-negative whole number of minutes.");
    }
    if (knockoutDurationMinutes !== null
      && (!Number.isInteger(knockoutDurationMinutes) || knockoutDurationMinutes <= 0)) {
      throw new RangeError("Knockout duration must be a positive whole number of minutes.");
    }
    const rawPlan = options.playoffPlan ?? cfg.playoffPlan ?? {};
    if (!rawPlan || typeof rawPlan !== "object" || Array.isArray(rawPlan)) {
      throw new TypeError("Playoff plan must be an object keyed by category id.");
    }
    const playoffPlan = {};
    Object.entries(rawPlan).forEach(([categoryId, entry]) => {
      if (!entry || typeof entry !== "object" || !entry.format) return;
      const qualifiers = Array.isArray(entry.qualifiers)
        ? entry.qualifiers.length : entry.qualifiers;
      playoffPlan[categoryId] = { format: entry.format, qualifiers };
    });
    return {
      startTime: formatScheduleTime(startMinutes),
      startMinutes,
      matchDurationMinutes,
      minRestMinutes,
      hallEndTime: hallEndMinutes === null ? null : formatScheduleTime(hallEndMinutes),
      hallEndMinutes,
      knockoutGapMinutes,
      knockoutDurationMinutes,
      fromTime: fromMinutes === null ? null : formatScheduleTime(fromMinutes),
      fromMinutes,
      playoffPlan
    };
  }

  function publicAutoScheduleOptions(normalized) {
    return {
      startTime: normalized.startTime,
      matchDurationMinutes: normalized.matchDurationMinutes,
      minRestMinutes: normalized.minRestMinutes,
      hallEndTime: normalized.hallEndTime,
      knockoutGapMinutes: normalized.knockoutGapMinutes,
      knockoutDurationMinutes: normalized.knockoutDurationMinutes,
      fromTime: normalized.fromTime,
      playoffPlan: JSON.parse(JSON.stringify(normalized.playoffPlan))
    };
  }

  function stableScheduleStringify(value) {
    if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
    if (Array.isArray(value)) return `[${value.map(stableScheduleStringify).join(",")}]`;
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableScheduleStringify(value[key])}`).join(",")}}`;
  }

  // Fingerprint of everything a plan depends on, for stale-preview detection.
  function autoScheduleFingerprintWith(tournament, normalized) {
    const relevantMatch = (match) => ({
      id: match.id, groupId: match.groupId ?? null, round: match.round ?? null,
      leg: match.leg ?? null, title: match.title ?? null, stage: match.stage ?? null,
      t1: match.t1 ?? null, t2: match.t2 ?? null, status: match.status ?? null,
      resultType: match.resultType ?? null, games: match.games || [],
      scoreSubmittedBy: match.scoreSubmittedBy ?? null,
      scheduleLocked: Boolean(match.scheduleLocked),
      time: match.time || "", courtId: match.courtId || "", court: match.court || "",
      match_number: matchNumberOf(match)
    });
    const relevant = {
      options: publicAutoScheduleOptions(normalized),
      courts: scheduleCourts(tournament),
      categories: Object.values(tournament.categories || {}).map((category) => ({
        id: category.id, name: category.name || "", type: category.type || "",
        format: category.format || "", playoffFormat: category.playoffFormat || "",
        participants: Object.values(category.participants || {})
          .map((participant) => ({ id: participant.id, name: participant.name || "" })),
        teams: Object.values(category.teams || {})
          .map((team) => ({ id: team.id, name: team.name || "", playerIds: team.playerIds || [] })),
        matches: Object.values(category.matches || {}).map(relevantMatch),
        playoffs: category.playoffs && Object.keys(category.playoffs).length ? {
          format: category.playoffs.format || null,
          qualifierIds: category.playoffs.qualifierIds || [],
          matches: Object.values(category.playoffs.matches || {}).map(relevantMatch)
        } : null
      }))
    };
    const text = stableScheduleStringify(relevant);
    let fnv = 0x811c9dc5;
    let djb = 5381;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      fnv = Math.imul(fnv ^ code, 0x01000193) >>> 0;
      djb = (Math.imul(djb, 33) ^ code) >>> 0;
    }
    return `as1-${fnv.toString(16).padStart(8, "0")}${djb.toString(16).padStart(8, "0")}`;
  }

  function autoScheduleFingerprint(tournament, options = {}) {
    return autoScheduleFingerprintWith(tournament, normalizeAutoScheduleOptions(tournament, options));
  }

  function planAutoSchedule(tournament, options = {}) {
    const normalized = normalizeAutoScheduleOptions(tournament, options);
    const courts = scheduleCourts(tournament);
    if (!courts.length) throw new RangeError("At least one court is required to auto-schedule.");
    const courtNameById = new Map(courts.map((court) => [court.id, court.name]));
    const durationFor = (stage) => (stage === "playoff"
      ? (normalized.knockoutDurationMinutes || normalized.matchDurationMinutes)
      : normalized.matchDurationMinutes);
    const categories = Object.values(tournament.categories || {});

    // Player names appearing in more than one category (identity is by name).
    const displayName = new Map();
    const categoriesByName = new Map();
    categories.forEach((category, categoryIndex) => {
      Object.values(category.participants || {}).forEach((participant) => {
        if (participant?.name && !displayName.has(normalizePlayerName(participant.name))) {
          displayName.set(normalizePlayerName(participant.name), String(participant.name).trim());
        }
      });
      categoryPlayerNames(category).forEach((name) => {
        if (!categoriesByName.has(name)) categoriesByName.set(name, new Set());
        categoriesByName.get(name).add(categoryIndex);
      });
    });
    const sharedNames = [...categoriesByName.entries()]
      .filter(([, indexes]) => indexes.size > 1)
      .map(([name]) => displayName.get(name) || name)
      .sort((a, b) => a.localeCompare(b));

    const entries = [];
    categories.forEach((category, categoryIndex) => {
      const pool = categoryPlayerNames(category);
      const groupMatches = Object.values(category.matches || {});
      const existingPlayoffs = Object.values(category.playoffs?.matches || {});
      const planEntry = normalized.playoffPlan[category.id];
      let reservationMatches = [];
      if (!existingPlayoffs.length && planEntry && planEntry.format !== "none") {
        const placeholders = Array.from(
          { length: planEntry.qualifiers },
          (_, index) => `__qualifier_${index + 1}`
        );
        reservationMatches = Object.values(
          generatePlayoffBracket(placeholders, planEntry.format).matches
        );
      }
      const rawPlayoffById = new Map(
        [...existingPlayoffs, ...reservationMatches].map((match) => [match.id, match])
      );
      const groupKeys = [];
      const keptPlayoffKeyById = new Map();
      const categoryEntries = [];

      const addEntry = (match, stage, reservation, index) => {
        if (!match || match.status === "cancelled") return null;
        if (match.t1 === null || match.t1 === undefined
          || match.t2 === null || match.t2 === undefined) return null; // bye
        const key = `${category.id}:${stage}:${match.id}`;
        let players = [];
        let entryPool = null;
        if (reservation) {
          entryPool = pool;
        } else {
          const unresolved = [match.t1, match.t2]
            .some((side) => side && typeof side === "object");
          players = [...new Set([match.t1, match.t2]
            .flatMap((side) => entrantPlayerNames(category, side)))];
          if (unresolved) entryPool = pool;
        }
        let fixed = null;
        if (!reservation) {
          const mustKeep = match.status === "completed" || match.status === "in-progress"
            || matchHasScore(match) || match.scheduleLocked === true;
          const range = mustKeep && match.courtId ? parseScheduleRange(match.time) : null;
          if (range) {
            let end = range.end !== null && range.end > range.start
              ? range.end : range.start + durationFor(stage);
            // A live match keeps its court at least until the re-plan point.
            if (match.status === "in-progress" && normalized.fromMinutes !== null) {
              end = Math.max(end, normalized.fromMinutes);
            }
            fixed = { start: range.start, end, court: match.courtId };
          }
        }
        const entry = {
          key, category, categoryIndex, match, stage, reservation, index,
          players, pool: entryPool, fixed, deps: [], gapAfterDeps: 0,
          duration: durationFor(stage)
        };
        categoryEntries.push(entry);
        if (stage === "group") groupKeys.push(key);
        else keptPlayoffKeyById.set(match.id, key);
        return entry;
      };

      groupMatches.forEach((match, index) => addEntry(match, "group", false, index));
      existingPlayoffs.forEach((match, index) => addEntry(match, "playoff", false, index));
      reservationMatches.forEach((match, index) => addEntry(match, "playoff", true, index));

      // Dependencies: knockout matches wait for their source matches; the
      // first knockout round waits for every group match of the category
      // plus the knockout gap. A skipped bye source resolves back to the
      // group matches its winner comes from.
      const groupKeySet = new Set(groupKeys);
      const resolveSourceDeps = (sourceId, visited) => {
        if (keptPlayoffKeyById.has(sourceId)) return [keptPlayoffKeyById.get(sourceId)];
        const raw = rawPlayoffById.get(sourceId);
        if (!raw || visited.has(sourceId)) return [];
        visited.add(sourceId);
        const sources = [raw.t1, raw.t2]
          .filter((side) => side && typeof side === "object" && side.sourceMatchId);
        if (!sources.length) return groupKeys.slice();
        return sources.flatMap((side) => resolveSourceDeps(side.sourceMatchId, visited));
      };
      categoryEntries.forEach((entry) => {
        if (entry.stage !== "playoff") return;
        const sources = [entry.match.t1, entry.match.t2]
          .filter((side) => side && typeof side === "object" && side.sourceMatchId);
        if (!sources.length) {
          entry.deps = groupKeys.slice();
          entry.gapAfterDeps = normalized.knockoutGapMinutes;
        } else {
          entry.deps = [...new Set(sources
            .flatMap((side) => resolveSourceDeps(side.sourceMatchId, new Set())))]
            .filter((dep) => dep !== entry.key);
          const hasSourceDep = entry.deps.some((dep) => !groupKeySet.has(dep));
          entry.gapAfterDeps = hasSourceDep ? 0 : normalized.knockoutGapMinutes;
        }
      });
      entries.push(...categoryEntries);
    });

    entries.sort((a, b) => a.categoryIndex - b.categoryIndex
      || (a.stage === "group" ? 0 : 1) - (b.stage === "group" ? 0 : 1)
      || (a.match.round || 1) - (b.match.round || 1)
      || (a.match.leg || 1) - (b.match.leg || 1)
      || (matchNumberOf(a.match) || Number.MAX_SAFE_INTEGER)
        - (matchNumberOf(b.match) || Number.MAX_SAFE_INTEGER)
      || a.index - b.index);
    entries.forEach((entry, order) => { entry.order = order; });

    const plannerStart = Math.max(normalized.startMinutes, normalized.fromMinutes ?? 0);
    const result = planSchedule(entries.map((entry) => ({
      key: entry.key,
      order: entry.order,
      players: entry.players,
      ...(entry.pool ? { pool: entry.pool } : {}),
      category: entry.category.id,
      deps: entry.deps,
      gapAfterDeps: entry.gapAfterDeps,
      duration: entry.duration,
      ...(entry.fixed ? { fixed: entry.fixed } : {})
    })), {
      courts: courts.map((court) => court.id),
      start: plannerStart,
      duration: normalized.matchDurationMinutes,
      rest: normalized.minRestMinutes
    });

    if (result.finish > 1439) {
      throw new RangeError("Auto-schedule would finish after 23:59; add courts or start earlier.");
    }

    const courtOrder = new Map(courts.map((court, index) => [court.id, index]));
    const assignments = entries
      .filter((entry) => result.slots[entry.key])
      .map((entry) => {
        const slot = result.slots[entry.key];
        const courtName = courtNameById.get(slot.court) || entry.match.court || slot.court;
        const number = matchNumberOf(entry.match);
        const labelParts = [entry.category.name || entry.category.id];
        if (number) labelParts.push(matchLabel(number));
        if (entry.stage === "playoff" && entry.match.title) labelParts.push(entry.match.title);
        if (!number && entry.stage === "group") labelParts.push(entry.match.title || entry.match.id);
        return {
          key: entry.key,
          categoryId: entry.category.id,
          matchId: entry.match.id,
          stage: entry.stage,
          reservation: entry.reservation,
          fixed: Boolean(entry.fixed),
          start: slot.start,
          end: slot.end,
          time: formatScheduleTime(slot.start),
          courtId: slot.court,
          courtName,
          label: labelParts.join(" ")
        };
      })
      .sort((a, b) => a.start - b.start
        || (courtOrder.get(a.courtId) ?? 999) - (courtOrder.get(b.courtId) ?? 999)
        || a.key.localeCompare(b.key));

    const reservations = {};
    assignments.filter((assignment) => assignment.reservation).forEach((assignment) => {
      const planEntry = normalized.playoffPlan[assignment.categoryId];
      if (!reservations[assignment.categoryId]) {
        reservations[assignment.categoryId] = {
          format: planEntry.format,
          qualifiers: planEntry.qualifiers,
          slots: {}
        };
      }
      reservations[assignment.categoryId].slots[assignment.matchId] = {
        time: assignment.time,
        courtId: assignment.courtId,
        court: assignment.courtName
      };
    });
    // Keep a reservation record even if every slot was unscheduled.
    categories.forEach((category) => {
      const planEntry = normalized.playoffPlan[category.id];
      const hasPlayoffs = Object.keys(category.playoffs?.matches || {}).length > 0;
      if (planEntry && planEntry.format !== "none" && !hasPlayoffs && !reservations[category.id]) {
        reservations[category.id] = {
          format: planEntry.format, qualifiers: planEntry.qualifiers, slots: {}
        };
      }
    });

    return {
      slots: result.slots,
      assignments,
      reservations,
      unscheduled: result.unscheduled,
      finish: result.finish,
      finishTime: formatScheduleTime(result.finish),
      hallOverrun: normalized.hallEndMinutes !== null && result.finish > normalized.hallEndMinutes,
      sharedNames,
      fingerprint: autoScheduleFingerprintWith(tournament, normalized),
      options: publicAutoScheduleOptions(normalized)
    };
  }

  // Apply a previewed plan. Only time/court fields and tournament.scheduling
  // change; scores, numbers and pairings are never touched. Returns the
  // number of matches whose time/court changed.
  function applyAutoSchedule(tournament, plan, options) {
    if (!plan || typeof plan !== "object" || !Array.isArray(plan.assignments)
      || typeof plan.fingerprint !== "string") {
      throw new TypeError("An auto-schedule plan is required.");
    }
    const normalized = normalizeAutoScheduleOptions(tournament, options || plan.options || {});
    if (autoScheduleFingerprintWith(tournament, normalized) !== plan.fingerprint) {
      throw new Error("Auto-schedule preview is stale; generate a new preview before applying.");
    }
    let changed = 0;
    plan.assignments.forEach((assignment) => {
      if (assignment.reservation || assignment.fixed) return;
      const category = (tournament.categories || {})[assignment.categoryId]
        || Object.values(tournament.categories || {})
          .find((candidate) => candidate.id === assignment.categoryId);
      const match = assignment.stage === "playoff"
        ? category?.playoffs?.matches?.[assignment.matchId]
        : category?.matches?.[assignment.matchId];
      if (!match) return;
      if (match.time !== assignment.time || match.courtId !== assignment.courtId
        || match.court !== assignment.courtName) {
        match.time = assignment.time;
        match.courtId = assignment.courtId;
        match.court = assignment.courtName;
        changed += 1;
      }
    });
    tournament.scheduling = {
      ...(tournament.scheduling || {}),
      matchDurationMinutes: normalized.matchDurationMinutes,
      minRestMinutes: normalized.minRestMinutes,
      warningsEnabled: true,
      startTime: normalized.startTime,
      knockoutGapMinutes: normalized.knockoutGapMinutes,
      playoffPlan: JSON.parse(JSON.stringify(normalized.playoffPlan)),
      reservations: JSON.parse(JSON.stringify(plan.reservations || {}))
    };
    // Optional settings are absent rather than null when unset/cleared.
    if (normalized.hallEndTime) tournament.scheduling.hallEndTime = normalized.hallEndTime;
    else delete tournament.scheduling.hallEndTime;
    if (normalized.knockoutDurationMinutes) {
      tournament.scheduling.knockoutDurationMinutes = normalized.knockoutDurationMinutes;
    } else delete tournament.scheduling.knockoutDurationMinutes;
    if (normalized.fromTime) tournament.scheduling.fromTime = normalized.fromTime;
    else delete tournament.scheduling.fromTime;
    return changed;
  }

  // Fill a newly created playoff bracket from stored reservations. Only
  // empty time/court fields are filled.
  function fillPlayoffReservations(tournament, category) {
    const reservation = tournament?.scheduling?.reservations?.[category?.id];
    if (!reservation) return { filled: 0, warning: null };
    const playoffs = category.playoffs || {};
    const matches = playoffs.matches || {};
    if (!Object.keys(matches).length) {
      return { filled: 0, warning: "No playoff bracket exists yet for the reserved knockout slots." };
    }
    const qualifierCount = (playoffs.qualifierIds || []).length;
    if (reservation.format !== playoffs.format || reservation.qualifiers !== qualifierCount) {
      return {
        filled: 0,
        warning: `Reserved knockout slots (${reservation.format}, ${reservation.qualifiers} qualifiers) `
          + `do not match the playoff bracket (${playoffs.format || "none"}, ${qualifierCount} qualifiers).`
      };
    }
    let filled = 0;
    const missing = [];
    Object.entries(reservation.slots || {}).forEach(([matchId, slot]) => {
      const match = matches[matchId];
      if (!match) { missing.push(matchId); return; }
      let touched = false;
      if (!match.time && slot.time) { match.time = slot.time; touched = true; }
      if (!match.courtId && slot.courtId) { match.courtId = slot.courtId; touched = true; }
      if (!match.court && slot.court) { match.court = slot.court; touched = true; }
      if (touched) filled += 1;
    });
    return {
      filled,
      warning: missing.length
        ? `Reserved knockout slots do not exist in the bracket: ${missing.join(", ")}.`
        : null
    };
  }

  function findCourtConflicts(store) {
    if (!store || !isRecord(store.tournaments)) return [];
    const conflicts = [];
    Object.values(store.tournaments).forEach((tournament) => {
      const cfg = tournament.scheduling || {};
      const duration = Number(cfg.matchDurationMinutes) > 0 ? Number(cfg.matchDurationMinutes) : 30;
      const knockoutDuration = Number(cfg.knockoutDurationMinutes) > 0
        ? Number(cfg.knockoutDurationMinutes) : duration;
      const entries = [];
      Object.values(tournament.categories || {}).forEach((category) => {
        Object.values(category.matches || {}).forEach((match) =>
          entries.push({ match, categoryId: category.id, stage: "group" }));
        Object.values(category.playoffs?.matches || {}).forEach((match) =>
          entries.push({ match, categoryId: category.id, stage: "playoff" }));
      });
      const rangeOf = (entry) => {
        const range = parseScheduleRange(entry.match.time);
        if (!range) return null;
        const fallback = entry.stage === "playoff" ? knockoutDuration : duration;
        return {
          start: range.start,
          end: range.end !== null && range.end > range.start ? range.end : range.start + fallback
        };
      };
      entries.forEach((entry, index) => {
        const match = entry.match;
        if (!match.courtId || !match.time || match.status === "cancelled") return;
        const firstRange = rangeOf(entry);
        if (!firstRange) return;
        entries.slice(index + 1).forEach((otherEntry) => {
          const other = otherEntry.match;
          if (other.courtId !== match.courtId || !other.time || other.status === "cancelled") return;
          const secondRange = rangeOf(otherEntry);
          if (!secondRange) return;
          // End-exclusive: a match starting exactly when another ends is fine.
          if (firstRange.start < secondRange.end && secondRange.start < firstRange.end) {
            const court = tournament.courts?.[match.courtId];
            conflicts.push({
              courtId: match.courtId,
              courtName: court?.name || match.court || "Court",
              tournamentId: tournament.id,
              categoryIds: [entry.categoryId, otherEntry.categoryId],
              matchIds: [match.id, other.id]
            });
          }
        });
      });
    });
    return conflicts;
  }


  function parsePlayerCsv(text, type, existingNames = []) {
    const rows=[]; const errors=[]; const seen=new Set(existingNames.map(n=>String(n).trim().toLowerCase()));
    const lines=String(text||"").split(/\r?\n/).filter(l=>l.trim());
    lines.forEach((line,i)=>{
      const cells=[];let cur="",q=false;for(let j=0;j<line.length;j++){const ch=line[j];if(q){if(ch==='"'&&line[j+1]==='"'){cur+='"';j++;}else if(ch==='"')q=false;else cur+=ch;}else if(ch==='"')q=true;else if(ch===","){cells.push(cur.trim());cur="";}else cur+=ch;}cells.push(cur.trim());
      if(i===0 && /player/i.test(cells[0])) return;
      const [player,partner,team]=cells;
      if(!player){errors.push(`Row ${i+1}: player name is required.`);return;}
      [player,partner].filter(Boolean).forEach(n=>{const k=n.toLowerCase();if(seen.has(k))errors.push(`Row ${i+1}: duplicate player "${n}".`);seen.add(k);});
      if(type==="doubles" && partner && !team) errors.push(`Row ${i+1}: team name is required when a partner is given.`);
      if(type==="singles" && (partner||team)) errors.push(`Row ${i+1}: partner/team not allowed for singles.`);
      rows.push({player,partner:partner||"",team:team||""});
    });
    if(!rows.length && !errors.length) errors.push("No player rows found.");
    return {rows,errors};
  }

  function createReferee(input={}){const name=String(input.name||"").trim();if(!name)throw new TypeError("Referee name required.");return{id:input.id||createId("referee"),name,playerId:input.playerId||null};}
  function validateRefereeAssignment(tournament,match,assignment){const refs=tournament.referees||{};const ids=[assignment.main,...(assignment.assistants||[])].filter(Boolean);if((assignment.assistants||[]).length>2)return "At most two assistant referees.";if(new Set(ids).size!==ids.length)return "Same person cannot hold multiple referee roles in one match.";for(const id of ids)if(!refs[id])return "Referee does not belong to this tournament.";return null;}
  function autoAssignReferees(tournament,category){const refs=Object.values(tournament.referees||{});const plan=[];let last=null;const matches=Object.values(category.matches||{});for(const m of matches){if(m.referees?.main)continue;const playing=new Set([m.t1,m.t2]);const eligible=refs.filter(r=>!playing.has(r.playerId)&&!(m.time&&matches.some(o=>o!==m&&o.time===m.time&&(o.referees?.main===r.id||o.t1===r.playerId||o.t2===r.playerId))));const pick=eligible.find(r=>r.id!==last)||eligible[0];if(pick){plan.push({matchId:m.id,refereeId:pick.id});last=pick.id;}}return plan;}
  // Advisory warnings across ALL categories and playoffs of the tournament.
  // Player identity is by name, so a player entered in two categories is
  // still protected. The category argument is accepted for compatibility
  // (and used when it is not part of tournament.categories yet).
  function schedulingWarnings(tournament, category) {
    const cfg = tournament?.scheduling || {};
    if (cfg.warningsEnabled === false) return [];
    const duration = Number(cfg.matchDurationMinutes) > 0 ? Number(cfg.matchDurationMinutes) : 30;
    const knockoutDuration = Number(cfg.knockoutDurationMinutes) > 0
      ? Number(cfg.knockoutDurationMinutes) : duration;
    const rest = Number(cfg.minRestMinutes) > 0 ? Number(cfg.minRestMinutes) : 0;
    const categories = Object.values(tournament?.categories || {});
    if (category && !categories.includes(category)
      && !categories.some((candidate) => candidate.id && candidate.id === category.id)) {
      categories.push(category);
    }
    const entries = [];
    categories.forEach((cat) => {
      const collect = (matches, stage) => Object.values(matches || {}).forEach((match) => {
        if (!match.time || match.status === "cancelled") return;
        const range = parseScheduleRange(match.time);
        if (!range) return;
        const fallback = stage === "playoff" ? knockoutDuration : duration;
        entries.push({
          match, category: cat, stage,
          start: range.start,
          end: range.end !== null && range.end > range.start ? range.end : range.start + fallback,
          players: [...new Set([match.t1, match.t2]
            .flatMap((side) => entrantPlayerNames(cat, side)))],
          courtKey: match.courtId || (match.court ? `name:${normalizePlayerName(match.court)}` : null)
        });
      });
      collect(cat.matches, "group");
      collect(cat.playoffs?.matches, "playoff");
    });
    const warnings = [];
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const a = entries[i], b = entries[j];
        const overlap = a.start < b.end && b.start < a.end; // end-exclusive
        const base = {
          matchIds: [a.match.id, b.match.id],
          categoryIds: [a.category.id, b.category.id]
        };
        if (overlap && a.courtKey && a.courtKey === b.courtKey) {
          warnings.push({ ...base, type: "court", message: `Court conflict: matches at ${a.match.time} and ${b.match.time} overlap on same court (advisory only).` });
        }
        const shared = a.players.filter((name) => b.players.includes(name));
        if (shared.length && overlap) {
          warnings.push({ ...base, type: "player", sharedNames: shared, message: `Player/team overlap at ${a.match.time}/${b.match.time} (advisory only).` });
        } else if (shared.length && rest > 0) {
          const gap = a.start >= b.end ? a.start - b.end : b.start - a.end;
          if (gap >= 0 && gap < rest) {
            warnings.push({ ...base, type: "rest", sharedNames: shared, message: `Rest period ${gap} min below minimum ${rest} min (advisory only).` });
          }
        }
      }
    }
    return warnings;
  }
  // Unified match search/filter/sort (public, scorer, organizer).
  // Entry: {number, category, first, second, court, time, status, resultType,
  // complete, group, stage}. Pure; never mutates input.
  const matchSearch = (() => {
    const norm = (v) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    // Real player names only: explicit e.players (from participant records),
    // else split "A + B" entrant names. A team label like "Team 01" is never
    // a player, so it yields no player options instead of wrong ones.
    const playersOf = (e) => (Array.isArray(e.players) && e.players.length
      ? e.players
      : [e.first, e.second].filter((n) => /[+&]/.test(String(n || "")))
        .flatMap((n) => String(n).split(/\s*[+&]\s*/)))
      .map((n) => String(n).trim()).filter(Boolean);
    function statusGroup(e) {
      const st = norm(e.status);
      if (st === "suspended") return "suspended";
      if (st === "cancelled") return "cancelled";
      if (e.complete || st === "completed" || ["walkover","retirement","disqualification"].includes(norm(e.resultType))) return "completed";
      if (st === "in-progress" || st === "in progress" || st === "live") return "live";
      return "upcoming";
    }
    function matchesQuery(e, query) {
      const q = norm(query); if (!q) return true;
      const num = q.match(/^m?(\d+)$/);
      if (num) return Number(e.number) === Number(num[1]);
      const hay = norm([e.number ? `m${e.number}` : "", e.category, e.first, e.second, ...playersOf(e),
        e.court, e.group, e.stage, statusGroup(e)].filter(Boolean).join(" "));
      return q.split(" ").every((w) => hay.includes(w));
    }
    const timeMin = (t) => { const m = String(t || "").match(/(\d{1,2}):(\d{2})/);
      return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
    const natural = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true, sensitivity: "base" });
    function sortEntries(entries, sort) {
      const byNum = (a, b) => (a.number ?? 1e9) - (b.number ?? 1e9);
      const cmp = {
        "time-asc": (a, b) => (timeMin(a.time) ?? 1e9) - (timeMin(b.time) ?? 1e9) || byNum(a, b),
        "time-desc": (a, b) => (timeMin(b.time) ?? -1) - (timeMin(a.time) ?? -1) || byNum(a, b),
        "number-asc": byNum, "number-desc": (a, b) => -byNum(a, b),
        "alpha": (a, b) => natural(a.first, b.first) || natural(a.second, b.second) || byNum(a, b),
        "court-asc": (a, b) => natural(a.court, b.court) || byNum(a, b),
        "court-desc": (a, b) => natural(b.court, a.court) || byNum(a, b),
      }[sort] || byNum;
      return [...entries].sort(cmp);
    }
    function apply(entries, state = {}) {
      const f = state.filters || {};
      const inList = (v, list) => !list?.length || list.map(norm).includes(norm(v));
      const filtered = entries.filter((e) => matchesQuery(e, state.q)
        && inList(e.category, f.category) && inList(e.court, f.court)
        && inList(e.group, f.group) && inList(e.stage, f.stage)
        && inList(statusGroup(e), f.status)
        && (!f.team?.length || [e.first, e.second].some((n) => inList(n, f.team)))
        && (!f.player?.length || playersOf(e).some((n) => inList(n, f.player))));
      return sortEntries(filtered, state.sort);
    }
    function options(entries) {
      const uniq = (vals) => [...new Set(vals.filter(Boolean).map(String))].sort(natural);
      return { category: uniq(entries.map(e=>e.category)), court: uniq(entries.map(e=>e.court)),
        group: uniq(entries.map(e=>e.group)), stage: uniq(entries.map(e=>e.stage)),
        status: uniq(entries.map(statusGroup)),
        team: uniq(entries.flatMap(e=>[e.first,e.second])),
        player: uniq(entries.flatMap(playersOf)) };
    }
    const SORTS = ["time-asc","time-desc","number-asc","number-desc","alpha","court-asc","court-desc"];
    function parseUrl(params) {
      const get = (k) => params.get(k) || "";
      const list = (k) => get(k) ? [get(k)] : [];
      const sort = SORTS.includes(get("sort")) ? get("sort") : "time-asc";
      return { q: get("q"), sort, filters: { category: list("category"), team: list("team"),
        player: list("player"), court: list("court"), status: list("status"),
        group: list("group"), stage: list("stage") } };
    }
    function toUrl(state) {
      const p = new URLSearchParams();
      if (state.q) p.set("q", state.q);
      for (const [k, v] of Object.entries(state.filters || {})) if (v?.length) p.set(k, v[0]);
      if (state.sort && state.sort !== "time-asc") p.set("sort", state.sort);
      return p;
    }
    return { norm, playersOf, statusGroup, matchesQuery, sortEntries, apply, options, parseUrl, toUrl, SORTS };
  })();


  return {
    planSchedule,
    parseScheduleTime,
    formatScheduleTime,
    planAutoSchedule,
    applyAutoSchedule,
    autoScheduleFingerprint,
    fillPlayoffReservations,
    schedulingWarnings,
    createReferee,validateRefereeAssignment,autoAssignReferees,
    parsePlayerCsv,
    allowedStatuses,
    preArchiveStatuses,
    archiveTournament,
    restoreTournament,
    applyTournamentStatus,
    categoryFormats,
    matchStatuses,
    matchResultTypes,
    fixedLeagueLimits,
    createId,
    createTournament,
    matchNumberOf,
    matchLabel,
    matchSearch,
    allTournamentMatches,
    assignMatchNumbers,
    matchHasScore,
    reconcileMatches,
    groupMatchLogicalKey,
    fixedMatchLogicalKey,
    playoffMatchLogicalKey,
    createCategory,
    createParticipant,
    createTeam,
    createCourt,
    validateGroupConfiguration,
    calculateQualifierCount,
    validatePlayoffQualifierCount,
    generateRoundRobin,
    validatePartialRoundRobinConfiguration,
    generatePartialRoundRobin,
    isFixedLeagueCategory,
    entrantIdsForCategory,
    planFixedLeagueSchedule,
    generateFixedLeagueSchedule,
    validateFixedLeagueSchedule,
    validateMatchGames,
    validateScoringConfig,
    scoringStages,
    defaultStageFormats,
    cloneScoring,
    stageForMatch,
    scoringForStage,
    scoringForMatch,
    classifyGameScore,
    compareRankCriteria,
    calculateStandings,
    getStandingsTieGroups,
    setManualTieResolution,
    isManualTieResolved,
    getLeagueResult,
    getFixedLeagueResult,
    getQualificationTie,
    scoringPolicyVersion,
    tieBreakerCriteria,
    defaultTieBreakers,
    legacyTieBreakers,
    isValidTieBreakerOrder,
    effectiveTieBreakers,
    tournamentTieBreakers,
    tieBreakerSource,
    categoryUsesTournamentTieBreakers,
    tournamentTieBreakerFollowers,
    applyTournamentTieBreakers,
    effectiveMatchPoints,
    headToHeadComparison,
    getMatchResult,
    generatePlayoffBracket,
    resolvePlayoffParticipant,
    getPlayoffWinner,
    getPlayoffDependents,
    clearPlayoffDependents,
    findCourtConflicts,
    createStore
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = TournamentModel;
