import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DATA_DIR = path.resolve("data");
const DATABASE_FILE = path.join(DATA_DIR, "agent.sqlite");

let database: DatabaseSync | null = null;

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS conversation_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversation_turns_session_id_id
      ON conversation_turns (session_id, id);

    CREATE TABLE IF NOT EXISTS conversation_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      from_turn_id INTEGER NOT NULL,
      to_turn_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversation_summaries_session_id_id
      ON conversation_summaries (session_id, id);

    CREATE TABLE IF NOT EXISTS memory_facts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      confidence REAL NOT NULL,
      source_turn_id INTEGER,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, key)
    );

    CREATE INDEX IF NOT EXISTS idx_memory_facts_user_id_updated_at
      ON memory_facts (user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      due TEXT,
      created_at TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      completed_at TEXT
    );
  `);
}

export function getDatabase(): DatabaseSync {
  if (!database) {
    mkdirSync(DATA_DIR, { recursive: true });
    database = new DatabaseSync(DATABASE_FILE);
    initializeSchema(database);
  }

  return database;
}

export function runInTransaction<T>(operation: () => T): T {
  const db = getDatabase();

  if (db.isTransaction) {
    return operation();
  }

  db.exec("BEGIN IMMEDIATE");

  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) {
      db.exec("ROLLBACK");
    }

    throw error;
  }
}
