/** Content in memory, behind the part of D1's interface that the Worker uses. For tests. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readContent } from "../../scripts/lib/content.ts";
import { toStatements } from "../../scripts/lib/statements.ts";

interface Prepared {
  bind(...values: SQLInputValue[]): Prepared;
  run(): unknown[];
  all(): Promise<{ results: unknown[] }>;
  first(column?: string): Promise<unknown>;
}

const root = join(import.meta.dirname, "../..");

export const sampleDatabase = () => databaseFrom(join(root, "sample-content"));

/** Loads each folder after the one before it, as `pnpm content:import` would. */
export async function databaseFrom(...folders: string[]): Promise<D1Database> {
  const sqlite = new DatabaseSync(":memory:");
  const migrations = join(root, "migrations");
  for (const file of readdirSync(migrations).sort()) sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  for (const folder of folders) {
    for (const { sql, params } of toStatements(await readContent(folder))) sqlite.prepare(sql).run(...params);
  }
  const statement = (sql: string, values: SQLInputValue[] = []): Prepared => ({
    bind: (...bound: SQLInputValue[]) => statement(sql, bound),
    run: () => sqlite.prepare(sql).all(...values),
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    first: async (column?: string) => {
      const row = sqlite.prepare(sql).get(...values);
      return row === undefined ? null : column ? row[column] : row;
    },
  });
  /** All or nothing, like D1. Runs in one go, so that two batches can't mix. */
  const batch = async (statements: Prepared[]) => {
    sqlite.exec("BEGIN");
    try {
      const results = statements.map((item) => ({ results: item.run() }));
      sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  };
  return { prepare: (sql: string) => statement(sql), batch } as unknown as D1Database;
}
