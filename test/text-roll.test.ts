import assert from "node:assert/strict";
import test from "node:test";
import { DiscordHandlers } from "../src/discord/handlers.ts";
import { parseTextRoll, rollTextDice } from "../src/discord/text-roll.ts";
import { SequenceRandomSource } from "../src/rng.ts";

test("純文字骰式沿用同一個擲骰引擎，支援算術、次數和明確註解", () => {
  const request = parseTextRoll("2 (2d6 + 3) * 2 # 傷害")!;
  assert.deepEqual(request, { expression: "(2d6 + 3) * 2", times: 2, comment: "傷害" });
  assert.equal(rollTextDice(request, new SequenceRandomSource([1, 2, 3, 4])),
    "**傷害**\n1# (3[1+2]+3)\\*2 = 12\n2# (7[3+4]+3)\\*2 = 20");
  assert.equal(parseTextRoll("6 4d6kh3")?.times, 6);
  assert.equal(parseTextRoll("2 d6")?.expression, "2 d6");
  assert.equal(parseTextRoll("1D6!")?.times, 1);
  assert.equal(parseTextRoll("10d6 >= 5")?.expression, "10d6 >= 5");
});

test("聊天、程式碼、引用、多行、純算術和錯誤骰式不會誤觸發", () => {
  for (const content of [
    "等一下要擲 2d6", "2d6 看一下", "昨天的骰式 2d6 # 參考",
    "2d6\n今天的行動", "```\n2d6\n```", "`2d6`", "> 2d6", "https://x.test/2d6",
    "2+3", "3D 模型", "2d1", "2d6 +", "0 2d6", "10001 2d6", "/sr 2d6",
  ]) assert.equal(parseTextRoll(content), undefined, content);
});

test("文字骰在整批超出安全預算時停止，不影響正常的 777d6", () => {
  assert.match(rollTextDice(parseTextRoll("777d6")!, { integer: () => 1 }), /^777\[/u);
  let draws = 0;
  assert.throws(() => rollTextDice(parseTextRoll("2 100000d6")!, { integer: () => { draws++; return 1; } }), /安全運算量/u);
  assert.equal(draws, 100_000);
});

test("只讓有效文字骰與明確擷取更新活動；公開回原訊息且不提及", async () => {
  const originalFetch = globalThis.fetch;
  const bodies: unknown[] = [];
  let approvalChecks = 0;
  let activity = 0;
  const usageChannels: string[] = [];
  let notePending = false;
  let savedNote: string | undefined;
  const handlers = new DiscordHandlers(
    "test", "app", {} as never, {} as never, {} as never,
    {
      hasNoteCapture: () => notePending,
      captureNoteMessage: async ({ content }: { content: string }) => { savedNote = content; notePending = false; return true; },
    } as never,
    { isGuildApproved: async (guildId: string) => { approvalChecks++; return guildId === "allowed"; } } as never,
    { noteChannel: (channelId: string) => usageChannels.push(channelId) } as never,
  );
  const event = { id: "message", guild_id: "allowed", channel_id: "channel", author: { id: "user" }, content: "2d6" };
  const dispatch = (overrides: Record<string, unknown> = {}) =>
    handlers.dispatch("MESSAGE_CREATE", { ...event, ...overrides }, () => { activity++; });
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://discord.com/api/v10/channels/channel/messages");
    assert.equal(init?.method, "POST");
    bodies.push(init?.body instanceof FormData ? init.body : JSON.parse(String(init?.body)));
    return Response.json({ id: "reply" });
  };
  try {
    await dispatch({ content: "普通聊天提到 2d6" });
    await dispatch({ author: { id: "bot", bot: true } });
    await dispatch({ webhook_id: "webhook" });
    await dispatch({ type: 7 });
    await dispatch({ guild_id: undefined });
    assert.equal(approvalChecks, 0);
    assert.equal(activity, 0);
    assert.deepEqual(usageChannels, []);
    await dispatch({ guild_id: "unapproved" });
    assert.equal(activity, 0);
    assert.deepEqual(bodies, []);

    await dispatch({ content: "2d6 # @everyone" });
    assert.equal(activity, 1);
    const short = bodies[0] as any;
    assert.match(short.content, /\[\d\+\d\] = \d+/u);
    assert.deepEqual(short.message_reference, { message_id: "message", fail_if_not_exists: false });
    assert.equal(short.nonce, "message");
    assert.equal(short.enforce_nonce, true);
    assert.deepEqual(short.allowed_mentions, { parse: [], replied_user: false });

    await dispatch({ id: "long-message", content: "2 777d6" });
    assert.equal(activity, 2);
    const long = bodies[1] as FormData;
    const payload = JSON.parse(String(long.get("payload_json")));
    assert.equal(payload.message_reference.message_id, "long-message");
    assert.equal(payload.nonce, "long-message");
    assert.equal(payload.enforce_nonce, true);
    assert.deepEqual(payload.allowed_mentions, { parse: [], replied_user: false });
    assert.match(await (long.get("files[0]") as File).text(), /1# .*\n2# /u);

    notePending = true;
    await dispatch({ content: "2d6" });
    assert.equal(savedNote, "2d6");
    assert.equal(activity, 3);
    assert.equal(bodies.length, 2, "a pending note capture takes precedence over text rolling");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
