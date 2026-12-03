const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const context = vm.createContext({
  window: { crypto: { randomUUID: () => "fixture-pdf-test" } }
});
vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-model.js"), "utf8")}\nTournamentModel;`,
  context
);
const pdf = vm.runInContext(
  `${fs.readFileSync(path.join(root, "v2-export.js"), "utf8")}\nTournamentFixturePdf;`,
  context
);

const tournament = {
  id: "tournament",
  name: "Regional: Open",
  courts: { court1: { id: "court1", name: "Court 1" } },
  categories: {
    singles: {
      id: "singles",
      name: "Women's Singles <Open>",
      type: "singles",
      participants: {
        alice: { id: "alice", name: "Alice" },
        bob: { id: "bob", name: "Bob" },
        carol: { id: "carol", name: "Carol" },
        dana: { id: "dana", name: "Dana" }
      },
      teams: {},
      scoring: { gamePointsToWin: 15, gamesPerMatch: 1 },
      groups: {
        groupA: { id: "groupA", name: "Group A" },
        groupB: { id: "groupB", name: "Group B" }
      },
      fixtures: {
        roundRobinType: "single",
        groups: { groupA: {}, groupB: {} }
      },
      matches: {
        groupMatchA: {
          id: "groupMatchA",
          groupId: "groupA",
          round: 1,
          leg: 1,
          t1: "alice",
          t2: "bob",
          games: [{ s1: "21", s2: "8" }],
          courtId: "court1",
          time: "09:00"
        },
        groupMatchB: {
          id: "groupMatchB",
          groupId: "groupB",
          round: 1,
          leg: 1,
          t1: "carol",
          t2: "dana",
          games: [],
          courtId: "",
          time: ""
        }
      },
      playoffs: {
        format: "semifinal",
        scoring: { gamePointsToWin: 15, gamesPerMatch: 1 },
        matches: {
          semi1: {
            id: "semi1",
            round: 1,
            title: "Semifinal 1",
            t1: "alice",
            t2: { sourceMatchId: "semi2", outcome: "winner" },
            games: [],
            court: "Court 2",
            time: "14:00"
          },
          semi2: {
            id: "semi2",
            round: 1,
            title: "Semifinal 2",
            t1: "carol",
            t2: "dana",
            games: []
          },
          final: {
            id: "final",
            round: 2,
            title: "Final",
            t1: { sourceMatchId: "semi1", outcome: "winner" },
            t2: { sourceMatchId: "semi2", outcome: "winner" },
            games: []
          }
        }
      }
    },
    doubles: {
      id: "doubles",
      name: "Mixed Doubles",
      type: "doubles",
      participants: {},
      teams: {
        team1: { id: "team1", name: "Nia & Zoe" },
        team2: { id: "team2", name: "Amy & Bea" }
      },
      scoring: { gamePointsToWin: 21, gamesPerMatch: 3 },
      groups: { groupC: { id: "groupC", name: "Group C" } },
      fixtures: { roundRobinType: "single", groups: { groupC: {} } },
      matches: {
        doublesMatch: {
          id: "doublesMatch",
          groupId: "groupC",
          round: 1,
          leg: 1,
          t1: "team1",
          t2: "team2",
          games: [{ s1: "21", s2: "19" }]
        }
      },
      playoffs: {}
    }
  }
};

function fixtureRows(html) {
  return html.match(/<tr class="fixture-row"[\s\S]*?<\/tr>/g) || [];
}

test("category PDF includes only its group and incomplete playoff fixtures", () => {
  const html = pdf.toHtml(tournament, "singles");
  const rows = fixtureRows(html);
  const tables = html.match(/<table class="fixture-table"/g) || [];

  assert.match(html, /Group A/);
  assert.match(html, /Group B/);
  assert.match(html, /Semifinals/);
  assert.match(html, /Final/);
  assert.match(html, /Alice/);
  assert.match(html, /TBD/);
  assert.match(html, /&lt;Open&gt;/);
  assert.doesNotMatch(html, /Mixed Doubles|Nia &amp; Zoe/);
  assert.match(html, /15 points to win/);
  assert.equal(rows.length, 5);
  assert.equal(tables.length, 4);
  assert.equal((html.match(/<th scope="col">Game 1<\/th>/g) || []).length, tables.length);
  assert.equal((html.match(/<th scope="col">Game 2<\/th>/g) || []).length, 0);
  assert.equal((html.match(/<th scope="col">Difference of Points<\/th>/g) || []).length, tables.length);
  assert.ok(rows.every((row) =>
    /<td class="difference-cell"><span class="writing-line"><\/span><\/td>/.test(row)
  ));
  assert.ok(rows.every((row) => (row.match(/class="score-box"/g) || []).length === 2));
  assert.doesNotMatch(rows.join(""), />21<\/td>|>8<\/td>/);

  const unscheduledMatch = html.match(/<tr class="fixture-row" data-match-id="groupMatchB">([\s\S]*?)<\/tr>/)[1];
  assert.match(unscheduledMatch, /<td class="court-cell"><\/td>/);
  assert.match(unscheduledMatch, /<td class="time-cell"><\/td>/);
  assert.match(html, /@page\s*\{[\s\S]*?size:\s*A4 landscape/);
  assert.match(html, /break-inside:\s*avoid/);
  assert.match(html, /height:\s*7mm/);
});

test("tournament PDF combines singles and doubles with configured score columns", () => {
  const html = pdf.toHtml(tournament);
  const rows = fixtureRows(html);
  const tables = html.match(/<table class="fixture-table"/g) || [];

  assert.match(html, /Women&#39;s Singles/);
  assert.match(html, /Mixed Doubles/);
  assert.match(html, /Nia &amp; Zoe/);
  assert.match(html, /Amy &amp; Bea/);
  assert.match(html, /21 points to win/);
  assert.equal(rows.length, 6);
  assert.equal(tables.length, 5);
  assert.equal((html.match(/<th scope="col">Game 1<\/th>/g) || []).length, tables.length);
  assert.equal((html.match(/<th scope="col">Game 2<\/th>/g) || []).length, 1);
  assert.equal((html.match(/<th scope="col">Game 3<\/th>/g) || []).length, 1);
  assert.equal((html.match(/<th scope="col">Difference of Points<\/th>/g) || []).length, tables.length);
  const doublesSection = html.slice(html.indexOf('data-category-id="doubles">'), html.indexOf("</body>"));
  assert.doesNotMatch(doublesSection, /<th scope="col">Court<\/th>/);
  assert.doesNotMatch(doublesSection, /<th scope="col">Time<\/th>/);
  assert.equal(pdf.fileName(tournament, "singles"), "Regional- Open - Women's Singles -Open- - fixtures.pdf");
});

test("empty categories render safely and export filename is sanitized", () => {
  const emptyTournament = {
    name: "Empty",
    categories: { empty: { id: "empty", name: "No draw", type: "singles" } }
  };
  const html = pdf.toHtml(emptyTournament, "empty");

  assert.match(html, /No fixtures generated for this category/);
  assert.doesNotMatch(html, /<table class="fixture-table"/);
  assert.equal(pdf.fileName({ name: "Club/City?", categories: {} }), "Club-City- - fixtures.pdf");
});
