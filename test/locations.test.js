import assert from "node:assert/strict";
import test from "node:test";
import { parsePoint, readSavedPoints, savedPointKey } from "../public/locations.js";

test("parses signed decimals in ASCII and Bengali", () => {
  assert.deepEqual(parsePoint(" 25.55009 ", "+89.06561"), [25.55009, 89.06561]);
  assert.deepEqual(parsePoint("২৫.৫৫০০৯", "−৮৯.০৬৫৬১"), [25.55009, -89.06561]);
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
