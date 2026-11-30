const firebaseConfig = {
  apiKey: "AIzaSyDIhPIyHDdLNvrtce19bK8oc7eEs528JEk",
  authDomain: "badminton-tournament-77d65.firebaseapp.com",
  databaseURL: "https://badminton-tournament-77d65-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "badminton-tournament-77d65",
  storageBucket: "badminton-tournament-77d65.firebasestorage.app",
  messagingSenderId: "106946466020",
  appId: "1:106946466020:web:ee4328d96f7e749a425cf1",
  measurementId: "G-D45L4YXDYH"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const tournamentRef = db.ref('tournament_data');

const initialTeams = {
  1: { id: 1, name: "Team 1", players: "Rayhan & Monir" },
  2: { id: 2, name: "Team 2", players: "Mahfuz & Sanwar" },
  3: { id: 3, name: "Team 3", players: "Sajib & Anik" },
  4: { id: 4, name: "Team 4", players: "Kamrul & Sajib Saha" },
  5: { id: 5, name: "Team 5", players: "Utschas & Mahbub" },
  6: { id: 6, name: "Team 6", players: "Iqbal & Krishan" },
  7: { id: 7, name: "Team 7", players: "Ashba & Rupom" }
};

const initialMatches = [
  { id: "M1", time: "00:00-00:14", court: "Court 1", t1: 1, t2: 2, s1: "", s2: "" },
  { id: "M2", time: "00:00-00:14", court: "Court 2", t1: 3, t2: 4, s1: "", s2: "" },
  { id: "M3", time: "00:14-00:28", court: "Court 1", t1: 5, t2: 6, s1: "", s2: "" },
  { id: "M4", time: "00:14-00:28", court: "Court 2", t1: 1, t2: 7, s1: "", s2: "" },
  { id: "M5", time: "00:28-00:42", court: "Court 1", t1: 2, t2: 3, s1: "", s2: "" },
  { id: "M6", time: "00:28-00:42", court: "Court 2", t1: 4, t2: 5, s1: "", s2: "" },
  { id: "M7", time: "00:42-00:56", court: "Court 1", t1: 6, t2: 7, s1: "", s2: "" },
  { id: "M8", time: "00:42-00:56", court: "Court 2", t1: 1, t2: 3, s1: "", s2: "" },
  { id: "M9", time: "00:56-01:10", court: "Court 1", t1: 2, t2: 4, s1: "", s2: "" },
  { id: "M10", time: "00:56-01:10", court: "Court 2", t1: 5, t2: 7, s1: "", s2: "" },
  { id: "M11", time: "01:10-01:24", court: "Court 1", t1: 1, t2: 6, s1: "", s2: "" },
  { id: "M12", time: "01:10-01:24", court: "Court 2", t1: 3, t2: 5, s1: "", s2: "" },
  { id: "M13", time: "01:24-01:38", court: "Court 1", t1: 2, t2: 7, s1: "", s2: "" },
  { id: "M14", time: "01:24-01:38", court: "Court 2", t1: 4, t2: 6, s1: "", s2: "" },
  { id: "M15", time: "01:38-01:52", court: "Court 1", t1: 1, t2: 5, s1: "", s2: "" },
  { id: "M16", time: "01:38-01:52", court: "Court 2", t1: 2, t2: 6, s1: "", s2: "" },
  { id: "M17", time: "01:52-02:06", court: "Court 1", t1: 3, t2: 7, s1: "", s2: "" },
  { id: "M18", time: "01:52-02:06", court: "Court 2", t1: 1, t2: 4, s1: "", s2: "" },
  { id: "M19", time: "02:06-02:20", court: "Court 1", t1: 2, t2: 5, s1: "", s2: "" },
  { id: "M20", time: "02:06-02:20", court: "Court 2", t1: 3, t2: 6, s1: "", s2: "" },
  { id: "M21", time: "02:20-02:30", court: "Court 1", t1: 4, t2: 7, s1: "", s2: "" }
];

const initialPlayoffs = {
  Q1: { id: "Q1", title: "Qualifier 1 (Q1)", time: "02:30 - 02:45", court: "Court 3", s1: "", s2: "" },
  EL: { id: "EL", title: "Eliminator (EL)", time: "02:45 - 03:00", court: "Court 3", s1: "", s2: "" },
  Q2: { id: "Q2", title: "Qualifier 2 (Q2)", time: "03:00 - 03:15", court: "Court 3", s1: "", s2: "" },
  FINAL: { id: "FINAL", title: "FINAL", time: "03:15 - 03:30", court: "Court 3", s1: "", s2: "" }
};

let state = {
  teams: initialTeams,
  matches: initialMatches,
  playoffs: initialPlayoffs
};

tournamentRef.on('value', (snapshot) => {
  const data = snapshot.val();
  if (data) {
    state = data;
    if (!state.teams) state.teams = initialTeams;
    if (!state.matches) state.matches = initialMatches;
    if (!state.playoffs) state.playoffs = initialPlayoffs;
  } else {
    tournamentRef.set(state);
  }
  renderAll();
});

function switchTab(tabId) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('nav button').forEach(el => el.classList.remove('active'));
  document.getElementById(tabId).classList.add('active');
  event.target.classList.add('active');
}

