const TournamentStorage = ((TournamentModel) => {
  const storageKey = "badmintonTournamentManagerV2";
  const recoveryKey = `${storageKey}:recovery`;
  const preMigrationBackupKey = `${storageKey}:pre-migration-backup`;
  const schemaVersion = 2;
  const applicationVersion = "2";
  const backupFormat = "badminton-tournament-manager-v2";
  const tournamentStatuses = new Set(["draft", "published", "completed", "archived"]);
  const preArchiveStatuses = new Set(["draft", "published", "completed"]);
  const categoryTypes = new Set(["doubles", "singles"]);
  const roundRobinTypes = new Set(["single", "double", "partial"]);
  const playoffFormats = new Set(["single-elimination", "semifinal", "quarterfinal", "top-4", "semifinal-third-place"]);
  const categoryFormats = new Set(["group-round-robin", "single-league-fixed-matches"]);
  const matchStatuses = new Set(["scheduled", "in-progress", "suspended", "completed", "cancelled"]);
  const matchResultTypes = new Set(["win", "draw", "no-result", "walkover", "retirement", "disqualification"]);

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function hasOwn(record, key) {
    return Object.prototype.hasOwnProperty.call(record, key);
  }

  function requireRecord(value, path) {
    if (!isRecord(value)) throw new TypeError(`Invalid V2 data at ${path}; expected an object.`);
  }

  function requireString(value, path, allowEmpty = false) {
    if (typeof value !== "string" || (!allowEmpty && !value.trim())) {
      throw new TypeError(`Invalid V2 data at ${path}; expected ${allowEmpty ? "a string" : "a non-empty string"}.`);
    }
  }

  function requireInteger(value, path, minimum = 0) {
    if (!Number.isSafeInteger(value) || value < minimum) {
      throw new TypeError(`Invalid V2 data at ${path}; expected a whole number of at least ${minimum}.`);
    }
  }

  function validateEntityMap(map, path, validator) {
    requireRecord(map, path);
    Object.entries(map).forEach(([id, entity]) => validator(entity, `${path}.${id}`, id));
  }

  function validateCourts(courts, path) {
    if (courts === undefined) return;
    validateEntityMap(courts, path, (court, courtPath, id) => {
      requireRecord(court, courtPath);
      if (court.id !== id) throw new TypeError(`Invalid court ID at ${courtPath}.`);
      requireString(court.name, `${courtPath}.name`);
    });
  }

  function normalizeCourtAssignments(store) {
    if (!isRecord(store) || !isRecord(store.tournaments)) return store;
    Object.values(store.tournaments).forEach((tournament) => {
      if (!isRecord(tournament.courts)) tournament.courts = {};
      const courtNameToId = new Map(
        Object.values(tournament.courts).map((court) => [court.name.trim().toLowerCase(), court.id])
      );
      Object.values(tournament.categories || {}).forEach((category) => {
        const matches = [
          ...Object.values(category.matches || {}),
          ...Object.values(category.playoffs?.matches || {})
        ];
        matches.forEach((match) => {
          if (!match.courtId && typeof match.court === "string" && match.court.trim()) {
            const normalizedName = match.court.trim();
            let courtId = courtNameToId.get(normalizedName.toLowerCase());
            if (!courtId) {
              courtId = TournamentModel.createId("court");
              tournament.courts[courtId] = { id: courtId, name: normalizedName };
              courtNameToId.set(normalizedName.toLowerCase(), courtId);
            }
            match.courtId = courtId;
          }
          if (match.courtId) {
            const court = tournament.courts[match.courtId];
            if (court) match.court = court.name;
          }
        });
      });
    });
    return store;
  }

  function normalizeMatchNumbers(store) {
    if (!isRecord(store) || !isRecord(store.tournaments)) return store;
    Object.values(store.tournaments).forEach((tournament) => {
      if (isRecord(tournament) && isRecord(tournament.categories)) {
        TournamentModel.assignMatchNumbers(tournament, { backfill: true });
      }
    });
    return store;
  }

  function validateParticipant(participant, path, id) {
    requireRecord(participant, path);
    if (participant.id !== id) throw new TypeError(`Invalid participant ID at ${path}.`);
    requireString(participant.name, `${path}.name`);
  }

  function validateTeam(team, path, id, participants, usedPlayers) {
    requireRecord(team, path);
    if (team.id !== id) throw new TypeError(`Invalid team ID at ${path}.`);
    requireString(team.name, `${path}.name`);
    if (!Array.isArray(team.playerIds) || team.playerIds.length !== 2
        || new Set(team.playerIds).size !== 2) {
      throw new TypeError(`Invalid team players at ${path}.`);
    }

    team.playerIds.forEach((playerId) => {
      if (typeof playerId !== "string" || !hasOwn(participants, playerId)) {
        throw new TypeError(`Unknown team player at ${path}.`);
      }
      if (usedPlayers.has(playerId)) throw new TypeError(`Player belongs to multiple teams at ${path}.`);
      usedPlayers.add(playerId);
    });
  }

  function validateGroup(group, path, id, entrants, assignedEntrants) {
    requireRecord(group, path);
    if (group.id !== id) throw new TypeError(`Invalid group ID at ${path}.`);
    requireString(group.name, `${path}.name`);
    if (!Array.isArray(group.entrantIds) || new Set(group.entrantIds).size !== group.entrantIds.length) {
      throw new TypeError(`Invalid group entrants at ${path}.`);
    }
    group.entrantIds.forEach((entrantId) => {
      if (typeof entrantId !== "string" || !hasOwn(entrants, entrantId)) {
        throw new TypeError(`Unknown group entrant at ${path}.`);
      }
      if (assignedEntrants.has(entrantId)) throw new TypeError(`Entrant is assigned to multiple groups at ${path}.`);
      assignedEntrants.add(entrantId);
    });
  }

  function validateScoring(scoring, path) {
    requireRecord(scoring, path);
    if (!Array.isArray(scoring.tieBreakers)) {
      throw new TypeError(`Invalid scoring tie-break rules at ${path}.tieBreakers.`);
    }
    const error = TournamentModel.validateScoringConfig(scoring);
    if (error) throw new TypeError(`Invalid scoring configuration at ${path}: ${error}`);
  }

  function validateMatchNumber(match, path) {
    if (match.match_number !== undefined) requireInteger(match.match_number, `${path}.match_number`, 1);
    if (match.matchNumber !== undefined) requireInteger(match.matchNumber, `${path}.matchNumber`, 1);
  }

  // Optional auto-schedule settings. Absent (or null) means app
  // defaults; present fields must be in range, unknown fields are
  // kept for forward compatibility. Both the current field names
  // (matchDurationMinutes/minRestMinutes) and the short aliases are
  // accepted so older and newer saves validate alike.
  function validateScheduling(scheduling, path) {
    if (scheduling === undefined || scheduling === null) return;
    requireRecord(scheduling, path);
    const numericRanges = [
      [["duration", "matchDurationMinutes"], 1, 120],
      [["rest", "minRestMinutes", "restMinutes"], 0, 120],
      [["knockoutGap", "knockoutGapMinutes"], 0, 240],
      [["knockoutDuration", "knockoutDurationMinutes"], 1, 120]
    ];
    numericRanges.forEach(([fields, minimum, maximum]) => {
      fields.forEach((field) => {
        const value = scheduling[field];
        if (value !== undefined
            && (typeof value !== "number" || !Number.isFinite(value)
              || value < minimum || value > maximum)) {
          throw new TypeError(
            `Invalid scheduling value at ${path}.${field}; expected ${minimum}-${maximum}.`);
        }
      });
    });
    ["startTime", "hallEndTime"].forEach((field) => {
      const value = scheduling[field];
      if (value !== undefined && value !== ""
          && (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))) {
        throw new TypeError(`Invalid scheduling time at ${path}.${field}; expected HH:MM.`);
      }
    });
    if (scheduling.warningsEnabled !== undefined
        && typeof scheduling.warningsEnabled !== "boolean") {
      throw new TypeError(`Invalid scheduling warnings toggle at ${path}.warningsEnabled.`);
    }
    if (scheduling.playoffPlan !== undefined) {
      requireRecord(scheduling.playoffPlan, `${path}.playoffPlan`);
      Object.entries(scheduling.playoffPlan).forEach(([categoryId, plan]) => {
        const planPath = `${path}.playoffPlan.${categoryId}`;
        requireRecord(plan, planPath);
        if (plan.format !== undefined) requireString(plan.format, `${planPath}.format`);
        if (plan.qualifiers !== undefined
            && (!Number.isSafeInteger(plan.qualifiers)
              || plan.qualifiers < 2 || plan.qualifiers > 64)) {
          throw new TypeError(
            `Invalid playoff qualifiers at ${planPath}.qualifiers; expected 2-64.`);
        }
      });
    }
    if (scheduling.reservations !== undefined) {
      requireRecord(scheduling.reservations, `${path}.reservations`);
    }
  }

  function validateScheduleLocked(match, path) {
    if (match.scheduleLocked !== undefined && typeof match.scheduleLocked !== "boolean") {
      throw new TypeError(`Invalid schedule lock marker at ${path}.scheduleLocked.`);
    }
  }

  function validateGameScores(match, scoring, path) {
    if (!Array.isArray(match.games)) throw new TypeError(`Invalid game scores at ${path}.`);
    match.games.forEach((game, index) => {
      requireRecord(game, `${path}.games.${index}`);
      if (typeof game.s1 !== "string" && typeof game.s1 !== "number") {
        throw new TypeError(`Invalid first score at ${path}.games.${index}.`);
      }
      if (typeof game.s2 !== "string" && typeof game.s2 !== "number") {
        throw new TypeError(`Invalid second score at ${path}.games.${index}.`);
      }
    });
    if (match.legacySingleGame !== true) {
      const result = TournamentModel.validateMatchGames(match.games, TournamentModel.scoringForMatch(match, scoring));
      if (!result.valid) throw new TypeError(`Invalid score at ${path}: ${result.error}`);
    } else if (match.games.length !== 1
        || !TournamentModel.getMatchResult(match, scoring).valid) {
      throw new TypeError(`Invalid legacy score at ${path}.`);
    }
    if (match.status !== undefined && match.status !== null) {
      if (!matchStatuses.has(match.status)) {
        throw new TypeError(`Invalid match status at ${path}.status.`);
      }
      if (match.resultType !== undefined && match.resultType !== null
          && !matchResultTypes.has(match.resultType)) {
        throw new TypeError(`Invalid match result type at ${path}.resultType.`);
      }
      if (match.officialScore !== undefined && typeof match.officialScore !== "boolean") {
        throw new TypeError(`Invalid official-score marker at ${path}.officialScore.`);
      }
      const statusResult = TournamentModel.getMatchResult(match, scoring);
      if (!statusResult.valid) {
        throw new TypeError(`Invalid match status/result at ${path}: ${statusResult.error}`);
      }
      if (match.status === "completed" && match.resultType === "draw"
          && match.officialScore !== true && match.games.length
          && match.games.some((game) => String(game.s1 ?? "").trim() || String(game.s2 ?? "").trim())
          && match.retainedPartialScore !== true) {
        // Administrative draws may retain a partial score only when explicitly
        // marked as retained; otherwise games would look like an official score.
        throw new TypeError(`Administrative draw has an unmarked score at ${path}.`);
      }
    } else if (match.resultType !== undefined && match.resultType !== null) {
      throw new TypeError(`Match result type requires a status at ${path}.`);
    }
    if (match.legacySingleGame !== undefined && typeof match.legacySingleGame !== "boolean") {
      throw new TypeError(`Invalid legacy score marker at ${path}.`);
    }
  }

  function validateGroupMatches(matches, path, groups, entrants, scoring, fixtures, category) {
    const pairings = new Set();
    validateEntityMap(matches, path, (match, matchPath, id) => {
      requireRecord(match, matchPath);
      if (match.id !== id) throw new TypeError(`Invalid match ID at ${matchPath}.`);
      const fixedLeague = category?.format === "single-league-fixed-matches";
      if (fixedLeague) {
        if (match.groupId !== "league") {
          throw new TypeError(`Fixed-Match League match must use the league scope at ${matchPath}.`);
        }
      } else if (typeof match.groupId !== "string" || !hasOwn(groups, match.groupId)) {
        throw new TypeError(`Unknown match group at ${matchPath}.`);
      }
      if (typeof match.t1 !== "string" || typeof match.t2 !== "string"
          || !hasOwn(entrants, match.t1) || !hasOwn(entrants, match.t2) || match.t1 === match.t2) {
        throw new TypeError(`Invalid match participants at ${matchPath}.`);
      }
      if (fixedLeague) {
        const leagueEntrants = category.fixedLeague?.entrantIds || [];
        if (!leagueEntrants.includes(match.t1) || !leagueEntrants.includes(match.t2)) {
          throw new TypeError(`Match participants do not belong to the Fixed-Match League at ${matchPath}.`);
        }
      } else {
        const group = groups[match.groupId];
        if (!group.entrantIds.includes(match.t1) || !group.entrantIds.includes(match.t2)) {
          throw new TypeError(`Match participants do not belong to its group at ${matchPath}.`);
        }
      }
      validateMatchNumber(match, matchPath);
      requireInteger(match.leg, `${matchPath}.leg`, 1);
      requireInteger(match.round, `${matchPath}.round`, 1);
      if (match.time !== undefined) requireString(match.time, `${matchPath}.time`, true);
      if (match.court !== undefined) requireString(match.court, `${matchPath}.court`, true);
      if (match.courtId !== undefined) requireString(match.courtId, `${matchPath}.courtId`, true);
      validateScheduleLocked(match, matchPath);
      validateGameScores(match, scoring, matchPath);
      const pair = [match.t1, match.t2].sort();
      const fixtureType = fixtures?.groups?.[match.groupId]?.roundRobinType || fixtures?.roundRobinType;
      if (!fixedLeague) {
        const pairingKey = fixtureType === "partial"
          ? JSON.stringify([match.groupId, pair[0], pair[1]])
          : JSON.stringify([match.groupId, match.leg, pair[0], pair[1]]);
        if (pairings.has(pairingKey)) throw new TypeError(`Duplicate fixture at ${matchPath}.`);
        pairings.add(pairingKey);
      }
    });
  }

  function validatePartialFixtureCounts(fixtures, matches, groups, path) {
    if (!fixtures || !isRecord(fixtures.groups)) return;
    Object.entries(fixtures.groups).forEach(([groupId, fixtureGroup]) => {
      const format = fixtureGroup.roundRobinType || fixtures.roundRobinType;
      if (format !== "partial") return;
      const group = groups[groupId];
      const playedCounts = new Map(group.entrantIds.map((entrantId) => [entrantId, 0]));
      Object.values(matches).filter((match) => match.groupId === groupId).forEach((match) => {
        if (playedCounts.has(match.t1)) playedCounts.set(match.t1, playedCounts.get(match.t1) + 1);
        if (playedCounts.has(match.t2)) playedCounts.set(match.t2, playedCounts.get(match.t2) + 1);
      });
      if (Array.from(playedCounts.values()).some((count) => count !== fixtureGroup.matchesPerTeam)) {
        throw new TypeError(`Partial fixtures do not match the configured games per team at ${path}.groups.${groupId}.`);
      }
    });
  }

  function validateFixtures(fixtures, path, groups, category) {
    requireRecord(fixtures, path);
    if (Object.keys(fixtures).length === 0) return;
    if (category?.format === "single-league-fixed-matches") {
      if (fixtures.type !== "single-league-fixed-matches") {
        throw new TypeError(`Invalid Fixed-Match League fixture configuration at ${path}.`);
      }
      requireInteger(fixtures.rounds, `${path}.rounds`, 1);
      if (fixtures.rounds > TournamentModel.fixedLeagueLimits.maxRounds) {
        throw new TypeError(`Fixed-Match League rounds exceed the safety limit at ${path}.rounds.`);
      }
      if (!Array.isArray(fixtures.byes)) {
        throw new TypeError(`Invalid Fixed-Match League byes at ${path}.byes.`);
      }
      const leagueEntrants = category.fixedLeague?.entrantIds || [];
      fixtures.byes.forEach((bye, index) => {
        const byePath = `${path}.byes.${index}`;
        requireRecord(bye, byePath);
        requireInteger(bye.round, `${byePath}.round`, 1);
        if (typeof bye.entrantId !== "string" || !leagueEntrants.includes(bye.entrantId)) {
          throw new TypeError(`Invalid Fixed-Match League bye entrant at ${byePath}.`);
        }
      });
      return;
    }
    if (fixtures.type !== "round-robin" || !roundRobinTypes.has(fixtures.roundRobinType)) {
      throw new TypeError(`Invalid fixture configuration at ${path}.`);
    }
    requireRecord(fixtures.groups, `${path}.groups`);
    Object.entries(fixtures.groups).forEach(([groupId, fixtureGroup]) => {
      if (!hasOwn(groups, groupId)) throw new TypeError(`Unknown fixture group at ${path}.groups.${groupId}.`);
      requireRecord(fixtureGroup, `${path}.groups.${groupId}`);
      requireInteger(fixtureGroup.rounds, `${path}.groups.${groupId}.rounds`);
      if (fixtureGroup.roundRobinType !== undefined
          && !roundRobinTypes.has(fixtureGroup.roundRobinType)) {
        throw new TypeError(`Invalid group fixture format at ${path}.groups.${groupId}.`);
      }
      const groupFormat = fixtureGroup.roundRobinType || fixtures.roundRobinType;
      if (groupFormat === "partial") {
        requireInteger(fixtureGroup.matchesPerTeam, `${path}.groups.${groupId}.matchesPerTeam`);
        const configurationError = TournamentModel.validatePartialRoundRobinConfiguration(
          groups[groupId].entrantIds.length,
          fixtureGroup.matchesPerTeam
        );
        if (configurationError) {
          throw new TypeError(`Invalid partial fixture configuration at ${path}.groups.${groupId}: ${configurationError}`);
        }
      }
      if (!Array.isArray(fixtureGroup.byes)) {
        throw new TypeError(`Invalid fixture byes at ${path}.groups.${groupId}.`);
      }
      fixtureGroup.byes.forEach((bye, index) => {
        const byePath = `${path}.groups.${groupId}.byes.${index}`;
        requireRecord(bye, byePath);
        requireInteger(bye.leg, `${byePath}.leg`, 1);
        requireInteger(bye.round, `${byePath}.round`, 1);
        if (typeof bye.entrantId !== "string" || !groups[groupId].entrantIds.includes(bye.entrantId)) {
          throw new TypeError(`Invalid bye entrant at ${byePath}.`);
        }
      });
    });
  }

  function validatePlayoffParticipant(participant, path, entrants, matches) {
    if (participant === null) return;
    if (typeof participant === "string") {
      if (!hasOwn(entrants, participant)) throw new TypeError(`Unknown playoff entrant at ${path}.`);
      return;
    }
    requireRecord(participant, path);
    if (typeof participant.sourceMatchId !== "string"
        || !hasOwn(matches, participant.sourceMatchId)
        || !["winner", "loser"].includes(participant.outcome)) {
      throw new TypeError(`Invalid playoff progression reference at ${path}.`);
    }
  }

  function validatePlayoffs(playoffs, path, entrants, categoryScoring) {
    requireRecord(playoffs, path);
    const playoffKeys = Object.keys(playoffs);
    if (playoffKeys.length === 0
        || (playoffKeys.length === 1 && playoffKeys[0] === "matches"
          && isRecord(playoffs.matches) && Object.keys(playoffs.matches).length === 0)) return;
    if (!playoffFormats.has(playoffs.format)) throw new TypeError(`Invalid playoff format at ${path}.`);
    if (!Array.isArray(playoffs.qualifierIds)
        || new Set(playoffs.qualifierIds).size !== playoffs.qualifierIds.length
        || playoffs.qualifierIds.some((id) => typeof id !== "string" || !hasOwn(entrants, id))) {
      throw new TypeError(`Invalid playoff qualifiers at ${path}.`);
    }
    const requiredQualifiers = { semifinal: 4, quarterfinal: 8, "top-4": 4, "semifinal-third-place": 4 }[playoffs.format];
    if (requiredQualifiers !== undefined && playoffs.qualifierIds.length !== requiredQualifiers) {
      throw new TypeError(`Invalid playoff qualifier count at ${path}.`);
    }
    if (playoffs.format !== "top-4" && playoffs.qualifierIds.length < 2) {
      throw new TypeError(`At least two playoff qualifiers are required at ${path}.`);
    }
    const playoffScoring = playoffs.scoring === undefined ? categoryScoring : playoffs.scoring;
    validateScoring(playoffScoring, `${path}.scoring`);
    validateEntityMap(playoffs.matches, `${path}.matches`, (match, matchPath, id) => {
      requireRecord(match, matchPath);
      if (match.id !== id) throw new TypeError(`Invalid playoff match ID at ${matchPath}.`);
      validateMatchNumber(match, matchPath);
      requireInteger(match.round, `${matchPath}.round`, 1);
      requireString(match.title, `${matchPath}.title`);
      if (match.time !== undefined) requireString(match.time, `${matchPath}.time`, true);
      if (match.court !== undefined) requireString(match.court, `${matchPath}.court`, true);
      if (match.courtId !== undefined) requireString(match.courtId, `${matchPath}.courtId`, true);
      validateScheduleLocked(match, matchPath);
      if (!Array.isArray(match.games)) throw new TypeError(`Invalid playoff games at ${matchPath}.`);
      validatePlayoffParticipant(match.t1, `${matchPath}.t1`, entrants, playoffs.matches);
      validatePlayoffParticipant(match.t2, `${matchPath}.t2`, entrants, playoffs.matches);
      validateGameScores(match, playoffScoring, matchPath);
    });
    Object.values(playoffs.matches).forEach((match) => {
      [match.t1, match.t2].forEach((participant) => {
        if (participant && typeof participant === "object"
            && playoffs.matches[participant.sourceMatchId].round >= match.round) {
          throw new TypeError(`Playoff results must progress to a later round at ${path}.matches.${match.id}.`);
        }
      });
    });
    if (playoffs.championId !== null && playoffs.championId !== undefined
        && !hasOwn(entrants, playoffs.championId)) {
      throw new TypeError(`Invalid playoff champion at ${path}.`);
    }
  }

  function validateTieResolutions(resolutions, path, groups, entrants) {
    if (resolutions === undefined) return;
    requireRecord(resolutions, path);
    Object.entries(resolutions).forEach(([scope, scopeResolutions]) => {
      if (scope !== "league" && !hasOwn(groups, scope)) {
        throw new TypeError(`Unknown tie resolution scope at ${path}.${scope}.`);
      }
      requireRecord(scopeResolutions, `${path}.${scope}`);
      Object.entries(scopeResolutions).forEach(([tieKey, resolution]) => {
        requireRecord(resolution, `${path}.${scope}.${tieKey}`);
        requireString(resolution.signature, `${path}.${scope}.${tieKey}.signature`);
        if (!Array.isArray(resolution.order)
            || new Set(resolution.order).size !== resolution.order.length
            || resolution.order.some((id) => typeof id !== "string" || !hasOwn(entrants, id))) {
          throw new TypeError(`Invalid manual tie order at ${path}.${scope}.${tieKey}.`);
        }
        let tieEntrants;
        try {
          tieEntrants = JSON.parse(tieKey);
        } catch (error) {
          throw new TypeError(`Invalid manual tie key at ${path}.${scope}.${tieKey}.`);
        }
        if (!Array.isArray(tieEntrants)
            || tieEntrants.length !== resolution.order.length
            || new Set(tieEntrants).size !== tieEntrants.length
            || tieEntrants.some((id) => !resolution.order.includes(id))) {
          throw new TypeError(`Manual tie key does not match its order at ${path}.${scope}.${tieKey}.`);
        }
      });
    });
  }


  function validateFixedLeague(category, path, entrants) {
    const format = category.format === undefined ? "group-round-robin" : category.format;
    if (!categoryFormats.has(format)) {
      throw new TypeError(`Invalid category format at ${path}.format.`);
    }
    if (category.cancelledResolutionConfirmed !== undefined
        && typeof category.cancelledResolutionConfirmed !== "boolean") {
      throw new TypeError(`Invalid cancelled-match confirmation at ${path}.`);
    }
    if (format !== "single-league-fixed-matches") {
      if (category.fixedLeague !== undefined && category.fixedLeague !== null) {
        throw new TypeError(`Fixed-Match League settings require the fixed format at ${path}.fixedLeague.`);
      }
      return;
    }
    if (Object.keys(category.groups || {}).length) {
      throw new TypeError(`Fixed-Match League categories cannot contain separate groups at ${path}.groups.`);
    }
    requireRecord(category.fixedLeague, `${path}.fixedLeague`);
    const fixed = category.fixedLeague;
    requireInteger(fixed.matchesPerEntrant, `${path}.fixedLeague.matchesPerEntrant`,
      TournamentModel.fixedLeagueLimits.minMatchesPerEntrant);
    if (fixed.matchesPerEntrant > TournamentModel.fixedLeagueLimits.maxMatchesPerEntrant) {
      throw new TypeError(`Matches per entrant exceeds the safety limit at ${path}.fixedLeague.`);
    }
    if (!Array.isArray(fixed.entrantIds)
        || new Set(fixed.entrantIds).size !== fixed.entrantIds.length
        || fixed.entrantIds.some((id) => typeof id !== "string" || !hasOwn(entrants, id))) {
      throw new TypeError(`Invalid Fixed-Match League entrants at ${path}.fixedLeague.entrantIds.`);
    }
    if (fixed.entrantIds.length > TournamentModel.fixedLeagueLimits.maxEntrants) {
      throw new TypeError(`Fixed-Match League entrant count exceeds the safety limit at ${path}.fixedLeague.`);
    }
    requireRecord(fixed.targetDegrees, `${path}.fixedLeague.targetDegrees`);
    const targetIds = Object.keys(fixed.targetDegrees).sort();
    const entrantIds = fixed.entrantIds.slice().sort();
    if (JSON.stringify(targetIds) !== JSON.stringify(entrantIds)) {
      throw new TypeError(`Fixed-Match League target degrees must match its entrants at ${path}.fixedLeague.`);
    }
    const degrees = fixed.entrantIds.map((id) => fixed.targetDegrees[id]);
    degrees.forEach((degree, index) => {
      requireInteger(degree, `${path}.fixedLeague.targetDegrees.${fixed.entrantIds[index]}`);
      if (Math.abs(degree - fixed.matchesPerEntrant) > 1) {
        throw new TypeError(`Fixed-Match League target degrees must differ by at most one from the request at ${path}.fixedLeague.`);
      }
    });
    if (degrees.length && Math.max(...degrees) - Math.min(...degrees) > 1) {
      throw new TypeError(`Fixed-Match League target degrees are not fairly distributed at ${path}.fixedLeague.`);
    }
    const adjustmentRequired = (fixed.entrantIds.length * fixed.matchesPerEntrant) % 2 === 1;
    if (fixed.entrantIds.length && adjustmentRequired) {
      const adjustment = fixed.adjustment;
      if (!isRecord(adjustment) || adjustment.confirmed !== true
          || !["one-fewer", "one-extra"].includes(adjustment.mode)
          || !fixed.entrantIds.includes(adjustment.entrantId)) {
        throw new TypeError(`Fixed-Match League adjustment confirmation is required at ${path}.fixedLeague.adjustment.`);
      }
      const expected = fixed.matchesPerEntrant + (adjustment.mode === "one-extra" ? 1 : -1);
      if (fixed.targetDegrees[adjustment.entrantId] !== expected
          || fixed.entrantIds.some((id) => id !== adjustment.entrantId
            && fixed.targetDegrees[id] !== fixed.matchesPerEntrant)) {
        throw new TypeError(`Fixed-Match League adjustment does not match target degrees at ${path}.fixedLeague.`);
      }
    } else if (fixed.adjustment !== undefined && fixed.adjustment !== null) {
      throw new TypeError(`Fixed-Match League adjustment is not required at ${path}.fixedLeague.adjustment.`);
    }
    if (typeof fixed.cancelledResolutionConfirmed !== "boolean") {
      throw new TypeError(`Invalid cancelled-match confirmation at ${path}.fixedLeague.`);
    }
    if (fixed.generation !== null && fixed.generation !== undefined) {
      requireRecord(fixed.generation, `${path}.fixedLeague.generation`);
      ["seed", "fixtureCount", "rounds", "repeatCount", "completedEntrantByes",
        "repeatLowerBound", "roundLowerBound", "searchNodesUsed", "searchBudget"]
        .forEach((field) => {
          if (fixed.generation[field] !== undefined) {
            requireInteger(fixed.generation[field], `${path}.fixedLeague.generation.${field}`);
          }
        });
      ["minimumRematchesProven", "minimumRoundsProven", "budgetExhausted"].forEach((field) => {
        if (fixed.generation[field] !== undefined
            && typeof fixed.generation[field] !== "boolean") {
          throw new TypeError(`Invalid generation metadata at ${path}.fixedLeague.generation.${field}.`);
        }
      });
      if (fixed.generation.byeCounts !== undefined) {
        requireRecord(fixed.generation.byeCounts, `${path}.fixedLeague.generation.byeCounts`);
        Object.entries(fixed.generation.byeCounts).forEach(([id, count]) => {
          if (!fixed.entrantIds.includes(id)) {
            throw new TypeError(`Unknown bye-count entrant at ${path}.fixedLeague.generation.byeCounts.`);
          }
          requireInteger(count, `${path}.fixedLeague.generation.byeCounts.${id}`);
        });
      }
    }
    const matches = Object.values(category.matches || {});
    if (matches.length) {
      if (!fixed.entrantIds.length || !fixed.generation) {
        throw new TypeError(`Fixed-Match League fixtures require entrants and generation metadata at ${path}.`);
      }
      const validation = TournamentModel.validateFixedLeagueSchedule(
        fixed.entrantIds,
        fixed.targetDegrees,
        matches
      );
      if (!validation.valid) {
        throw new TypeError(`Invalid Fixed-Match League schedule at ${path}: ${validation.errors.join(" ")}`);
      }
      if (category.fixtures?.type !== "single-league-fixed-matches") {
        throw new TypeError(`Fixed-Match League fixture metadata is required at ${path}.fixtures.`);
      }
    }
  }

  function validateCategory(category, path, id) {
    requireRecord(category, path);
    if (category.id !== id || !categoryTypes.has(category.type)) {
      throw new TypeError(`Invalid category record at ${path}.`);
    }
    requireString(category.name, `${path}.name`);
    if (category.locked !== undefined && typeof category.locked !== "boolean") {
      throw new TypeError(`Invalid category lock at ${path}.`);
    }
    validateEntityMap(category.participants, `${path}.participants`, validateParticipant);
    validateEntityMap(category.teams, `${path}.teams`, (team, teamPath, teamId) =>
      validateTeam(team, teamPath, teamId, category.participants, new Set())
    );
    const usedPlayers = new Set();
    Object.values(category.teams).forEach((team) => {
      team.playerIds.forEach((playerId) => {
        if (usedPlayers.has(playerId)) throw new TypeError(`A player belongs to multiple teams at ${path}.teams.`);
        usedPlayers.add(playerId);
      });
    });
    if (category.type === "singles" && Object.keys(category.teams).length) {
      throw new TypeError(`Singles category cannot contain doubles teams at ${path}.`);
    }
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    const assignedEntrants = new Set();
    validateEntityMap(category.groups, `${path}.groups`, (group, groupPath, groupId) =>
      validateGroup(group, groupPath, groupId, entrants, assignedEntrants)
    );
    requireRecord(category.groupConfig, `${path}.groupConfig`);
    requireInteger(category.groupConfig.groupCount, `${path}.groupConfig.groupCount`);
    if (category.groupConfig.groupSize !== undefined) {
      requireInteger(category.groupConfig.groupSize, `${path}.groupConfig.groupSize`, 1);
      if (Object.values(category.groups).some((group) => group.entrantIds.length > category.groupConfig.groupSize)) {
        throw new TypeError(`Group exceeds configured capacity at ${path}.groupConfig.groupSize.`);
      }
    }
    if (!["manual", "automatic"].includes(category.groupConfig.allocationMethod)
        || typeof category.groupConfig.approved !== "boolean") {
      throw new TypeError(`Invalid group configuration at ${path}.groupConfig.`);
    }
    if (category.groupConfig.roundRobinType !== undefined
        && !roundRobinTypes.has(category.groupConfig.roundRobinType)) {
      throw new TypeError(`Invalid group round-robin configuration at ${path}.groupConfig.`);
    }
    validateFixedLeague(category, path, entrants);
    validateFixtures(category.fixtures, `${path}.fixtures`, category.groups, category);
    validateScoring(category.scoring, `${path}.scoring`);
    validateGroupMatches(
      category.matches,
      `${path}.matches`,
      category.groups,
      entrants,
      category.scoring,
      category.fixtures,
      category
    );
    validatePartialFixtureCounts(category.fixtures, category.matches, category.groups, `${path}.fixtures`);
    requireRecord(category.qualification, `${path}.qualification`);
    requireInteger(category.qualification.qualifyingPositions, `${path}.qualification.qualifyingPositions`, 1);
    if (typeof category.playoffFormat !== "string"
        || (category.playoffFormat !== "none" && !playoffFormats.has(category.playoffFormat))) {
      throw new TypeError(`Invalid playoff format setting at ${path}.playoffFormat.`);
    }
    validatePlayoffs(category.playoffs, `${path}.playoffs`, entrants, category.scoring);
    if (category.champion !== null && category.champion !== undefined
        && !hasOwn(entrants, category.champion)) {
      throw new TypeError(`Invalid category champion at ${path}.champion.`);
    }
    validateTieResolutions(category.tieResolutions, `${path}.tieResolutions`, category.groups, entrants);
  }

  function validateStore(store) {
    requireRecord(store, "data");
    validateEntityMap(store.tournaments, "data.tournaments", (tournament, path, id) => {
      requireRecord(tournament, path);
      if (tournament.id !== id || !tournamentStatuses.has(tournament.status)) {
        throw new TypeError(`Invalid tournament record at ${path}.`);
      }
      if (tournament.preArchiveStatus !== undefined && tournament.preArchiveStatus !== null
          && !preArchiveStatuses.has(tournament.preArchiveStatus)) {
        throw new TypeError(`Invalid pre-archive status at ${path}.preArchiveStatus.`);
      }
      requireString(tournament.name, `${path}.name`);
      requireString(tournament.startDate, `${path}.startDate`, true);
      requireString(tournament.endDate, `${path}.endDate`, true);
      requireString(tournament.description, `${path}.description`, true);
      validateCourts(tournament.courts, `${path}.courts`);
      if (tournament.courts !== undefined) {
        Object.values(tournament.categories).forEach((category) => {
          Object.values(category.matches || {}).forEach((match) => {
            if (match.courtId && !hasOwn(tournament.courts, match.courtId)) {
              throw new TypeError(`Unknown court assignment at ${path}.categories.${category.id}.matches.${match.id}.`);
            }
          });
          Object.values(category.playoffs?.matches || {}).forEach((match) => {
            if (match.courtId && !hasOwn(tournament.courts, match.courtId)) {
              throw new TypeError(`Unknown court assignment at ${path}.categories.${category.id}.playoffs.matches.${match.id}.`);
            }
          });
        });
      }
      if (tournament.startDate && tournament.endDate && tournament.endDate < tournament.startDate) {
        throw new TypeError(`Tournament end date precedes its start date at ${path}.`);
      }
      if (tournament.nextMatchNumber !== undefined) {
        requireInteger(tournament.nextMatchNumber, `${path}.nextMatchNumber`, 1);
      }
      // Optional tournament tie-breaker default: absent means the
      // universal default order and stays absent through saves/imports.
      if (tournament.tieBreakers !== undefined
          && !TournamentModel.isValidTieBreakerOrder(tournament.tieBreakers)) {
        throw new TypeError(`Invalid tournament tie-breaker order at ${path}.tieBreakers.`);
      }
      validateScheduling(tournament.scheduling, `${path}.scheduling`);
      validateEntityMap(tournament.categories, `${path}.categories`, validateCategory);
      // A policy-v2 category following the tournament default (source
      // "tournament" or missing) must carry that default as its effective
      // order; category-owned orders may differ. Legacy v1 is exempt.
      Object.values(tournament.categories).forEach((category) => {
        if (TournamentModel.categoryUsesTournamentTieBreakers(category)
            && JSON.stringify(TournamentModel.effectiveTieBreakers(category.scoring))
              !== JSON.stringify(TournamentModel.tournamentTieBreakers(tournament))) {
          throw new TypeError(
            `Category ${category.id} follows the tournament tie-breaker default `
            + `but its effective order differs at ${path}.categories.${category.id}.scoring.tieBreakers.`);
        }
      });
      const seenNumbers = new Set();
      Object.values(tournament.categories).forEach((category) => {
        [...Object.values(category.matches || {}), ...Object.values(category.playoffs?.matches || {})]
          .forEach((match) => {
            const number = TournamentModel.matchNumberOf(match);
            if (number !== null) {
              if (seenNumbers.has(number)) {
                throw new TypeError(`Duplicate match number M${number} at ${path}.`);
              }
              seenNumbers.add(number);
            }
          });
      });
    });
    return store;
  }

  function migrateMatchScores(matches) {
    if (!isRecord(matches)) return;
    Object.entries(matches).forEach(([id, match]) => {
      if (!isRecord(match)) return;
      const hasLegacyScore = match.s1 !== "" && match.s1 != null
        && match.s2 !== "" && match.s2 != null;
      if (!Array.isArray(match.games) || (match.games.length === 0 && hasLegacyScore)) {
        match.games = hasLegacyScore
          ? [{ s1: String(match.s1), s2: String(match.s2) }]
          : [];
        if (hasLegacyScore) match.legacySingleGame = true;
      }
      if (match.groupId) {
        match.id = match.id || id;
        match.leg = match.leg || 1;
        match.round = match.round || 1;
        match.time = match.time || "";
        match.court = match.court || "";
      }
      delete match.s1;
      delete match.s2;
    });
  }

  function migrateV1ToV2(data) {
    requireRecord(data, "data");
    requireRecord(data.tournaments, "data.tournaments");
    Object.values(data.tournaments).forEach((tournament) => {
      requireRecord(tournament.categories, "tournament.categories");
      if (tournament.startDate === undefined) tournament.startDate = "";
      if (tournament.endDate === undefined) tournament.endDate = "";
      if (tournament.description === undefined) tournament.description = "";
      if (tournament.courts === undefined) tournament.courts = {};
      Object.values(tournament.categories).forEach((category) => {
        requireRecord(category, "category");
        const scoring = category.scoring === undefined
          ? {}
          : isRecord(category.scoring) ? category.scoring : null;
        if (scoring) category.scoring = Object.assign({
          gamePointsToWin: 21,
          gamesPerMatch: 1,
          winningMargin: 0,
          maxPoints: null,
          winPoints: 2,
          drawPoints: 0,
          lossPoints: 0,
          tieBreakers: ["matchPoints", "matchWins", "gameDifference", "pointDifference", "pointsScored"]
        }, scoring);
        if (category.format === undefined) category.format = "group-round-robin";
        if (category.fixedLeague === undefined) category.fixedLeague = null;
        if (category.cancelledResolutionConfirmed === undefined) {
          category.cancelledResolutionConfirmed = false;
        }
        if (category.locked === undefined) category.locked = false;
        if (category.participants === undefined) category.participants = {};
        if (category.teams === undefined) category.teams = {};
        if (category.groups === undefined) category.groups = {};
        if (category.fixtures === undefined) category.fixtures = {};
        if (category.matches === undefined) category.matches = {};
        if (category.groupConfig === undefined) category.groupConfig = {};
        if (isRecord(category.groupConfig)) category.groupConfig = Object.assign({
          groupCount: isRecord(category.groups) ? Object.keys(category.groups).length : 0,
          allocationMethod: "manual",
          approved: false
        }, category.groupConfig);
        if (category.qualification === undefined) category.qualification = {};
        if (isRecord(category.qualification)) {
          category.qualification = Object.assign({ qualifyingPositions: 2 }, category.qualification);
        }
        if (category.playoffFormat === undefined) category.playoffFormat = "none";
        if (category.champion === undefined) category.champion = null;
        if (category.tieResolutions === undefined) category.tieResolutions = {};
        migrateMatchScores(category.matches);
        if (category.playoffs === undefined) category.playoffs = {};
        if (isRecord(category.playoffs)) migrateMatchScores(category.playoffs.matches);
        if (isRecord(category.playoffs.matches) && category.playoffs.scoring === undefined) {
          category.playoffs.scoring = Object.assign({}, category.scoring);
        }
      });
    });
    return data;
  }

  function getStorage(storage) {
    return storage || window.localStorage;
  }

  function preserveRawValue(target, key, raw, reason) {
    const existing = target.getItem(key);
    if (existing) {
      try {
        if (JSON.parse(existing).raw === raw) return;
      } catch {
        // Replace an unreadable preservation record with the current raw value.
      }
    }
    target.setItem(key, JSON.stringify({
      preservedAt: new Date().toISOString(),
      reason,
      raw
    }));
  }

  function preserveRecoveryValue(target, raw, reason) {
    try {
      preserveRawValue(target, recoveryKey, raw, reason);
      return true;
    } catch {
      return false;
    }
  }

  function getPreservedRawValue(storage, key) {
    const preserved = getStorage(storage).getItem(key);
    if (preserved === null) return null;
    try {
      const parsed = JSON.parse(preserved);
      return typeof parsed.raw === "string" ? parsed.raw : preserved;
    } catch {
      return preserved;
    }
  }

  function getRecoveryData(storage) {
    return getPreservedRawValue(storage, recoveryKey);
  }

  function getPreMigrationBackup(storage) {
    return getPreservedRawValue(storage, preMigrationBackupKey);
  }

  function load(storage) {
    const target = getStorage(storage);
    const raw = target.getItem(storageKey);
    if (raw === null) return { tournaments: {} };

    let envelope;
    try {
      envelope = JSON.parse(raw);
    } catch (error) {
      preserveRecoveryValue(target, raw, "invalid-json");
      throw new Error("Saved V2 data is not valid JSON; the original data was preserved for recovery and left untouched.");
    }
    if (!isRecord(envelope)) {
      preserveRecoveryValue(target, raw, "unsupported-schema");
      throw new Error("Saved V2 data uses an unsupported schema version; the original data was preserved for recovery and left untouched.");
    }
    try {
      if (envelope.schemaVersion === 1) {
        const migrated = migrateV1ToV2(envelope.data);
        normalizeCourtAssignments(migrated); normalizeMatchNumbers(migrated);
        validateStore(migrated);
        preserveRawValue(target, preMigrationBackupKey, raw, "schema-v1-migration");
        save(migrated, target);
        return migrated;
      }
      if (envelope.schemaVersion !== schemaVersion) {
        throw new Error("Saved V2 data uses an unsupported schema version; the original data was preserved for recovery and left untouched.");
      }
      normalizeCourtAssignments(envelope.data); normalizeMatchNumbers(envelope.data);
      return validateStore(envelope.data);
    } catch (error) {
      preserveRecoveryValue(target, raw, "load-failed");
      throw error;
    }
  }

  function save(store, storage) {
    normalizeCourtAssignments(store);
    normalizeMatchNumbers(store);
    validateStore(store);
    const envelope = {
      schemaVersion,
      savedAt: new Date().toISOString(),
      data: store
    };
    getStorage(storage).setItem(storageKey, JSON.stringify(envelope));
    return envelope.savedAt;
  }

  function exportBackup(store, createdAt = new Date().toISOString()) {
    normalizeCourtAssignments(store);
    normalizeMatchNumbers(store);
    validateStore(store);
    const backup = {
      format: backupFormat,
      applicationVersion,
      schemaVersion,
      backupCreatedAt: createdAt,
      data: store
    };
    return `${JSON.stringify(backup, null, 2)}\n`;
  }

  function parseBackup(text) {
    let backup;
    try {
      backup = JSON.parse(text);
    } catch (error) {
      throw new Error("Backup file is not valid JSON.");
    }
    requireRecord(backup, "backup");
    if (backup.format !== backupFormat) throw new Error("File is not a Badminton Tournament Manager V2 backup.");
    requireString(backup.applicationVersion, "backup.applicationVersion");
    if (!Number.isInteger(backup.schemaVersion) || ![1, schemaVersion].includes(backup.schemaVersion)) {
      throw new Error(`Unsupported backup schema version: ${String(backup.schemaVersion)}.`);
    }
    requireString(backup.backupCreatedAt, "backup.backupCreatedAt");
    if (!Number.isFinite(Date.parse(backup.backupCreatedAt))) {
      throw new Error("Backup timestamp is invalid.");
    }
    const data = backup.schemaVersion === 1 ? migrateV1ToV2(backup.data) : backup.data;
    normalizeCourtAssignments(data);
    normalizeMatchNumbers(data);
    validateStore(data);
    return data;
  }

  return {
    storageKey,
    recoveryKey,
    preMigrationBackupKey,
    getRecoveryData,
    getPreMigrationBackup,
    schemaVersion,
    applicationVersion,
    backupFormat,
    validateStore,
    migrateV1ToV2,
    exportBackup,
    parseBackup,
    load,
    save
  };
})(typeof module !== "undefined" && module.exports ? require("./v2-model.js") : TournamentModel);

if (typeof module !== "undefined" && module.exports) module.exports = TournamentStorage;
