import test from "node:test";
import assert from "node:assert/strict";
import { activityRequest, readActivity, CloudRuntimeActivity, IDLE_WINDOW_MS } from "../src/runtime-activity.ts";
import { RenderActivityTouch } from "../src/render-activity.ts";

test("活動時間只接受有效 HMAC 及短期時間戳；狀態讀取不延長啟用期", async () => {
  const now = Date.now();
  assert.deepEqual(await readActivity(await activityRequest("https://worker.test/runtime-activity", "secret", "touch", now), "secret", now), { kind: "touch", at: now });
  assert.equal(await readActivity(await activityRequest("https://worker.test/runtime-activity", "wrong", "touch", now), "secret", now), undefined);
  assert.equal(await readActivity(await activityRequest("https://worker.test/runtime-activity", "secret", "touch", now - 121_000), "secret", now), undefined);
  let last = now - IDLE_WINDOW_MS + 1, touches = 0;
  const cloud = new CloudRuntimeActivity("https://worker.test/", "secret", async (request) => {
    const event = await readActivity(request as Request, "secret", now);
    assert.ok(event);
    if (event.kind === "touch") { last = event.at; touches++; }
    return Response.json({ lastActiveAt: last });
  });
  assert.equal(await cloud.shouldResume(now), true);
  assert.equal(await cloud.shouldResume(now + 1), false);
  assert.equal(touches, 0);
  await cloud.touch();
  assert.equal(touches, 1);
  assert.equal(await cloud.shouldResume(now), true);
});

test("活動合併仍補上最後一次真實操作，送完後不持續保活", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000 });
  const sent: URL[] = [];
  const activity = new RenderActivityTouch("https://render.test", 30_000, async (url) => { sent.push(new URL(String(url))); return new Response(null); });
  activity.touch();
  context.mock.timers.tick(10_000); activity.touch();
  context.mock.timers.tick(19_000); activity.touch();
  assert.equal(sent.length, 1);
  context.mock.timers.tick(1_000);
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.searchParams.get("discord_activity"), "129000");
  context.mock.timers.tick(60 * 60_000);
  assert.equal(sent.length, 2);
});
