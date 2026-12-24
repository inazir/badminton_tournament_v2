const TournamentCsv = (() => {
  const headers = [
    "record_type",
    "tournament_name",
    "tournament_status",
    "start_date",
    "end_date",
    "category_name",
    "category_type",
    "category_format",
    "group_name",
    "rank",
    "entrant_1",
    "entrant_2",
    "match_number",
    "match_code",
    "match_label",
    "round",
    "leg",
    "match_status",
    "result_type",
    "official_score",
    "qualified",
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
    "match_time",
    "main_referee",
    "assistant_referee_1",
    "assistant_referee_2"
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

  function matchStatus(match, result) {
    if (!result.valid) return "Invalid score";
    if (match.status) return match.status;
    if (result.winnerIndex !== null) return "Completed";
    if (result.isDraw) return "Draw";
    return result.enteredGamesCount ? "In progress" : "Scheduled";
  }

  function categoryFormat(category) {
    return TournamentModel.isFixedLeagueCategory(category)
      ? "single-league-fixed-matches"
      : category.format || "group-round-robin";
  }

  let currentReferees={};
  function matchRow(type, match, firstName, secondName, label, category, groupName = "") {
    const result = TournamentModel.getMatchResult(match, category.scoring);
    return {
      record_type: type,
      category_name: category.name,
      category_type: category.type,
      category_format: categoryFormat(category),
      group_name: groupName,
      entrant_1: firstName,
      entrant_2: secondName,
      match_number: TournamentModel.matchNumberOf(match) ?? "",
      match_code: TournamentModel.matchLabel(match),
      match_label: label,
      round: match.round,
      leg: match.leg,
      match_status: matchStatus(match, result),
      result_type: result.resultType || "",
      official_score: match.officialScore === undefined ? "" : String(Boolean(match.officialScore)),
      games: result.officialScore
        ? (match.games || []).map((game) => `${game.s1 ?? ""}-${game.s2 ?? ""}`).join("; ")
        : "",
      points: result.valid && result.officialScore && result.enteredGamesCount
        ? result.pointsScored.join("-") : "",
      court: match.court,
      match_time: match.time,
      main_referee: currentReferees[match.referees?.main]?.name || "",
      assistant_referee_1: currentReferees[(match.referees?.assistants||[])[0]]?.name || "",
      assistant_referee_2: currentReferees[(match.referees?.assistants||[])[1]]?.name || ""
    };
  }

  function toCsv(tournament) {
    if (!tournament || typeof tournament.name !== "string" || !tournament.categories) {
      throw new TypeError("A valid tournament is required for CSV export.");
    }
    TournamentModel.assignMatchNumbers(tournament);
    currentReferees = tournament.referees || {};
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
        category_format: categoryFormat(category),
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
          category_format: categoryFormat(category),
          group_name: TournamentModel.isFixedLeagueCategory(category)
            ? "League" : groupByEntrant[entrant.id] || "",
          entrant_1: entrant.name
        });
      });
      const qualifierIds = new Set(category.playoffs?.qualifierIds || []);
      const standingScopes = TournamentModel.isFixedLeagueCategory(category)
        ? [{ name: "League", group: null }]
        : Object.values(category.groups || {}).map((group) => ({ name: group.name, group }));
      standingScopes.forEach(({ name, group }) => {
        TournamentModel.calculateStandings(category, group).forEach((entry, index) => {
          rows.push({
            record_type: "standing",
            category_name: category.name,
            category_type: category.type,
            category_format: categoryFormat(category),
            group_name: name,
            rank: index + 1,
            entrant_1: entry.name,
            qualified: qualifierIds.has(entry.id) ? "yes" : "no",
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
      Object.values(category.matches || {}).slice().sort((a,b)=>(TournamentModel.matchNumberOf(a)||1e9)-(TournamentModel.matchNumberOf(b)||1e9)).forEach((match) => {
        const group = category.groups[match.groupId];
        const label = `Round ${match.round}${match.leg > 1 ? ` · Leg ${match.leg}` : ""}`;
        rows.push(matchRow(
          "group_match",
          match,
          entrantNames[match.t1],
          entrantNames[match.t2],
          label,
          category,
          TournamentModel.isFixedLeagueCategory(category)
            ? "League" : group ? group.name : ""
        ));
      });
      Object.values(category.playoffs?.matches || {}).slice().sort((a,b)=>(TournamentModel.matchNumberOf(a)||1e9)-(TournamentModel.matchNumberOf(b)||1e9)).forEach((match) => {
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

const TournamentFixturePdf = (() => {
  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function categoryFor(tournament, categoryId) {
    if (!tournament || typeof tournament.name !== "string") {
      throw new TypeError("A valid tournament is required for fixture PDF export.");
    }
    if (categoryId == null) return null;
    const category = tournament.categories && tournament.categories[categoryId];
    if (!category) throw new TypeError("The selected category does not exist.");
    return category;
  }

  function safeFileName(value) {
    return String(value || "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/-+/g, "-")
      .trim()
      .replace(/[. ]+$/g, "");
  }

  function fileName(tournament, categoryId = null) {
    const category = categoryFor(tournament, categoryId);
    const name = category
      ? `${tournament.name} - ${category.name} - fixtures`
      : `${tournament.name} - fixtures`;
    return `${safeFileName(name) || "tournament-fixtures"}.pdf`;
  }

  function entrantNames(category) {
    const entrants = category.type === "doubles" ? category.teams : category.participants;
    return Object.fromEntries(Object.values(entrants || {}).map((entrant) => [
      entrant.id,
      entrant.name
    ]));
  }

  function courtName(tournament, match) {
    return (match.courtId && tournament.courts?.[match.courtId]?.name) || match.court || "";
  }

  function groupSections(category) {
    if (TournamentModel.isFixedLeagueCategory(category)) {
      return [{
        id: "league",
        name: "League",
        matches: Object.values(category.matches || {})
      }];
    }
    const groups = category.groups || {};
    const fixtures = category.fixtures?.groups || {};
    const matchesByGroup = new Map();
    Object.values(category.matches || {}).forEach((match) => {
      const groupId = match.groupId || "";
      if (!matchesByGroup.has(groupId)) matchesByGroup.set(groupId, []);
      matchesByGroup.get(groupId).push(match);
    });

    const groupIds = [
      ...Object.keys(groups).filter((id) =>
        Object.prototype.hasOwnProperty.call(fixtures, id) || matchesByGroup.has(id)
      ),
      ...Object.keys(fixtures).filter((id) => !groups[id]),
      ...Array.from(matchesByGroup.keys()).filter((id) => !groups[id] && !fixtures[id])
    ];
    return groupIds.map((id) => ({
      id,
      name: groups[id]?.name || (id ? `Group ${id}` : "Unassigned group"),
      matches: matchesByGroup.get(id) || []
    }));
  }

  function playoffMatches(category) {
    const playoffs = category.playoffs;
    return Object.values(playoffs?.matches || {}).map((match, index) => ({
      ...match,
      firstId: typeof match.t1 === "string"
        ? match.t1
        : TournamentModel.resolvePlayoffParticipant(playoffs, match.t1),
      secondId: typeof match.t2 === "string"
        ? match.t2
        : TournamentModel.resolvePlayoffParticipant(playoffs, match.t2),
      index
    })).sort((left, right) =>
      Number(left.round || 0) - Number(right.round || 0)
      || left.index - right.index
    );
  }

  function stageFor(match, playoff, roundRobinType) {
    if (playoff) return match.title || `Round ${match.round || ""}`.trim();
    const round = Number(match.round) || 1;
    const leg = Number(match.leg) || 1;
    return roundRobinType === "double" || leg > 1
      ? `Leg ${leg} / Round ${round}`
      : `Round ${round}`;
  }

  function playoffHeading(category, round, finalRound) {
    const format = category.playoffs?.format;
    if (format === "semifinal") return round === 1 ? "Semifinals" : "Final";
    if (format === "quarterfinal") {
      return round === 1 ? "Quarterfinals" : round === 2 ? "Semifinals" : "Final";
    }
    if (format === "top-4") return `Playoff stage ${round}`;
    return round === finalRound ? "Final" : `Round ${round}`;
  }

  function columnDefinitions(category, includeCourt, includeTime, includeStatus) {
    const columns = [
      { label: "Match No.", weight: 16, className: "match-number" },
      { label: "Round / Stage", weight: 30, className: "stage-cell" },
      { label: category.type === "doubles" ? "Team A" : "Player A", weight: 48, className: "participant-cell" },
      { label: category.type === "doubles" ? "Team B" : "Player B", weight: 48, className: "participant-cell" }
    ];
    if (includeStatus) columns.push({ label: "Status / Result", weight: 28, className: "status-cell" });
    if (includeCourt) columns.push({ label: "Court", weight: 20, className: "court-cell" });
    if (includeTime) columns.push({ label: "Time", weight: 17, className: "time-cell" });
    const stageCounts = TournamentModel.scoringStages.map((stage) =>
      Number(TournamentModel.scoringForStage(category.scoring || {}, stage)?.gamesPerMatch) || 0);
    const gamesPerMatch = Math.max(0, ...stageCounts);
    for (let index = 0; index < gamesPerMatch; index += 1) {
      columns.push({ label: `Game ${index + 1}`, weight: 17, className: "score-cell" });
    }
    columns.push({ label: "Difference of Points", weight: 28, className: "difference-cell" },
      { label: "Referees", weight: 36, className: "referee-cell" });
    return { columns, gamesPerMatch };
  }

  function renderTable(matches, category, tournament, sequence, includeCourt, includeTime, playoff) {
    const includeStatus = matches.some((match) => match.status !== undefined);
    const { columns, gamesPerMatch } = columnDefinitions(
      category, includeCourt, includeTime, includeStatus
    );
    const names = entrantNames(category);
    const headers = columns.map((column) => `<th scope="col">${column.label}</th>`).join("");
    const colgroup = columns.map((column) =>
      `<col style="width:${(column.weight / columns.reduce((total, item) => total + item.weight, 0) * 100).toFixed(2)}%">`
    ).join("");
    const rows = matches.map((match) => {
      const firstId = playoff ? match.firstId : match.t1;
      const secondId = playoff ? match.secondId : match.t2;
      const leg = Number(match.leg) || 1;
      const roundRobinType = category.fixtures?.groups?.[match.groupId]?.roundRobinType
        || category.fixtures?.roundRobinType;
      const stage = stageFor(match, playoff, roundRobinType);
      const court = courtName(tournament, match);
      const time = match.time || "";
      const result = TournamentModel.getMatchResult(match, category.scoring);
      const statusText = match.status
        ? [match.status, result.resultType,
            result.officialScore && result.enteredGamesCount
              ? `official ${result.pointsScored.join("-")}` : ""]
          .filter(Boolean).join(" · ")
        : "";
      const scoreFields = Array.from({ length: gamesPerMatch }, (_, gi) => {
        const g = (match.games || [])[gi];
        const has = g && String(g.s1 ?? "") !== "" && String(g.s2 ?? "") !== "" && result.officialScore !== false;
        return `<td class="score-cell"><span class="score-box">${has ? escapeHtml(g.s1) : ""}</span><span class="score-separator">–</span><span class="score-box">${has ? escapeHtml(g.s2) : ""}</span></td>`;
      }).join("");
      return `
        <tr class="fixture-row" data-match-id="${escapeHtml(match.id || "")}">
          <td class="match-number">${escapeHtml(TournamentModel.matchLabel(match))}</td>
          <td class="stage-cell">${escapeHtml(stage)}</td>
          <td class="participant-cell">${escapeHtml(names[firstId] || "TBD")}</td>
          <td class="participant-cell">${escapeHtml(names[secondId] || "TBD")}</td>
          ${includeStatus ? `<td class="status-cell">${escapeHtml(statusText)}</td>` : ""}
          ${includeCourt ? `<td class="court-cell">${escapeHtml(court)}</td>` : ""}
          ${includeTime ? `<td class="time-cell">${escapeHtml(time)}</td>` : ""}
          ${scoreFields}
          <td class="difference-cell">${result.enteredGamesCount && result.officialScore ? escapeHtml(String(result.pointsScored[0]-result.pointsScored[1])) : `<span class="writing-line"></span>`}</td>
          <td class="referee-cell">${escapeHtml([match.referees?.main,...(match.referees?.assistants||[])].filter(Boolean).map(id=>tournament.referees?.[id]?.name||"").filter(Boolean).join(", "))}</td>
        </tr>
      `;
    }).join("");
    return `
      <table class="fixture-table" data-game-columns="${gamesPerMatch}">
        <colgroup>${colgroup}</colgroup>
        <thead><tr>${headers}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  function renderCategory(tournament, category, sequence, pageBreak) {
    const groups = groupSections(category);
    const playoffList = playoffMatches(category);
    const matches = groups.flatMap((group) => group.matches).concat(playoffList);
    const includeCourt = matches.some((match) => Boolean(courtName(tournament, match)));
    const includeTime = matches.some((match) => Boolean(match.time));
    const scoring = category.scoring || {};
    const gameCount = Number(scoring.gamesPerMatch);
    const pointsToWin = Number(scoring.gamePointsToWin);
    const tieBreakerLabels = {
      matchPoints: "match points", pointDifference: "rally-point difference",
      headToHead: "head-to-head", pointsScored: "total rally points", matchWins: "wins"
    };
    const tieBreakerText = scoring.policyVersion === 2
      ? ` · Tie-breakers: ${TournamentModel.effectiveTieBreakers(scoring)
          .map((key) => tieBreakerLabels[key]).join(", ")}, then manual resolution`
      : "";
    const scoringText = scoring.stageFormats
      ? TournamentModel.scoringStages.map((stage) => {
          const f = TournamentModel.scoringForStage(scoring, stage);
          return `${stage}: ${f.gamesPerMatch === 1 ? "1 game" : "best of 3"}, ${f.gamePointsToWin} pts, margin ${f.winningMargin}, max ${f.maxPoints ?? "none"}`;
        }).join(" · ")
      : Number.isInteger(gameCount) && gameCount > 0
      ? `${gameCount} ${gameCount === 1 ? "game" : "games"} per match${Number.isInteger(pointsToWin) && pointsToWin > 0 ? `, ${pointsToWin} points to win` : ""}`
      : "Scoring not configured";
    const groupMarkup = groups.map((group) => {
      const sortedMatches = group.matches.slice().sort((left, right) =>
        (Number(left.leg) || 1) - (Number(right.leg) || 1)
        || (Number(left.round) || 1) - (Number(right.round) || 1)
      );
      return `
        <section class="fixture-section">
          <h3>${escapeHtml(group.name)}</h3>
          ${sortedMatches.length
            ? renderTable(sortedMatches, category, tournament, sequence, includeCourt, includeTime, false)
            : `<p class="empty-note">No matches in this group.</p>`}
        </section>
      `;
    }).join("");
    const qualifierIds = new Set(category.playoffs?.qualifierIds || []);
    const standingsSections = TournamentModel.isFixedLeagueCategory(category)
      ? [{ name: "League standings", standings: TournamentModel.calculateStandings(category) }]
      : groups.filter(g => Array.isArray((category.groups||{})[g.id]?.entrantIds)).map(g => ({ name: `${g.name} standings`, standings: TournamentModel.calculateStandings(category, category.groups[g.id]) }));
    const standingsMarkup = standingsSections.map(sec => `<section class="fixture-section"><h3>${escapeHtml(sec.name)}</h3>
          <table class="fixture-table standings-table">
            <thead><tr><th>#</th><th>Entrant</th><th>P</th><th>W</th><th>D</th><th>L</th><th>Match points</th><th>Rally difference</th><th>Rally for</th><th>Rally against</th><th>Qualified</th></tr></thead>
            <tbody>${sec.standings.map((entry, index) => `
              <tr><td>${index + 1}</td><td>${escapeHtml(entry.name)}</td><td>${entry.played}</td>
              <td>${entry.wins}</td><td>${entry.draws}</td><td>${entry.losses}</td>
              <td>${entry.matchPoints}</td><td>${entry.pointDifference}</td>
              <td>${entry.pointsFor}</td><td>${entry.pointsAgainst}</td>
              <td>${qualifierIds.has(entry.id) ? "Yes" : "No"}</td></tr>
            `).join("")}</tbody>
          </table></section>`).join("");
    const rounds = Array.from(new Set(playoffList.map((match) => Number(match.round) || 1)));
    const finalRound = Math.max(0, ...rounds);
    const playoffMarkup = playoffList.length
      ? `<section class="fixture-section"><h3>Playoffs</h3>${rounds.map((round) => `
        <div class="playoff-round">
          <h4>${escapeHtml(playoffHeading(category, round, finalRound))}</h4>
          ${renderTable(
            playoffList.filter((match) => (Number(match.round) || 1) === round),
            category,
            tournament,
            sequence,
            includeCourt,
            includeTime,
            true
          )}
        </div>
      `).join("")}</section>`
      : "";
    const hasFixtures = groups.length || playoffList.length;
    return `
      <section class="category-section${pageBreak ? " new-page" : ""}" data-category-id="${escapeHtml(category.id || "")}">
        <h2>${escapeHtml(category.name || "Unnamed category")}</h2>
        <p class="category-meta">${category.type === "doubles" ? "Doubles" : "Singles"} · ${TournamentModel.isFixedLeagueCategory(category)
          ? `Single League – Fixed Matches · ${category.fixedLeague?.matchesPerEntrant || ""} matches per entrant · `
          : "Group Round-Robin · "}${escapeHtml(scoringText + tieBreakerText)}</p>
        ${hasFixtures ? `${groupMarkup}${standingsMarkup}${playoffMarkup}` : `<p class="empty-note">No fixtures generated for this category.</p>`}
      </section>
    `;
  }

  function toHtml(tournament, categoryId = null) {
    TournamentModel.assignMatchNumbers(tournament);
    const selectedCategory = categoryFor(tournament, categoryId);
    const categories = selectedCategory
      ? [selectedCategory]
      : Object.values(tournament.categories || {});
    const sequence = { value: 1 };
    const categoryMarkup = categories.map((category, index) =>
      renderCategory(tournament, category, sequence, index > 0)
    ).join("");
    const title = fileName(tournament, categoryId).replace(/\.pdf$/i, "");
    return `<!doctype html>
      <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${escapeHtml(title)}</title>
        <style>
          @page {
            size: A4 landscape;
            margin: 10mm 10mm 14mm;
            @bottom-right {
              content: "Page " counter(page);
              color: #555;
              font: 8pt Arial, sans-serif;
            }
          }
          * { box-sizing: border-box; }
          body { color: #111; font: 9pt Arial, sans-serif; margin: 0; }
          h1 { font-size: 18pt; margin: 0 0 3mm; }
          h2 { border-bottom: 1px solid #555; font-size: 14pt; margin: 0 0 2mm; padding-bottom: 2mm; }
          h3 { font-size: 11pt; margin: 5mm 0 2mm; }
          h4 { font-size: 9pt; margin: 3mm 0 1.5mm; }
          .document-header { margin-bottom: 5mm; }
          .category-section { margin-bottom: 5mm; }
          .category-section.new-page { break-before: page; page-break-before: always; }
          .category-meta, .empty-note { color: #444; margin: 0 0 3mm; }
          .fixture-section { margin: 3mm 0 5mm; }
          .fixture-section h3, .playoff-round h4 { break-after: avoid; page-break-after: avoid; }
          .fixture-table { border-collapse: collapse; table-layout: fixed; width: 100%; }
          .fixture-table thead { display: table-header-group; }
          .fixture-table th, .fixture-table td { border: 1px solid #777; padding: 2mm 1.5mm; }
          .fixture-table th { background: #e8e8e8; font-size: 8pt; text-align: center; }
          .fixture-table td { height: 13mm; overflow-wrap: anywhere; vertical-align: middle; }
          .match-number, .stage-cell, .court-cell, .time-cell, .score-cell, .difference-cell, .status-cell { text-align: center; }
          .standings-table td { height: auto; text-align: center; }
          .standings-table td:nth-child(2) { text-align: left; }
          .match-number { font-weight: bold; }
          .score-box { border-bottom: 1px solid #555; display: inline-block; height: 6mm; vertical-align: middle; width: 38%; }
          .score-separator { display: inline-block; width: 20%; }
          .writing-line { border-bottom: 1px solid #555; display: block; height: 7mm; width: 100%; }
          .fixture-row { break-inside: avoid; page-break-inside: avoid; }
          .toolbar { align-items: center; background: #f3f4f6; display: flex; justify-content: space-between; margin-bottom: 6mm; padding: 3mm; }
          .toolbar button { background: #fff; border: 1px solid #555; cursor: pointer; padding: 2mm 4mm; }
          @media print {
            .toolbar { display: none; }
            .category-section.new-page { break-before: page; page-break-before: always; }
          }
          @media screen {
            body { margin: 20px auto; max-width: 1200px; padding: 20px; }
          }
        </style>
      </head>
      <body>
        <div class="toolbar">
          <span>In the print dialog, choose Save as PDF.</span>
          <button id="print-fixture-document" type="button">Print / Save as PDF</button>
        </div>
        <header class="document-header"><h1>${escapeHtml(tournament.name)}</h1></header>
        ${categoryMarkup || `<p class="empty-note">This tournament has no categories.</p>`}
      </body>
      </html>`;
  }

  return { toHtml, fileName };
})();
