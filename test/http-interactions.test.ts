import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { createHttpInteractionHandler } from "../src/discord/http-interactions.ts";
import { verifyDiscordSignature } from "../src/discord/interaction-signature.ts";

test("Render signed HTTP entry preserves interaction types, deduplicates and rejects delayed cold operations", async (t) => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const key = hex(await crypto.subtle.exportKey("raw", keys.publicKey));
  const dispatched: any[] = [];
  const handler = createHttpInteractionHandler({ publicKey: key, applicationId: "123", dispatch: async (interaction) => { dispatched.push(interaction); } });
  const server = createServer((req, res) => { void handler(req, res); });
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  let sequence = 0n;
  async function send(type: number, opts: { age?: number; deadline?: number; app?: string; bad?: boolean; id?: string } = {}) {
    const now = Date.now();
    const id = opts.id ?? (((BigInt(now - (opts.age ?? 0)) - 1_420_070_400_000n) << 22n) + sequence++).toString();
    const body = JSON.stringify({ id, application_id: opts.app ?? "123", token: "token", type, data: { custom_id: "open-modal" } });
    const timestamp = String(Math.floor(now / 1_000));
    const signature = hex(await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(timestamp + body)));
    return { id, response: await fetch(base, { method: "POST", headers: { "X-Signature-Ed25519": opts.bad ? "00".repeat(64) : signature, "X-Signature-Timestamp": timestamp, "X-Dice-Deliver-By": String(opts.deadline ?? now + 1_500) }, body }) };
  }
  const first = await send(2);
  assert.equal(first.response.status, 202);
  assert.equal(await first.response.text(), "");
  assert.equal((await send(2, { id: first.id })).response.status, 202);
  for (const type of [3, 5, 4]) assert.equal((await send(type)).response.status, 202);
  assert.deepEqual(dispatched.map((item) => item.type), [2, 3, 5, 4]);
  assert.equal((await send(2, { age: 60_000 })).response.status, 409);
  assert.equal((await send(2, { deadline: Date.now() - 1 })).response.status, 409);
  assert.equal((await send(2, { bad: true })).response.status, 401);
  assert.equal((await send(2, { app: "someone-else" })).response.status, 403);
  assert.equal(dispatched.length, 4);
  const pong = (await send(1)).response;
  assert.deepEqual(await pong.json(), { type: 1 });
});

test("old signed timestamps cannot be replayed at either entry", async () => {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const key = hex(await crypto.subtle.exportKey("raw", keys.publicKey));
  const timestamp = String(Math.floor((Date.now() - 6 * 60_000) / 1_000));
  const signature = hex(await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(timestamp + "{}")));
  assert.equal(await verifyDiscordSignature("{}", key, signature, timestamp), false);
});

function hex(value: ArrayBuffer): string { return Buffer.from(value).toString("hex"); }
