import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { serve } from "./api.js";
import { publicFiles } from "./assets.mjs";

const dataDirectory = new URL("./.data/", import.meta.url);
await mkdir(dataDirectory, { recursive: true });
const sqlite = new DatabaseSync(process.env.LOCALPULSE_DB ?? fileURLToPath(new URL("reports.sqlite", dataDirectory)));
sqlite.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
const migration = await readFile(new URL("./drizzle/0000_reports.sql", import.meta.url), "utf8");
sqlite.exec("BEGIN IMMEDIATE");
try {
  if (sqlite.prepare("PRAGMA user_version").get().user_version === 0) {
    sqlite.exec(migration);
    sqlite.exec("PRAGMA user_version = 1");
  }
  sqlite.exec("COMMIT");
} catch (failure) {
  sqlite.exec("ROLLBACK");
  throw failure;
}

const db = {
  all: (sql, ...values) => sqlite.prepare(sql).all(...values),
  run: (sql, ...values) => sqlite.prepare(sql).run(...values),
  first: (sql, ...values) => sqlite.prepare(sql).get(...values)
};

const assets = async (pathname) => {
  if (!Object.hasOwn(publicFiles, pathname)) return null;
  const { name, type } = publicFiles[pathname];
  return { body: await readFile(new URL(`./public/${name}`, import.meta.url)), type };
};

const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(`http://${incoming.headers.host}${incoming.url}`);
    const hasBody = !["GET", "HEAD"].includes(incoming.method);
    const request = new Request(url, {
      method: incoming.method,
      headers: incoming.headers,
      ...(hasBody && { body: Readable.toWeb(incoming), duplex: "half" })
    });
    const response = await serve(request, db, assets);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (failure) {
    console.error(failure);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
});

const host = process.env.LOCALPULSE_HOST ?? "127.0.0.1";
server.listen(Number(process.env.PORT ?? 3000), host, () => {
  console.log(`LocalPulse · http://${host}:${server.address().port}`);
});
