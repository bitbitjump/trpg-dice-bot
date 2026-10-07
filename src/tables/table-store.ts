import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { normalizeTableName, type DiceTableEntry, type ParsedDiceTable } from "./table-parser.ts";

export type StoredDiceTable = Omit<ParsedDiceTable, "entries"> & {
  id: string;
  guildId: string;
  entries: Array<Omit<DiceTableEntry, "sourceLine">>;
};

export interface TableStore {
  list(guildId: string): Promise<StoredDiceTable[]>;
  get(guildId: string, name: string): Promise<StoredDiceTable | undefined>;
  save(
    guildId: string,
    userId: string,
    parsed: ParsedDiceTable,
    replace: boolean,
  ): Promise<{ table: StoredDiceTable; replaced: boolean }>;
  update(
    guildId: string,
    userId: string,
    originalName: string,
    parsed: ParsedDiceTable,
  ): Promise<StoredDiceTable>;
  delete(guildId: string, name: string): Promise<boolean>;
}

type DatabaseShape = { version: 1; tables: StoredDiceTable[] };

export class DiceTableStore implements TableStore {
  private writeQueue: Promise<void> = Promise.resolve();
  private readonly filePath: string;

  constructor(dataDirectory: string) {
    this.filePath = join(dataDirectory, "dice-tables.json");
  }

  async list(guildId: string): Promise<StoredDiceTable[]> {
    const database = await this.read();
    return database.tables
      .filter((table) => table.guildId === guildId)
      .sort((left, right) => left.displayName.localeCompare(right.displayName, "zh-Hant"));
  }

  async get(guildId: string, name: string): Promise<StoredDiceTable | undefined> {
    const normalizedName = normalizeTableName(name);
    return (await this.read()).tables.find(
      (table) => table.guildId === guildId && table.normalizedName === normalizedName,
    );
  }

  async save(
    guildId: string,
    userId: string,
    parsed: ParsedDiceTable,
    replace: boolean,
  ): Promise<{ table: StoredDiceTable; replaced: boolean }> {
    let result: { table: StoredDiceTable; replaced: boolean } | undefined;
    await this.enqueue(async () => {
      const database = await this.read();
      const index = database.tables.findIndex(
        (table) => table.guildId === guildId && table.normalizedName === parsed.normalizedName,
      );
      if (index >= 0 && !replace) throw new Error(`骰表「${parsed.displayName}」已存在；請使用 replace:true 明確覆寫`);
      const existing = index >= 0 ? database.tables[index]! : undefined;
      const table: StoredDiceTable = {
        displayName: parsed.displayName,
        normalizedName: parsed.normalizedName,
        diceExpression: parsed.diceExpression,
        minResult: parsed.minResult,
        maxResult: parsed.maxResult,
        entries: parsed.entries.map(({ start, end, content }) => ({ start, end, content })),
        id: existing?.id ?? randomUUID(),
        guildId,
      };
      if (index >= 0) database.tables[index] = table;
      else database.tables.push(table);
      await this.write(database);
      result = { table, replaced: index >= 0 };
    });
    return result!;
  }

  async delete(guildId: string, name: string): Promise<boolean> {
    let deleted = false;
    await this.enqueue(async () => {
      const database = await this.read();
      const normalizedName = normalizeTableName(name);
      const next = database.tables.filter(
        (table) => table.guildId !== guildId || table.normalizedName !== normalizedName,
      );
      deleted = next.length !== database.tables.length;
      if (deleted) await this.write({ ...database, tables: next });
    });
    return deleted;
  }

  async update(
    guildId: string,
    _userId: string,
    originalName: string,
    parsed: ParsedDiceTable,
  ): Promise<StoredDiceTable> {
    let result: StoredDiceTable | undefined;
    await this.enqueue(async () => {
      const database = await this.read();
      const originalNormalizedName = normalizeTableName(originalName);
      const index = database.tables.findIndex(
        (table) => table.guildId === guildId && table.normalizedName === originalNormalizedName,
      );
      if (index < 0) throw new Error(`找不到骰表「${originalName}」`);
      const collision = database.tables.findIndex(
        (table) => table.guildId === guildId && table.normalizedName === parsed.normalizedName,
      );
      if (collision >= 0 && collision !== index) throw new Error(`骰表「${parsed.displayName}」已存在`);
      const existing = database.tables[index]!;
      result = {
        displayName: parsed.displayName,
        normalizedName: parsed.normalizedName,
        diceExpression: parsed.diceExpression,
        minResult: parsed.minResult,
        maxResult: parsed.maxResult,
        entries: parsed.entries.map(({ start, end, content }) => ({ start, end, content })),
        id: existing.id,
        guildId,
      };
      database.tables[index] = result;
      await this.write(database);
    });
    return result!;
  }

  private async read(): Promise<DatabaseShape> {
    try {
      const text = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(text) as DatabaseShape;
      if (parsed.version !== 1 || !Array.isArray(parsed.tables)) throw new Error("資料格式不相容");
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, tables: [] };
      throw error;
    }
  }

  private async write(database: DatabaseShape): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(database, null, 2)}\n`, "utf8");
    await rename(temporary, this.filePath);
  }

  private async enqueue(operation: () => Promise<void>): Promise<void> {
    const next = this.writeQueue.then(operation, operation);
    this.writeQueue = next.catch(() => undefined);
    await next;
  }
}