function saveMatchScore(id) {
  const s1 = document.getElementById(`s1-${id}`).value;
  const s2 = document.getElementById(`s2-${id}`).value;
  
  const matchIndex = state.matches.findIndex(m => m.id === id);
  if (matchIndex !== -1) {
    state.matches[matchIndex].s1 = s1;
    state.matches[matchIndex].s2 = s2;
    tournamentRef.set(state);
  }
}

function savePlayoffScore(id) {
  const s1 = document.getElementById(`ps1-${id}`).value;
  const s2 = document.getElementById(`ps2-${id}`).value;
  if (state.playoffs[id]) {
    state.playoffs[id].s1 = s1;
    state.playoffs[id].s2 = s2;
    tournamentRef.set(state);
  }
}

function updateTeamName(id) {
  const newPlayers = document.getElementById(`team-players-${id}`).value;
  if (state.teams[id]) {
    state.teams[id].players = newPlayers;
    tournamentRef.set(state);
  }
}

function calculateStandings() {
  const stats = {};
  Object.keys(state.teams).forEach(id => {
    stats[id] = { id, name: state.teams[id].name, players: state.teams[id].players, p: 0, w: 0, l: 0, pts: 0, pd: 0 };
  });

  state.matches.forEach(m => {
    const s1 = parseInt(m.s1);
    const s2 = parseInt(m.s2);
    if (!isNaN(s1) && !isNaN(s2) && stats[m.t1] && stats[m.t2]) {
      stats[m.t1].p++;
      stats[m.t2].p++;
      stats[m.t1].pd += (s1 - s2);
      stats[m.t2].pd += (s2 - s1);
      if (s1 > s2) {
        stats[m.t1].w++;
        stats[m.t1].pts += 2;
        stats[m.t2].l++;
      } else if (s2 > s1) {
        stats[m.t2].w++;
        stats[m.t2].pts += 2;
        stats[m.t1].l++;
      }
    }
  });

  return Object.values(stats).sort((a, b) => {
    if (b.pts !== a.pts) return b.pts - a.pts;
    return b.pd - a.pd;
  });
}

function renderAll() {
  renderMatches();
  const standings = calculateStandings();
  renderStandings(standings);
  renderPlayoffs(standings);
  renderTeams();
}

function renderMatches() {
  const container = document.getElementById('match-list');
  container.innerHTML = state.matches.map(m => {
    const t1 = state.teams[m.t1] || { players: 'Team ' + m.t1 };
    const t2 = state.teams[m.t2] || { players: 'Team ' + m.t2 };
    return `
      <div class="match-row">
        <div class="match-header">
          <span>${m.id} | ${m.time}</span>
          <span>${m.court}</span>
        </div>
        <div class="match-body">
          <div class="match-team">${t1.players}</div>
          <div class="score-inputs">
            <input type="number" id="s1-${m.id}" value="${m.s1 ?? ''}" placeholder="-">
            <span>:</span>
            <input type="number" id="s2-${m.id}" value="${m.s2 ?? ''}" placeholder="-">
            <button class="save-btn" onclick="saveMatchScore('${m.id}')">Save</button>
          </div>
          <div class="match-team right">${t2.players}</div>
        </div>
      </div>
    `;
  }).join('');
}

