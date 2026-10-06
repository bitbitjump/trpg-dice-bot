const STRING = 3;
const INTEGER = 4;
const BOOLEAN = 5;
const SUBCOMMAND = 1;

export const COMMANDS = [
  {
    name: "r",
    description: "公開擲骰",
    options: rollOptions(),
  },
  {
    name: "sr",
    description: "暗骰；結果只有你看得到",
    options: rollOptions(),
  },
  {
    name: "table",
    description: "管理及使用自訂骰表",
    options: [
      {
        type: SUBCOMMAND,
        name: "import",
        description: "開始多行訊息匯入",
        options: [
          { type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 },
          { type: BOOLEAN, name: "replace", description: "明確覆寫同名骰表", required: false },
        ],
      },
      {
        type: SUBCOMMAND,
        name: "roll",
        description: "擲自訂骰表",
        options: [
          { type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 },
          { type: INTEGER, name: "times", description: "執行次數（1-20）", required: false, min_value: 1, max_value: 20 },
        ],
      },
      { type: SUBCOMMAND, name: "list", description: "列出此伺服器的骰表" },
      {
        type: SUBCOMMAND,
        name: "show",
        description: "查看骰表摘要與條目",
        options: [{ type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 }],
      },
      {
        type: SUBCOMMAND,
        name: "delete",
        description: "刪除骰表（需要管理伺服器權限）",
        options: [
          { type: STRING, name: "name", description: "骰表名稱", required: true, max_length: 100 },
          { type: BOOLEAN, name: "confirm", description: "確認刪除", required: true },
        ],
      },
    ],
  },
  {
    name: "privacy",
    description: "查看機器人的資料保存與隱私說明",
  },
];

function rollOptions(): unknown[] {
  return [
    { type: STRING, name: "expression", description: "例如 4d6kh3、1d6!、10d6>=5", required: true, max_length: 500 },
    { type: INTEGER, name: "times", description: "執行次數（1-20）", required: false, min_value: 1, max_value: 20 },
    {
      type: STRING,
      name: "display",
      description: "顯示方式",
      required: false,
      choices: [
        { name: "精簡", value: "compact" },
        { name: "完整", value: "verbose" },
      ],
    },
    { type: STRING, name: "comment", description: "擲骰原因或標籤", required: false, max_length: 200 },
  ];
}
