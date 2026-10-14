import assert from "node:assert/strict";
import test from "node:test";
import { BoundedTaskQueue, QueueFullError } from "../src/concurrency/bounded-task-queue.ts";

test("重工作限制並行數且隊列額滿立即拒絕", async () => {
  const queue = new BoundedTaskQueue(1, 1);
  let release!: () => void;
  const blocker = new Promise<void>((resolve) => { release = resolve; });
  const first = queue.run(async () => { await blocker; return 1; });
  const second = queue.run(async () => 2);
  await assert.rejects(queue.run(async () => 3), QueueFullError);
  release();
  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
});

test("20 名玩家的重工作可並行但不超過設定上限", async () => {
  const queue = new BoundedTaskQueue(4, 40);
  let active = 0;
  let maximum = 0;
  const results = await Promise.all(Array.from({ length: 20 }, (_, index) => queue.run(async () => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active -= 1;
    return `player-${index}`;
  })));
  assert.equal(maximum, 4);
  assert.equal(new Set(results).size, 20);
});
