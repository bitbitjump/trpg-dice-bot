// Node 24's built-in TS erasure; no package install needed for the dashboard deployment.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
const helper = await readFile(new URL("../src/discord/interaction-signature.ts", import.meta.url), "utf8");
const worker = await readFile(new URL("src/index.ts", import.meta.url), "utf8");
const combined = helper.replaceAll("export ", "") + "\n" + worker.replace(/^import[^\n]+\n/u, "");
await mkdir(new URL("dist/", import.meta.url), { recursive: true });
await writeFile(new URL("dist/worker.js", import.meta.url), stripTypeScriptTypes(combined));
console.log("Built wake-worker/dist/worker.js");
