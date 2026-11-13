import assert from "node:assert/strict";
import test from "node:test";
import { isDiscordUserActivity, RenderActivityTouch } from "../src/render-activity.ts";

test("真人 Discord 操作才更新 Render 活動時間", () => {
  assert.equal(isDiscordUserActivity("INTERACTION_CREATE", { member: { user: { bot: false } } }), true);
  assert.equal(isDiscordUserActivity("INTERACTION_CREATE", { user: { bot: false } }), true);
  assert.equal(isDiscordUserActivity("MESSAGE_CREATE", { author: { bot: false } }), false);
  assert.equal(isDiscordUserActivity("MESSAGE_CREATE", { author: { bot: true } }), false);
  assert.equal(isDiscordUserActivity("READY", { user: { bot: false } }), false);
});

test("活動觸發會走公開網址且限流，不會建立定時保活", async () => {
  const requests: URL[] = [];
  const touch = new RenderActivityTouch("https://dice.example/", 30_000, async (input) => {
    requests.push(new URL(String(input)));
    return new Response(null, { status: 200 });
  });
  assert.equal(touch.touch(100_000), true);
  assert.equal(touch.touch(110_000), false);
  assert.equal(touch.touch(130_000), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.length, 2);
  assert.equal(requests[0]!.origin, "https://dice.example");
  assert.equal(requests[0]!.pathname, "/healthz");
  assert.equal(requests[0]!.searchParams.get("discord_activity"), "100000");
});
