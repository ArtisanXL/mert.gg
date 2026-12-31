/** The sample content in memory, behind the part of D1's interface that the MCP server uses. For tests. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readContent } from "../../scripts/lib/content.ts";
import { toStatements } from "../../scripts/lib/statements.ts";

const root = join(import.meta.dirname, "../..");

export async function sampleDatabase(): Promise<D1Database> {
  const sqlite = new DatabaseSync(":memory:");
  const migrations = join(root, "migrations");
  for (const file of readdirSync(migrations).sort()) sqlite.exec(readFileSync(join(migrations, file), "utf8"));
  for (const { sql, params } of toStatements(await readContent(join(root, "sample-content")))) {
    sqlite.prepare(sql).run(...params);
  }
  const statement = (sql: string, values: SQLInputValue[] = []) => ({
    bind: (...bound: SQLInputValue[]) => statement(sql, bound),
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    first: async (column?: string) => {
      const row = sqlite.prepare(sql).get(...values);
      return row === undefined ? null : column ? row[column] : row;
    },
  });
  return { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
}
