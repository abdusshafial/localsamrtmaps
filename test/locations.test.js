import assert from "node:assert/strict";
import test from "node:test";
import { parsePoint } from "../public/locations.js";

test("parses signed decimals in ASCII and Bengali", () => {
  assert.deepEqual(parsePoint(" 25.55009 ", "+89.06561"), [25.55009, 89.06561]);
  assert.deepEqual(parsePoint("২৫.৫৫০০৯", "−৮৯.০৬৫৬১"), [25.55009, -89.06561]);
});
