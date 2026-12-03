import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serve } from "../api.js";

const migration = readFileSync(new URL("../drizzle/0000_reports.sql", import.meta.url), "utf8");
const origin = "https://localpulse.test";
const report = {
  id: "985b6a89-90c0-4bad-974c-d22376cca051",
  category: "power", latitude: 25.55009, longitude: 89.06561,
  radius: 150, place: "মধ্যপাড়া", note: "বিদ্যুৎ নেই", duration: 2
};

function connect(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(migration);
  return {
    run: (sql, ...parameters) => sqlite.prepare(sql).run(...parameters),
    all: (sql, ...parameters) => sqlite.prepare(sql).all(...parameters),
    first: (sql, ...parameters) => sqlite.prepare(sql).get(...parameters)
  };
}

function postReport(body, headers = { "Content-Type": "Application/JSON; charset=utf-8" }) {
  return new Request(origin + "/api/reports", { method: "POST", headers, body });
}

test("stores a report once, returns its original timestamps on retry and rejects a conflicting edit", async (t) => {
  const db = connect(t);
  const post = async (entry) => serve(postReport(JSON.stringify(entry)), db);
  const first = await post(report);
  assert.equal(first.status, 201);
  const saved = await first.json();
  assert.equal(saved.report.expiresAt - saved.report.createdAt, 2 * 3_600_000);
  const retry = await post(report);
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), saved);
  assert.equal((await post({ ...report, note: "ভিন্ন তথ্য" })).status, 409);
  const listing = await serve(new Request(origin + "/api/reports"), db);
  assert.deepEqual(await listing.json(), { reports: [saved.report], hasCommunityReports: true });
});

test("rejects report bodies above the limit or with malformed UTF-8", async (t) => {
  const db = connect(t);
  const large = await serve(postReport(JSON.stringify({ ...report, note: "অ".repeat(3000) })), db);
  assert.equal(large.status, 413);
  const invalid = await serve(postReport(Uint8Array.of(0x7b, 0xff, 0x7d)), db);
  assert.equal(invalid.status, 400);
  assert.equal(db.first("SELECT count(*) AS count FROM reports").count, 0);
});
