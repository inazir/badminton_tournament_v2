const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("scorer request review maps actions to permitted statuses", () => {
  const sql = fs.readFileSync(path.join(__dirname,
    "../supabase/migrations/20261223000000_scorer_request_status.sql"), "utf8");
  assert.match(sql, /when 'approve' then 'approved'/);
  assert.match(sql, /when 'reject' then 'rejected'/);
  assert.match(sql, /set status = reviewed_status/);
  assert.doesNotMatch(sql, /set status = p_action/);
});
