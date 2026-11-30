const TournamentModel = (() => {
  const allowedStatuses = ["draft", "published", "completed", "archived"];

  function createId(prefix) {
    if (window.crypto && window.crypto.randomUUID) {
      return `${prefix}_${window.crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }

  function createTournament(input = {}) {
    return {
      id: input.id || createId("tournament"),
      name: String(input.name || "").trim(),
      startDate: input.startDate || "",
      endDate: input.endDate || "",
      description: String(input.description || "").trim(),
      status: allowedStatuses.includes(input.status) ? input.status : "draft",
      courts: input.courts && typeof input.courts === "object"
        ? input.courts
        : {},
      categories: {}
    };
  }

  function createCategory(input = {}) {
    return {
      id: input.id || createId("category"),
      name: String(input.name || "").trim(),
      type: input.type === "singles" ? "singles" : "doubles",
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
        drawPoints: 0,
        tieBreakers: defaultTieBreakers()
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
      name: String(input.name || "").trim()
    };
  }

  function createTeam(input = {}) {
    return {
      id: input.id || createId("team"),
      name: String(input.name || "").trim(),
      playerIds: Array.isArray(input.playerIds) ? input.playerIds.slice(0, 2) : []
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

  function calculateStandings(category, group) {
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    const entrantIds = group ? group.entrantIds : Object.keys(entrants);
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

    Object.values(category.matches || {}).forEach((match) => {
      const first = byId[match.t1];
      const second = byId[match.t2];
      if ((group && match.groupId !== group.id) || !first || !second) return;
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
        first.points += scoring.winPoints;
        second.points += scoring.lossPoints;
      } else if (result.winnerIndex === 1) {
        second.wins += 1;
        first.losses += 1;
        second.points += scoring.winPoints;
        first.points += scoring.lossPoints;
      } else {
        first.draws += 1;
        second.draws += 1;
        first.points += scoring.drawPoints;
        second.points += scoring.drawPoints;
      }
    });

    stats.forEach((entry) => {
      entry.pointDifference = entry.pointsFor - entry.pointsAgainst;
      entry.gameDifference = entry.gamesWon - entry.gamesLost;
      entry.matchPoints = entry.points;
      entry.totalPointsScored = entry.pointsFor;
      entry.totalPointsConceded = entry.pointsAgainst;
    });
    const standings = stats.sort((left, right) =>
      compareRankCriteria(left, right, scoring) || left.name.localeCompare(right.name)
    );
    return applyTieResolutions(category, group, standings);
  }

  function getTieResolutionSignature(category, group) {
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    const entrantIds = group ? group.entrantIds.slice() : Object.keys(entrants || {});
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

  function applyTieResolutions(category, group, standings) {
    const scoring = category.scoring || { winPoints: 2, drawPoints: 0, lossPoints: 0 };
    let start = 0;
    while (start < standings.length) {
      let end = start + 1;
      while (end < standings.length
          && compareRankCriteria(standings[start], standings[end], scoring) === 0) {
        end += 1;
      }
      if (end - start > 1) {
        const tiedEntries = standings.slice(start, end);
        const resolution = getTieResolution(category, group, tiedEntries.map((entry) => entry.id));
        if (resolution) {
          const positions = new Map(resolution.order.map((id, index) => [id, index]));
          tiedEntries.sort((left, right) => positions.get(left.id) - positions.get(right.id));
          standings.splice(start, tiedEntries.length, ...tiedEntries);
        }
      }
      start = end;
    }
    return standings;
  }

  function getStandingsTieGroups(category, group) {
    const standings = calculateStandings(category, group);
    const scoring = category.scoring || { winPoints: 2, drawPoints: 0, lossPoints: 0 };
    const ties = [];
    let start = 0;
    while (start < standings.length) {
      let end = start + 1;
      while (end < standings.length
          && compareRankCriteria(standings[start], standings[end], scoring) === 0) {
        end += 1;
      }
      if (end - start > 1) {
        const entries = standings.slice(start, end);
        const entrantIds = entries.map((entry) => entry.id);
        const resolution = getTieResolution(category, group, entrantIds);
        ties.push({
          entries,
          entrantIds,
          order: resolution ? resolution.order.slice() : entrantIds,
          resolved: Boolean(resolution)
        });
      }
      start = end;
    }
    return ties;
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

  function getLeagueResult(category) {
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
      const result = getMatchResult(match, category.scoring);
      return result.valid && (result.winnerIndex !== null || result.isDraw);
    });
    if (!allMatchesComplete) return { status: "incomplete", championId: null };

    const standings = calculateStandings(category);
    if (standings.length > 1
        && compareRankCriteria(standings[0], standings[1], category.scoring) === 0
        && !isManualTieResolved(category, null, standings[0].id, standings[1].id)) {
      return { status: "tied", championId: null, standings };
    }
    return { status: "complete", championId: standings[0].id, standings };
  }

  function defaultTieBreakers() {
    return ["matchPoints", "matchWins", "gameDifference", "pointDifference", "pointsScored"];
  }

  function compareRankCriteria(left, right, scoring) {
    const values = {
      matchPoints: (entry) => entry.matchPoints,
      matchWins: (entry) => entry.wins,
      gameDifference: (entry) => entry.gameDifference,
      pointDifference: (entry) => entry.pointDifference,
      pointsScored: (entry) => entry.totalPointsScored
    };
    const tieBreakers = scoring.tieBreakers || defaultTieBreakers();
    for (const key of tieBreakers) {
      const difference = values[key](right) - values[key](left);
      if (difference) return difference;
    }
    return 0;
  }

  function getMatchResult(match, scoring) {
    return match.legacySingleGame
      ? getLegacySingleGameResult(match, scoring)
      : validateMatchGames(match.games || [], scoring);
  }

  function validateMatchGames(games, scoring) {
    const configError = validateScoringConfig(scoring);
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
      const difference = Math.abs(score1 - score2);
      let gameWinner = null;
      if (difference > 0 && Math.max(score1, score2) >= scoring.gamePointsToWin
          && difference >= scoring.winningMargin) {
        gameWinner = score1 > score2 ? 0 : 1;
      } else if (scoring.maxPoints !== null && Math.max(score1, score2) === scoring.maxPoints) {
        if (difference === 0) {
          return { valid: false, error: "A game cannot end tied at the maximum-point cap." };
        }
        gameWinner = score1 > score2 ? 0 : 1;
      }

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
    const tieBreakers = scoring.tieBreakers || defaultTieBreakers();
    const validTieBreakers = new Set(defaultTieBreakers());
    if (!Array.isArray(tieBreakers) || tieBreakers.length !== validTieBreakers.size
        || new Set(tieBreakers).size !== validTieBreakers.size
        || tieBreakers.some((key) => !validTieBreakers.has(key))) {
      return "Choose each supported tie-break rule exactly once.";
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
      return { format, qualifierIds: qualifierIds.slice(), scoring: scoring ? { ...scoring } : null, matches, championId: null };
    }
    const requiredQualifiers = {
      semifinal: 4,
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
    return { format, qualifierIds: qualifierIds.slice(), scoring: scoring ? { ...scoring } : null, matches, championId: null };
  }

  function createPlayoffMatch(id, round, title, t1, t2) {
    return { id, round, title, t1, t2, games: [], time: "", court: "" };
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
      : validateMatchGames(source.games || [], playoffs.scoring || defaultScoring());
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
      drawPoints: 0,
      lossPoints: 0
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

  function findCourtConflicts(store) {
    if (!store || !isRecord(store.tournaments)) return [];
    const conflicts = [];
    Object.values(store.tournaments).forEach((tournament) => {
      const matches = [];
      Object.values(tournament.categories || {}).forEach((category) => {
        matches.push(...[
          ...Object.values(category.matches || {}),
          ...Object.values(category.playoffs?.matches || {})
        ].map((match) => ({ match, categoryId: category.id })));
      });
      matches.forEach((entry, index) => {
        const match = entry.match;
        const courtId = match.courtId;
        if (!courtId || !match.time) return;
        const firstRange = parseTimeRange(match.time);
        if (!firstRange) return;
        matches.slice(index + 1).forEach((otherEntry) => {
          const other = otherEntry.match;
          if (other.courtId !== courtId || !other.time) return;
          const secondRange = parseTimeRange(other.time);
          if (!secondRange) return;
          if (firstRange.start <= secondRange.end && secondRange.start <= firstRange.end) {
            const court = tournament.courts?.[courtId];
            conflicts.push({
              courtId,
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

  return {
    allowedStatuses,
    createId,
    createTournament,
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
    validateMatchGames,
    validateScoringConfig,
    compareRankCriteria,
    calculateStandings,
    getStandingsTieGroups,
    setManualTieResolution,
    isManualTieResolved,
    getLeagueResult,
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
