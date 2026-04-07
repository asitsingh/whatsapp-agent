import { getDatabase, runInTransaction } from "../storage/database.js";

export type ChatItem = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type MemoryFact = {
  key: string;
  value: string;
  confidence: number;
  updatedAt: string;
};

export type MemoryContext = {
  history: ChatItem[];
  summary: string | null;
  facts: MemoryFact[];
};

export type MemorySnapshot = {
  recentTurnCount: number;
  archivedSummaryCount: number;
  facts: MemoryFact[];
};

type ConversationTurnRow = {
  id: number;
  role: "user" | "assistant";
  content: string;
};

type SummaryRow = {
  summary: string;
};

type FactRow = {
  key: string;
  value: string;
  confidence: number;
  updated_at: string;
};

const MAX_RECENT_TURNS = 8;
const SUMMARY_TRIGGER_TURNS = 12;
const MAX_SUMMARY_CHUNKS = 3;
const MAX_FACTS = 5;

function normalizeSnippet(input: string, maxLength: number): string {
  const compact = input.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) {
    return compact;
  }

  return `${compact.slice(0, maxLength - 3).trimEnd()}...`;
}

function buildSummaryChunk(turns: ConversationTurnRow[]): string {
  return turns
    .map((turn) => {
      const label = turn.role === "user" ? "User" : "Assistant";
      const maxLength = turn.role === "user" ? 160 : 120;
      return `${label}: ${normalizeSnippet(turn.content, maxLength)}`;
    })
    .join("\n");
}

function extractFactValue(message: string, regex: RegExp): string | null {
  const match = message.match(regex);
  const value = match?.[1]?.trim();
  if (!value) {
    return null;
  }

  return normalizeSnippet(value, 160);
}

