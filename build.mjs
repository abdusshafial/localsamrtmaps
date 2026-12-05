import { mkdir, readFile, writeFile } from "node:fs/promises";
import { publicFiles } from "./assets.mjs";

const output = new URL("./dist/server/", import.meta.url);
const [categoryModule, locationsModule, lookupModule, snapshotModule, apiModule, assetEntries] = await Promise.all([
  readFile(new URL("./public/categories.js", import.meta.url), "utf8"),
  readFile(new URL("./public/locations.js", import.meta.url), "utf8"),
  readFile(new URL("./lookup.js", import.meta.url), "utf8"),
  readFile(new URL("./data/madhyapara-osm.json", import.meta.url), "utf8"),
  readFile(new URL("./api.js", import.meta.url), "utf8"),
  Promise.all(Object.entries(publicFiles).map(async ([path, { name, type }]) => [
    path,
    { type, body: await readFile(new URL(`./public/${name}`, import.meta.url), "utf8") }
  ]))
]);

const worker = `${categoryModule}
${locationsModule}
const localSnapshot = ${snapshotModule.trim()};
${lookupModule.replace(/^import .*\r?\n/gm, "")}
${apiModule.replace(/^import .*\r?\n/gm, "")}
const assets = ${JSON.stringify(Object.fromEntries(assetEntries))};
export default {
  fetch(request, env) {
    const db = {
      all: async (sql, ...values) => (await env.DB.prepare(sql).bind(...values).all()).results,
      run: (sql, ...values) => env.DB.prepare(sql).bind(...values).run(),
      first: (sql, ...values) => env.DB.prepare(sql).bind(...values).first()
    };
    return serve(request, db, (path) => Object.hasOwn(assets, path) ? assets[path] : null);
  }
};
`;
await mkdir(output, { recursive: true });
await writeFile(new URL("index.js", output), worker);
