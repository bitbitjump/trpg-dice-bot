import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateScores,
  DIMENSIONS,
  emptyProfile,
  isCompleteProfile,
  normalizeProfile,
  PROFILE_QUESTIONS,
  scoreRanges,
} from "../src/profile/model.ts";

test("v0.40 題庫與五癮理論範圍保持一致", () => {
  assert.equal(PROFILE_QUESTIONS.length, 37);
  assert.deepEqual(scoreRanges(), {
    social: { min: -6, max: 27, questions: 19 },
    roleplay: { min: -3, max: 30, questions: 20 },
    mechanics: { min: 1, max: 13, questions: 8 },
    scenario: { min: -7, max: 25, questions: 14 },
    keeper: { min: -12, max: 31, questions: 21 },
  });
});

test("最低與最高習慣配分會各自正規化至 0 與 100", () => {
  for (const choose of [Math.min, Math.max] as const) {
    const profile = emptyProfile("測試者");
    for (const question of PROFILE_QUESTIONS) {
      const dimension = "social";
      const candidates = question.options.filter((candidate) => candidate.scores?.[dimension] !== undefined);
      if (candidates.length > 0) {
        const target = choose(...candidates.map((candidate) => candidate.scores![dimension]!));
        profile.answers[question.id] = candidates.find((candidate) => candidate.scores![dimension] === target)!.id;
      } else {
        profile.answers[question.id] = question.options[0].id;
      }
    }
    const score = calculateScores(profile).social;
    assert.equal(Math.round(score.habit), choose === Math.min ? 0 : 100);
  }
});

test("不合法的答案、排行及長文字不會進入保存資料", () => {
  const normalized = normalizeProfile({
    nickname: "x".repeat(100),
    color: "javascript:alert(1)",
    ranking: ["social", "social"],
    answers: { S01: "welcome", S02: "not-an-option", UNKNOWN: "x" },
    important: ["S01", "S01", "UNKNOWN"],
    details: { rpBuild: 99, notes: "n".repeat(3_000) },
  });
  assert.equal(normalized.nickname.length, 80);
  assert.equal(normalized.color, "#77BEBE");
  assert.deepEqual(normalized.ranking, [...DIMENSIONS]);
  assert.deepEqual(normalized.answers, { S01: "welcome" });
  assert.deepEqual(normalized.important, ["S01"]);
  assert.equal(normalized.details.rpBuild, 5);
  assert.equal(normalized.details.notes.length, 2_000);
  assert.equal(isCompleteProfile(normalized), false);
});
