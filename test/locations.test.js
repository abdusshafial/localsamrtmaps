import assert from "node:assert/strict";
import test from "node:test";
import { mergeSavedPoints, normalizePoint, parsePoint, parsePointPair, parseSavedBackup, readSavedPoints, savedPointID, savedPointKey, savePoint } from "../public/locations.js";

test("parses signed decimals in ASCII and Bengali", () => {
  assert.deepEqual(parsePoint(" 25.55009 ", "+89.06561"), [25.55009, 89.06561]);
  assert.deepEqual(parsePoint("২৫.৫৫০০৯", "−৮৯.০৬৫৬১"), [25.55009, -89.06561]);
});

test("parses pasted coordinate pairs using the same validation as the form", () => {
  assert.deepEqual(parsePointPair("25.55009, -89.06561"), [25.55009, -89.06561]);
  assert.deepEqual(parsePointPair("\u09E8\u09EB.\u09EB, \u09EE\u09EF"), [25.5, 89]);
  for (const text of ["25.55", "25.55,", "25.55, 89.06, 1", "25.55, 181"]) {
    assert.equal(parsePointPair(text), null);
  }
});

test("requires both coordinates and checks their supported bounds", () => {
  assert.deepEqual(parsePoint("-85", "180"), [-85, 180]);
  for (const [lat, lon] of [["85.1", "0"], ["0", "-180.1"], [null, "0"], ["0", " "], ["0xA", "0"], ["0", "Infinity"]]) {
    assert.equal(parsePoint(lat, lon), null);
  }
});

test("recovers from missing or malformed browser storage", () => {
  assert.deepEqual(readSavedPoints(undefined), []);
  assert.deepEqual(readSavedPoints({ getItem() { return "{invalid"; } }), []);
  assert.deepEqual(readSavedPoints({ getItem() { return "{}"; } }), []);
});

test("loads only valid coordinates and respects the saved-place limit", () => {
  const entries = [null, [90, 0], [0, "1"], ...Array.from({ length: 25 }, (_, i) => [i, -i])];
  const storage = { getItem(key) {
    assert.equal(key, savedPointKey);
    return JSON.stringify(entries);
  } };
  const points = readSavedPoints(storage);
  assert.equal(points.length, 20);
  assert.deepEqual(points[0], { point: [0, 0], name: "" });
  assert.deepEqual(points.at(-1), { point: [19, -19], name: "" });
});

test("keeps unique legacy bookmarks and preserves the first saved name", () => {
  const entries = [
    { point: [25, 180], name: "First" },
    ...Array.from({ length: 20 }, () => ({ point: [25, -180], name: "Duplicate" })),
    [26, 89]
  ];
  assert.deepEqual(readSavedPoints({ getItem: () => JSON.stringify(entries) }), [
    { point: [25, -180], name: "First" }, { point: [26, 89], name: "" }
  ]);
});

test("recovers both legacy and named saved places", () => {
  const entries = [[25, 89], { point: [24, 90], name: " মধ্যপাড়া " }, { point: [0, 0], name: 123 }];
  const points = readSavedPoints({ getItem: () => JSON.stringify(entries) });
  assert.deepEqual(points, [
    { point: [25, 89], name: "" }, { point: [24, 90], name: "মধ্যপাড়া" }, { point: [0, 0], name: "" }
  ]);
});

test("normalizes rounded coordinates and wrapped map clicks", () => {
  assert.deepEqual(normalizePoint(25.550094, 89.065614), [25.55009, 89.06561]);
  assert.deepEqual(normalizePoint(-0.000001, 179.999999), [0, -180]);
  assert.deepEqual(normalizePoint(25, 449.06561), [25, 89.06561]);
  assert.deepEqual(normalizePoint(25, -539.999999), [25, -180]);
});

test("identifies the same saved place at either date-line longitude", () => {
  assert.equal(savedPointID([24.123456, 180]), savedPointID([24.12346, -180]));
  assert.notEqual(savedPointID([24.1235, 180]), savedPointID([24.1234, 180]));
});

test("rejects malformed backup files without accepting a subset of their values", () => {
  assert.throws(() => parseSavedBackup("{}"), TypeError);
  assert.throws(() => parseSavedBackup('[[25,89], [91,0]]'), TypeError);
  assert.throws(() => parseSavedBackup("invalid"));
  assert.deepEqual(parseSavedBackup('[[25.123456,180]]'), [{ point: [25.12346, -180], name: "" }]);
});

test("requires space for new bookmarks and allows existing bookmarks to be updated", () => {
  const full = Array.from({ length: 20 }, (_, i) => ({ point: [i, 0], name: String(i) }));
  assert.equal(savePoint(full, [20, 0], "New"), null);
  const updated = savePoint(full, [5, 0], "  Renamed  ");
  assert.equal(updated.length, 20);
  assert.deepEqual(updated[0], { point: [5, 0], name: "Renamed" });
  assert.deepEqual(savePoint(full, [5, 0], "")[0], full[5]);
  assert.equal(savePoint(full, [5, 0], "a".repeat(70))[0].name, "a".repeat(60));
  assert.deepEqual(savePoint(full.slice(1), [20, 0], "New")[0], { point: [20, 0], name: "New" });
});

test("stores canonical coordinates when refreshing a legacy bookmark", () => {
  const current = [{ point: [25.55009, -180], name: "Home" }];
  const saved = savePoint(current, [25.550094, 179.999999], "");
  assert.deepEqual(saved, current);
});

test("trims saved names without splitting characters at the length limit", () => {
  const prefix = "a".repeat(59);
  const icon = "\u{1F4CD}";
  assert.equal(savePoint([], [25, 89], prefix + icon)[0].name, prefix);
  const stored = parseSavedBackup(JSON.stringify([{ point: [25, 89], name: prefix.slice(1) + icon }]));
  assert.equal(stored[0].name, prefix.slice(1) + icon);
});

test("keeps a name stable when the limit falls on whitespace", () => {
  const prefix = "a".repeat(59);
  const saved = savePoint([], [25, 89], prefix + " more");
  assert.equal(saved[0].name, prefix);
  assert.deepEqual(readSavedPoints({ getItem: () => JSON.stringify(saved) }), saved);
});

test("retains existing names and capacity when merging a backup", () => {
  const current = [{ point: [25, 180], name: "Existing" }];
  const incoming = [{ point: [25, -180], name: "Duplicate" },
    ...Array.from({ length: 20 }, (_, i) => ({ point: [i, 0], name: String(i) }))];
  const merged = mergeSavedPoints(current, incoming);
  assert.equal(merged.length, 20);
  assert.deepEqual(merged[0], current[0]);
  assert.deepEqual(merged.at(-1).point, [18, 0]);
});
