import { promises as fs } from "node:fs";
import path from "node:path";

import { getDatabase, runInTransaction } from "../storage/database.js";

export type Reminder = {
  id: number;
  text: string;
  due: string | null;
  createdAt: string;
  completed: boolean;
  completedAt: string | null;
};

type ReminderStore = {
  nextId: number;
  reminders: Reminder[];
};

const DATA_DIR = path.resolve("data");
const LEGACY_REMINDERS_FILE = path.join(DATA_DIR, "reminders.json");
const DEFAULT_STORE: ReminderStore = {
  nextId: 1,
  reminders: [],
};

let reminderMigrationPromise: Promise<void> | null = null;

function normalizeLegacyStore(input: unknown): ReminderStore {
  if (!input || typeof input !== "object") {
    return { ...DEFAULT_STORE };
  }

  const candidate = input as Partial<ReminderStore>;
  const nextId =
    typeof candidate.nextId === "number" && candidate.nextId > 0
      ? Math.floor(candidate.nextId)
      : 1;
  const reminders = Array.isArray(candidate.reminders)
    ? candidate.reminders.filter((item) => item && typeof item === "object")
    : [];

  const normalizedReminders: Reminder[] = reminders
    .map((item) => {
      const reminder = item as Partial<Reminder>;
      if (
        typeof reminder.id !== "number" ||
        typeof reminder.text !== "string" ||
        typeof reminder.createdAt !== "string"
      ) {
        return null;
      }

      return {
        id: Math.floor(reminder.id),
        text: reminder.text,
        due: typeof reminder.due === "string" ? reminder.due : null,
        createdAt: reminder.createdAt,
        completed: Boolean(reminder.completed),
        completedAt:
          typeof reminder.completedAt === "string" ? reminder.completedAt : null,
      };
    })
    .filter((item): item is Reminder => item !== null);

  return {
    nextId: Math.max(
      nextId,
      normalizedReminders.reduce((maxId, reminder) => Math.max(maxId, reminder.id + 1), 1),
    ),
    reminders: normalizedReminders,
  };
}

async function ensureReminderMigration(): Promise<void> {
  if (!reminderMigrationPromise) {
    reminderMigrationPromise = migrateLegacyReminders();
  }

  await reminderMigrationPromise;
}

async function migrateLegacyReminders(): Promise<void> {
  const db = getDatabase();
  const countRow = db
    .prepare("SELECT COUNT(*) AS count FROM reminders")
    .get() as { count: number } | undefined;

  if ((countRow?.count ?? 0) > 0) {
    return;
  }

  let raw: string;
  try {
    raw = await fs.readFile(LEGACY_REMINDERS_FILE, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return;
    }

    throw error;
  }

  const parsed = JSON.parse(raw) as unknown;
  const store = normalizeLegacyStore(parsed);

  if (store.reminders.length === 0) {
    return;
  }

  runInTransaction(() => {
    const insertReminder = db.prepare(
      `
        INSERT INTO reminders (
          id,
          text,
          due,
          created_at,
          completed,
          completed_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `,
    );

    for (const reminder of store.reminders.sort((a, b) => a.id - b.id)) {
      insertReminder.run(
        reminder.id,
        reminder.text,
        reminder.due,
        reminder.createdAt,
        reminder.completed ? 1 : 0,
        reminder.completedAt,
      );
    }
  });
}

function mapReminderRow(row: {
  id: number;
  text: string;
  due: string | null;
  created_at: string;
  completed: number;
  completed_at: string | null;
}): Reminder {
  return {
    id: row.id,
    text: row.text,
    due: row.due,
    createdAt: row.created_at,
    completed: Boolean(row.completed),
    completedAt: row.completed_at,
  };
}

export async function createReminder(
  text: string,
  due: string | null,
): Promise<Reminder> {
  const trimmedText = text.trim();
  if (!trimmedText) {
    throw new Error("Reminder text cannot be empty");
  }

  const normalizedDue = due?.trim() ? due.trim() : null;
  await ensureReminderMigration();

  const db = getDatabase();
  const createdAt = new Date().toISOString();
  const insertResult = db
    .prepare(
      `
        INSERT INTO reminders (
          text,
          due,
          created_at,
          completed,
          completed_at
        )
        VALUES (?, ?, ?, 0, NULL)
      `,
    )
    .run(trimmedText, normalizedDue, createdAt);

  return {
    id: Number(insertResult.lastInsertRowid),
    text: trimmedText,
    due: normalizedDue,
    createdAt,
    completed: false,
    completedAt: null,
  };
}

export async function listReminders(includeCompleted = false): Promise<Reminder[]> {
  await ensureReminderMigration();

  const db = getDatabase();
  const rows = db
    .prepare(
      `
        SELECT id, text, due, created_at, completed, completed_at
        FROM reminders
        WHERE ? = 1 OR completed = 0
        ORDER BY id ASC
      `,
    )
    .all(includeCompleted ? 1 : 0) as Array<{
    id: number;
    text: string;
    due: string | null;
    created_at: string;
    completed: number;
    completed_at: string | null;
  }>;

  return rows.map(mapReminderRow);
}

export async function completeReminder(id: number): Promise<Reminder | null> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("Reminder id must be a positive integer");
  }

  await ensureReminderMigration();

  const db = getDatabase();
  const currentRow = db
    .prepare(
      `
        SELECT id, text, due, created_at, completed, completed_at
        FROM reminders
        WHERE id = ?
      `,
    )
    .get(id) as
    | {
        id: number;
        text: string;
        due: string | null;
        created_at: string;
        completed: number;
        completed_at: string | null;
      }
    | undefined;

  if (!currentRow) {
    return null;
  }

  const completedAt = new Date().toISOString();
  db.prepare(
    `
      UPDATE reminders
      SET completed = 1,
          completed_at = ?
      WHERE id = ?
    `,
  ).run(completedAt, id);

  return {
    id: currentRow.id,
    text: currentRow.text,
    due: currentRow.due,
    createdAt: currentRow.created_at,
    completed: true,
    completedAt,
  };
}
