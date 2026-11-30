const TournamentCsv = (() => {
  const headers = [
    "record_type",
    "tournament_name",
    "tournament_status",
    "start_date",
    "end_date",
    "category_name",
    "category_type",
    "group_name",
    "rank",
    "entrant_1",
    "entrant_2",
    "match_label",
    "round",
    "leg",
    "match_status",
    "games",
    "points",
    "played",
    "wins",
    "draws",
    "losses",
    "match_points",
    "games_won",
    "games_lost",
    "game_difference",
    "points_for",
    "points_against",
    "point_difference",
    "champion",
    "court",
    "match_time"
  ];

  function csvCell(value) {
    let text = value == null ? "" : String(value);
    if (typeof value === "string" && /^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function categoryChampionId(category) {
    const playoffMatches = Object.values(category.playoffs?.matches || {});
    if (playoffMatches.length) {
      const finalMatch = playoffMatches.reduce((latest, match) =>
        !latest || match.round > latest.round ? match : latest, null
      );
      return TournamentModel.getPlayoffWinner(category.playoffs, finalMatch);
    }
    const result = TournamentModel.getLeagueResult(category);
    return result.status === "complete" ? result.championId : null;
  }

  function matchStatus(result) {
    if (!result.valid) return "Invalid score";
    if (result.winnerIndex !== null) return "Completed";
    if (result.isDraw) return "Draw";
    return result.enteredGamesCount ? "In progress" : "Scheduled";
  }

  function matchRow(type, match, firstName, secondName, label, category, groupName = "") {
    const result = TournamentModel.getMatchResult(match, category.scoring);
    return {
      record_type: type,
      category_name: category.name,
      category_type: category.type,
      group_name: groupName,
      entrant_1: firstName,
      entrant_2: secondName,
      match_label: label,
      round: match.round,
      leg: match.leg,
      match_status: matchStatus(result),
      games: (match.games || []).map((game) => `${game.s1 ?? ""}-${game.s2 ?? ""}`).join("; "),
      points: result.valid && result.enteredGamesCount ? result.pointsScored.join("-") : "",
      court: match.court,
      match_time: match.time
    };
  }

  function toCsv(tournament) {
    if (!tournament || typeof tournament.name !== "string" || !tournament.categories) {
      throw new TypeError("A valid tournament is required for CSV export.");
    }
    const rows = [];
    Object.values(tournament.categories).forEach((category) => {
      const entrants = category.type === "doubles" ? category.teams : category.participants;
      const entrantNames = Object.fromEntries(
        Object.values(entrants || {}).map((entrant) => [entrant.id, entrant.name])
      );
      const championId = categoryChampionId(category);
      const championName = entrantNames[championId] || "";
      rows.push({
        record_type: "category",
        category_name: category.name,
        category_type: category.type,
        champion: championName
      });

      const groupByEntrant = {};
      Object.values(category.groups || {}).forEach((group) => {
        group.entrantIds.forEach((entrantId) => {
          groupByEntrant[entrantId] = group.name;
        });
      });
      Object.values(entrants || {}).forEach((entrant) => {
        rows.push({
          record_type: "entrant",
          category_name: category.name,
          category_type: category.type,
          group_name: groupByEntrant[entrant.id] || "",
          entrant_1: entrant.name
        });
      });
      Object.values(category.groups || {}).forEach((group) => {
        TournamentModel.calculateStandings(category, group).forEach((entry, index) => {
          rows.push({
            record_type: "standing",
            category_name: category.name,
            category_type: category.type,
            group_name: group.name,
            rank: index + 1,
            entrant_1: entry.name,
            played: entry.played,
            wins: entry.wins,
            draws: entry.draws,
            losses: entry.losses,
            match_points: entry.matchPoints,
            games_won: entry.gamesWon,
            games_lost: entry.gamesLost,
            game_difference: entry.gameDifference,
            points_for: entry.pointsFor,
            points_against: entry.pointsAgainst,
            point_difference: entry.pointDifference
          });
        });
      });
      Object.values(category.matches || {}).forEach((match) => {
        const group = category.groups[match.groupId];
        const label = `Round ${match.round}${match.leg > 1 ? ` · Leg ${match.leg}` : ""}`;
        rows.push(matchRow(
          "group_match",
          match,
          entrantNames[match.t1],
          entrantNames[match.t2],
          label,
          category,
          group ? group.name : ""
        ));
      });
      Object.values(category.playoffs?.matches || {}).forEach((match) => {
        const firstId = TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t1);
        const secondId = TournamentModel.resolvePlayoffParticipant(category.playoffs, match.t2);
        rows.push(matchRow(
          "playoff_match",
          match,
          entrantNames[firstId],
          entrantNames[secondId],
          match.title,
          category
        ));
      });
    });

    const tournamentFields = {
      tournament_name: tournament.name,
      tournament_status: tournament.status,
      start_date: tournament.startDate,
      end_date: tournament.endDate
    };
    return `\uFEFF${[headers, ...rows.map((row) =>
      headers.map((header) => row[header] == null ? tournamentFields[header] : row[header])
    )]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n")}`;
  }

  function fileName(tournament) {
    const baseName = String(tournament && tournament.name || "tournament")
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/[. ]+$/g, "");
    return `${baseName || "tournament"}.csv`;
  }

  return { toCsv, fileName };
})();
