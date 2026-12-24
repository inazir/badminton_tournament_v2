const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const appSource = fs.readFileSync(path.join(root, "v2-app.js"), "utf8");
const escapeHtmlSource = appSource.match(/function escapeHtml\(value\) \{[\s\S]*?\n\}/)?.[0];

assert.ok(escapeHtmlSource, "escapeHtml must remain defined in v2-app.js");
const escapeHtml = vm.runInNewContext(`${escapeHtmlSource}\nescapeHtml;`);

const maliciousNames = {
  tournament: 'Cup"><img src=x onerror="globalThis.pwned=1">',
  group: "Group' autofocus onfocus='globalThis.pwned=1",
  player: 'Player"><script>globalThis.pwned=1</script>',
  team: 'Team & "Friends" <svg onload=globalThis.pwned=1>'
};

test("escapeHtml makes malicious names safe in text and quoted attributes", () => {
  for (const [kind, name] of Object.entries(maliciousNames)) {
    const escaped = escapeHtml(name);
    const textMarkup = `<h3>${escaped}</h3>`;
    const attributeMarkup = `<input value="${escaped}" aria-label="Score for ${escaped}" data-name="${escaped}">`;

    assert.doesNotMatch(escaped, /[<>"']/, `${kind} name must not retain HTML delimiters`);
    assert.doesNotMatch(textMarkup, /<script|<img|<svg/i, `${kind} text markup must not create elements`);
    assert.doesNotMatch(
      attributeMarkup,
      /"\s+(?:onerror|onfocus|onload|autofocus)\b/i,
      `${kind} attribute markup must not create event-handler attributes`
    );
  }
});

test("escapeHtml preserves ordinary punctuation as readable entities", () => {
  assert.equal(
    escapeHtml(`A & B <C> "D" 'E'`),
    "A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39;"
  );
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
});

test("user-controlled quoted attributes in v2-app use escapeHtml", () => {
  const attributeInterpolations = [...appSource.matchAll(/="\$\{([^}]+)\}/g)]
    .map((match) => match[1].trim());
  const allowedInternalValues = new Set([
    "CSS.escape(category.id)",
    "CSS.escape(tournament.id)",
    "Math.max(0, group.entrantIds.length - 1)",
    "field",
    "group.entrantIds.length > 1 ? 1 : 0",
    "index",
    "optionValue",
    "scope",
    "selected",
    "tabId"
  ]);

  for (const interpolation of attributeInterpolations) {
    assert.ok(
      interpolation.startsWith("escapeHtml(") || allowedInternalValues.has(interpolation),
      `Quoted attribute interpolation must be escaped or known-internal: ${interpolation}`
    );
  }
});