function extractCandidateFacts(
  message: string,
): Array<{ key: string; value: string; confidence: number }> {
  const patterns = [
    {
      key: "name",
      confidence: 0.95,
      regex: /\bmy name is ([^.?!\n]+)/i,
    },
    {
      key: "project_purpose",
      confidence: 0.85,
      regex: /\bthis project is (?:for|to) ([^.?!\n]+)/i,
    },
    {
      key: "goal",
      confidence: 0.85,
      regex: /\bmy (?:main )?goal is ([^.?!\n]+)/i,
    },
    {
      key: "learning_focus",
      confidence: 0.8,
      regex: /\b(?:i am|i'm) trying to understand ([^.?!\n]+)/i,
    },
    {
      key: "working_on",
      confidence: 0.75,
      regex: /\b(?:i am|i'm) working on ([^.?!\n]+)/i,
    },
    {
      key: "preference",
      confidence: 0.7,
      regex: /\bi prefer ([^.?!\n]+)/i,
    },
  ] as const;

  const facts: Array<{ key: string; value: string; confidence: number }> = [];

  for (const pattern of patterns) {
    const value = extractFactValue(message, pattern.regex);
    if (!value) {
      continue;
    }

    facts.push({
      key: pattern.key,
      value,
      confidence: pattern.confidence,
    });
  }

  return facts;
}

function mapFactRows(rows: FactRow[]): MemoryFact[] {
  return rows.map((row) => ({
    key: row.key,
    value: row.value,
    confidence: row.confidence,
    updatedAt: row.updated_at,
  }));
}

function rollUpConversation(sessionKey: string): void {
  const db = getDatabase();
  const countRow = db
    .prepare(
      `
        SELECT COUNT(*) AS count
        FROM conversation_turns
        WHERE session_id = ?
      `,
    )
    .get(sessionKey) as { count: number } | undefined;

  const rawTurnCount = countRow?.count ?? 0;
  if (rawTurnCount <= SUMMARY_TRIGGER_TURNS) {
    return;
  }

  const oldestKeepRow = db
    .prepare(
      `
        SELECT id
        FROM conversation_turns
        WHERE session_id = ?
        ORDER BY id DESC
        LIMIT 1 OFFSET ?
      `,
    )
    .get(sessionKey, MAX_RECENT_TURNS - 1) as { id: number } | undefined;

  if (!oldestKeepRow) {
    return;
  }

  const turnsToSummarize = db
    .prepare(
      `
        SELECT id, role, content
        FROM conversation_turns
        WHERE session_id = ?
          AND id < ?
        ORDER BY id ASC
      `,
    )
    .all(sessionKey, oldestKeepRow.id) as ConversationTurnRow[];

  if (turnsToSummarize.length === 0) {
    return;
  }

  const summary = buildSummaryChunk(turnsToSummarize);
  const firstTurnId = turnsToSummarize[0]?.id;
  const lastTurnId = turnsToSummarize.at(-1)?.id;

  if (!firstTurnId || !lastTurnId) {
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `
      INSERT INTO conversation_summaries (
        session_id,
        summary,
        from_turn_id,
        to_turn_id,
        created_at
      )
      VALUES (?, ?, ?, ?, ?)
    `,
  ).run(sessionKey, summary, firstTurnId, lastTurnId, now);

  db.prepare(
    `
      DELETE FROM conversation_turns
      WHERE session_id = ?
        AND id <= ?
    `,
  ).run(sessionKey, lastTurnId);
}

export function getMemoryContext(sessionKey: string, userId: string): MemoryContext {
  const db = getDatabase();

  const recentTurns = db
    .prepare(
      `
        SELECT role, content
        FROM conversation_turns
        WHERE session_id = ?
        ORDER BY id DESC
        LIMIT ?
      `,
    )
    .all(sessionKey, MAX_RECENT_TURNS) as Array<{
    role: "user" | "assistant";
    content: string;
  }>;

  const summaryRows = db
    .prepare(
      `
        SELECT summary
        FROM conversation_summaries
        WHERE session_id = ?
        ORDER BY id DESC
        LIMIT ?
      `,
    )
    .all(sessionKey, MAX_SUMMARY_CHUNKS) as SummaryRow[];

  const factRows = db
    .prepare(
      `
        SELECT key, value, confidence, updated_at
        FROM memory_facts
        WHERE user_id = ?
        ORDER BY confidence DESC, updated_at DESC
        LIMIT ?
      `,
    )
    .all(userId, MAX_FACTS) as FactRow[];

  return {
    history: recentTurns.reverse(),
    summary:
      summaryRows.length > 0
        ? summaryRows
            .reverse()
            .map((row) => row.summary)
            .join("\n---\n")
        : null,
    facts: mapFactRows(factRows),
  };
}

export function recordConversationExchange(
  sessionKey: string,
  userId: string,
  userMessage: string,
  assistantReply: string,
): void {
  const db = getDatabase();
  const now = new Date().toISOString();

  runInTransaction(() => {
    const userInsert = db
      .prepare(
        `
          INSERT INTO conversation_turns (session_id, role, content, created_at)
          VALUES (?, ?, ?, ?)
        `,
      )
      .run(sessionKey, "user", userMessage, now);

    const userTurnId = Number(userInsert.lastInsertRowid);

    db.prepare(
      `
        INSERT INTO conversation_turns (session_id, role, content, created_at)
        VALUES (?, ?, ?, ?)
      `,
    ).run(sessionKey, "assistant", assistantReply, now);

    const facts = extractCandidateFacts(userMessage);
    for (const fact of facts) {
      db.prepare(
        `
          INSERT INTO memory_facts (
            user_id,
            key,
            value,
            confidence,
            source_turn_id,
            updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, key) DO UPDATE SET
            value = excluded.value,
            confidence = excluded.confidence,
            source_turn_id = excluded.source_turn_id,
            updated_at = excluded.updated_at
        `,
      ).run(
        userId,
        fact.key,
        fact.value,
        fact.confidence,
        userTurnId,
        now,
      );
    }

    rollUpConversation(sessionKey);
  });
}

export function clearHistory(sessionKey: string): void {
  const db = getDatabase();

  runInTransaction(() => {
    db.prepare("DELETE FROM conversation_turns WHERE session_id = ?").run(sessionKey);
    db.prepare("DELETE FROM conversation_summaries WHERE session_id = ?").run(sessionKey);
  });
}

export function getMemorySnapshot(
  sessionKey: string,
  userId: string,
): MemorySnapshot {
  const db = getDatabase();

  const recentTurnCountRow = db
    .prepare(
      `
        SELECT COUNT(*) AS count
        FROM conversation_turns
        WHERE session_id = ?
      `,
    )
    .get(sessionKey) as { count: number } | undefined;

  const archivedSummaryCountRow = db
    .prepare(
      `
        SELECT COUNT(*) AS count
        FROM conversation_summaries
        WHERE session_id = ?
      `,
    )
    .get(sessionKey) as { count: number } | undefined;

  const factRows = db
    .prepare(
      `
        SELECT key, value, confidence, updated_at
        FROM memory_facts
        WHERE user_id = ?
        ORDER BY confidence DESC, updated_at DESC
        LIMIT ?
      `,
    )
    .all(userId, MAX_FACTS) as FactRow[];

  return {
    recentTurnCount: recentTurnCountRow?.count ?? 0,
    archivedSummaryCount: archivedSummaryCountRow?.count ?? 0,
    facts: mapFactRows(factRows),
  };
}