function renderStandings(standings) {
  const container = document.getElementById('standings-body');
  container.innerHTML = standings.map((t, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td class="team-cell">${t.players}</td>
      <td>${t.p}</td>
      <td>${t.w}</td>
      <td>${t.l}</td>
      <td>${t.pts}</td>
      <td>${t.pd > 0 ? '+' + t.pd : t.pd}</td>
    </tr>
  `).join('');
}

function renderPlayoffs(standings) {
  const container = document.getElementById('playoff-list');
  const p = state.playoffs;

  const t1 = standings[0] ? standings[0].players : "Rank 1";
  const t2 = standings[1] ? standings[1].players : "Rank 2";
  const t3 = standings[2] ? standings[2].players : "Rank 3";
  const t4 = standings[3] ? standings[3].players : "Rank 4";

  let q1_winner = "Winner Q1", q1_loser = "Loser Q1";
  if (parseInt(p.Q1.s1) > parseInt(p.Q1.s2)) { q1_winner = t1; q1_loser = t2; }
  else if (parseInt(p.Q1.s2) > parseInt(p.Q1.s1)) { q1_winner = t2; q1_loser = t1; }

  let el_winner = "Winner EL";
  if (parseInt(p.EL.s1) > parseInt(p.EL.s2)) { el_winner = t3; }
  else if (parseInt(p.EL.s2) > parseInt(p.EL.s1)) { el_winner = t4; }

  let q2_winner = "Winner Q2";
  if (parseInt(p.Q2.s1) > parseInt(p.Q2.s2)) { q2_winner = q1_loser; }
  else if (parseInt(p.Q2.s2) > parseInt(p.Q2.s1)) { q2_winner = el_winner; }

  const playoffData = [
    { key: "Q1", title: p.Q1.title, time: p.Q1.time, court: p.Q1.court, team1: t1, team2: t2, s1: p.Q1.s1, s2: p.Q1.s2 },
    { key: "EL", title: p.EL.title, time: p.EL.time, court: p.EL.court, team1: t3, team2: t4, s1: p.EL.s1, s2: p.EL.s2 },
    { key: "Q2", title: p.Q2.title, time: p.Q2.time, court: p.Q2.court, team1: q1_loser, team2: el_winner, s1: p.Q2.s1, s2: p.Q2.s2 },
    { key: "FINAL", title: p.FINAL.title, time: p.FINAL.time, court: p.FINAL.court, team1: q1_winner, team2: q2_winner, s1: p.FINAL.s1, s2: p.FINAL.s2 }
  ];

  container.innerHTML = playoffData.map(m => `
    <div class="match-row">
      <div class="match-header">
        <span>${m.title} | ${m.time}</span>
        <span>${m.court}</span>
      </div>
      <div class="match-body">
        <div class="match-team">${m.team1}</div>
        <div class="score-inputs">
          <input type="number" id="ps1-${m.key}" value="${m.s1 ?? ''}" placeholder="-">
          <span>:</span>
          <input type="number" id="ps2-${m.key}" value="${m.s2 ?? ''}" placeholder="-">
          <button class="save-btn" onclick="savePlayoffScore('${m.key}')">Save</button>
        </div>
        <div class="match-team right">${m.team2}</div>
      </div>
    </div>
  `).join('');
}

function renderTeams() {
  const container = document.getElementById('team-edit-list');
  container.innerHTML = Object.keys(state.teams).map(id => {
    const t = state.teams[id];
    return `
      <div class="team-edit-row">
        <span style="width: 60px; font-weight:600; font-size:0.85rem;">Team ${id}:</span>
        <input type="text" id="team-players-${id}" value="${t.players}">
        <button class="save-btn" onclick="updateTeamName(${id})">Update</button>
      </div>
    `;
  }).join('');
}

