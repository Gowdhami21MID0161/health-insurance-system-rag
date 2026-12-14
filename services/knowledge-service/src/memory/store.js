// BR-34 chat memory store: PostgreSQL + pgvector.
//   chat_threads   one row per chat (title, running summary, focus, 90-day expiry)          - short-term memory
//   chat_messages  every message with its embedding                                         - short-term window + recall
//   memories       NOTE (kept until deleted), FACT (learned automatically from what the user says, one per topic,
//                  kept until deleted) and CHAT_SUMMARY (one per chat, expires with it) - long-term memory.
//                  Every memory keeps the chat it came from (thread_id): deleting that chat forgets it too.
// Recall uses cosine distance (<=>) between the new message's embedding and stored embeddings of the same model.
// Connection: MEMORY_DATABASE_URL (postgres://user:password@host:5432/db).
import pg from 'pg';
import { logger, AppError } from '@ims/common';
import { getProviders } from '../providers/index.js';
import { localEmbedder } from '../providers/local/hashEmbedder.js';
import { MEMORY_RULES, expiryFrom } from '../domain/chatMemory.js';

let pool = null;
let ready = null;
let lastPurge = 0;

const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS chat_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  title text NOT NULL DEFAULT 'New chat',
  title_set boolean NOT NULL DEFAULT false,
  summary text NOT NULL DEFAULT '',
  summarized_count integer NOT NULL DEFAULT 0,
  focus jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_threads_user ON chat_threads (user_id, last_message_at DESC);
CREATE TABLE IF NOT EXISTS chat_messages (
  id bigserial PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  embedding vector,
  embedding_model text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_user ON chat_messages (user_id, id DESC);
CREATE INDEX IF NOT EXISTS chat_messages_thread ON chat_messages (thread_id, id);
CREATE TABLE IF NOT EXISTS memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('NOTE', 'CHAT_SUMMARY', 'FACT')),
  text text NOT NULL,
  thread_id uuid REFERENCES chat_threads(id) ON DELETE CASCADE,
  embedding vector,
  embedding_model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS memories_user ON memories (user_id, kind, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS memories_one_summary ON memories (thread_id) WHERE kind = 'CHAT_SUMMARY';
ALTER TABLE memories ADD COLUMN IF NOT EXISTS topic text;
ALTER TABLE memories DROP CONSTRAINT IF EXISTS memories_kind_check;
ALTER TABLE memories ADD CONSTRAINT memories_kind_check CHECK (kind IN ('NOTE', 'CHAT_SUMMARY', 'FACT'));
CREATE UNIQUE INDEX IF NOT EXISTS memories_one_fact_per_topic ON memories (user_id, topic) WHERE kind = 'FACT';
`;

/** Lets tests or other setups inject a pool-like object ({ query }). */
export function setMemoryPool(p) { pool = p; ready = Promise.resolve(); }

async function db() {
  if (!pool) {
    const url = process.env.MEMORY_DATABASE_URL;
    if (!url) throw new AppError(503, 'MEMORY_UNAVAILABLE', 'Chat memory database is not configured (MEMORY_DATABASE_URL).');
    pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 30_000 });
    pool.on('error', (err) => logger.warn({ err: err.message }, 'memory db pool error'));
  }
  if (!ready) {
    ready = pool.query(SCHEMA).then(() => logger.info('chat memory store ready (postgres + pgvector)'));
    ready.catch(() => { ready = null; });
  }
  try { await ready; } catch (err) {
    logger.error({ err: err.message }, 'chat memory store unavailable');
    throw new AppError(503, 'MEMORY_UNAVAILABLE', 'Chat memory is unavailable right now. Please try again in a minute.');
  }
  if (Date.now() - lastPurge > 10 * 60_000) { // BR-34: chats (with their messages and summaries) expire after 90 days
    lastPurge = Date.now();
    // expiry (90 days) removes old chats but keeps the notes and facts learned in them - only a delete forgets them
    pool.query("UPDATE memories SET thread_id = NULL WHERE kind IN ('NOTE', 'FACT') AND thread_id IN (SELECT id FROM chat_threads WHERE expires_at < now())")
      .then(() => pool.query('DELETE FROM chat_threads WHERE expires_at < now()')).catch(() => {});
  }
  return pool;
}

export async function memoryStoreReady() { await db(); return true; }

// ---------------------------------------------------------------- embeddings
// Open-source embeddings from Ollama (MEMORY_EMBED_MODEL, e.g. nomic-embed-text) give meaning-based recall;
// otherwise the RAG embedder, and the local hash embedder as the last fallback.
let ollamaDownUntil = 0;
async function ollamaEmbed(t) {
  const base = process.env.OLLAMA_BASE_URL; const model = process.env.MEMORY_EMBED_MODEL;
  if (!base || !model || Date.now() < ollamaDownUntil) return null;
  try {
    const r = await fetch(`${base.replace(/\/$/, '')}/api/embed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: t }), signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`ollama embed ${r.status}`);
    const v = (await r.json()).embeddings?.[0];
    return Array.isArray(v) && v.length ? { vector: v, model: `ollama:${model}` } : null;
  } catch (err) {
    ollamaDownUntil = Date.now() + 60_000;
    logger.warn({ err: err.message }, 'memory embeddings: Ollama unavailable, using the fallback embedder');
    return null;
  }
}

async function embed(text) {
  const t = String(text || '').slice(0, 4000);
  const o = await ollamaEmbed(t);
  if (o) return o;
  try {
    const e = getProviders().embedder;
    const [v] = await e.embed([t]);
    if (Array.isArray(v) && v.length) return { vector: v, model: e.model || e.name };
  } catch { /* the remote embedder is down: fall back to the local one so memory keeps working */ }
  const [v] = await localEmbedder.embed([t]);
  return { vector: v, model: localEmbedder.model };
}
const lit = (v) => `[${v.map((x) => Number(x).toFixed(6)).join(',')}]`;

// ---------------------------------------------------------------- mapping
const thread = (r) => r && ({
  id: r.id, userId: r.user_id, title: r.title, titleSet: r.title_set, summary: r.summary, summarizedCount: r.summarized_count,
  focus: r.focus || {}, createdAt: r.created_at, lastMessageAt: r.last_message_at, expiresAt: r.expires_at, messageCount: Number(r.message_count ?? 0),
});
const message = (r) => ({ id: String(r.id), chatId: r.thread_id, role: r.role, content: r.content, at: r.created_at, ...(r.meta || {}) });
const memory = (r) => ({ id: r.id, kind: r.kind, text: r.text, ...(r.topic ? { topic: r.topic } : {}), chatId: r.thread_id, createdAt: r.created_at, updatedAt: r.updated_at, ...(r.distance !== undefined ? { distance: Number(r.distance) } : {}) });

const THREAD_COLS = `t.*, (SELECT count(*) FROM chat_messages m WHERE m.thread_id = t.id) AS message_count`;

// ---------------------------------------------------------------- threads
export async function listThreads(userId, limit = 100) {
  const { rows } = await (await db()).query(`SELECT ${THREAD_COLS} FROM chat_threads t WHERE user_id = $1 ORDER BY last_message_at DESC LIMIT $2`, [userId, limit]);
  return rows.map(thread);
}

export async function getThread(userId, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
  const { rows } = await (await db()).query(`SELECT ${THREAD_COLS} FROM chat_threads t WHERE id = $1 AND user_id = $2`, [id, userId]);
  return thread(rows[0]);
}

/** A new chat carries the focus of the latest chat, so "how do I fix it?" still works after "New chat" (BR-34). */
export async function createThread(userId, title) {
  const p = await db();
  const prev = (await p.query('SELECT focus FROM chat_threads WHERE user_id = $1 ORDER BY last_message_at DESC LIMIT 1', [userId])).rows[0];
  const { rows } = await p.query(
    'INSERT INTO chat_threads (user_id, title, title_set, focus, expires_at) VALUES ($1, $2, $3, $4, $5) RETURNING *, 0 AS message_count',
    [userId, title || 'New chat', Boolean(title), JSON.stringify(prev?.focus || {}), expiryFrom()],
  );
  return thread(rows[0]);
}

export async function updateThread(t) {
  await (await db()).query(
    'UPDATE chat_threads SET title = $2, title_set = $3, summary = $4, summarized_count = $5, focus = $6, last_message_at = $7, expires_at = $8 WHERE id = $1',
    [t.id, t.title, t.titleSet, t.summary, t.summarizedCount, JSON.stringify(t.focus || {}), t.lastMessageAt, t.expiresAt],
  );
}

/** Deletes a chat with its messages, its summary and every note / fact learned in it (memories.thread_id cascades). */
export async function deleteThread(userId, id) {
  const p = await db();
  const forgotten = (await p.query("SELECT count(*)::int AS n FROM memories WHERE thread_id = $1 AND user_id = $2 AND kind IN ('NOTE', 'FACT')", [id, userId])).rows[0]?.n || 0;
  const { rowCount } = await p.query('DELETE FROM chat_threads WHERE id = $1 AND user_id = $2', [id, userId]);
  return rowCount > 0 ? { forgotten } : false;
}

// ---------------------------------------------------------------- messages
export async function addMessages(t, list) {
  const p = await db();
  for (const m of list) {
    const { content, role, at, ...meta } = m;
    const e = await embed(content);
    await p.query(
      'INSERT INTO chat_messages (thread_id, user_id, role, content, meta, embedding, embedding_model, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [t.id, t.userId, role, content, JSON.stringify(meta), lit(e.vector), e.model, at || new Date()],
    );
  }
}

export async function threadMessages(threadId) {
  const { rows } = await (await db()).query('SELECT * FROM chat_messages WHERE thread_id = $1 ORDER BY id', [threadId]);
  return rows.map(message);
}

/** The user's latest messages across ALL chats - the short-term window survives "New chat" (BR-34). */
export async function recentMessages(userId, limit = MEMORY_RULES.recentMessages) {
  const { rows } = await (await db()).query('SELECT * FROM (SELECT * FROM chat_messages WHERE user_id = $1 ORDER BY id DESC LIMIT $2) x ORDER BY id', [userId, limit]);
  return rows.map(message);
}

/** One continuous history for the single chat window: the latest messages of every chat, oldest first. */
export async function history(userId, limit = 80) {
  return recentMessages(userId, limit);
}

/** Earlier messages related to the new one (vector search), excluding the ones already in the short-term window. */
export async function relatedMessages(userId, text, { excludeFromId = null, limit = MEMORY_RULES.relatedMessages } = {}) {
  const e = await embed(text);
  const { rows } = await (await db()).query(
    `SELECT *, embedding <=> $2 AS distance FROM chat_messages
      WHERE user_id = $1 AND embedding_model = $3 AND role = 'user' AND ($4::bigint IS NULL OR id < $4)
      ORDER BY embedding <=> $2 LIMIT $5`,
    [userId, lit(e.vector), e.model, excludeFromId, limit * 3],
  );
  return rows.filter((r) => Number(r.distance) <= MEMORY_RULES.maxRecallDistance).slice(0, limit).map((r) => ({ ...message(r), distance: Number(r.distance) }));
}

// ---------------------------------------------------------------- long-term memories
export async function listMemories(userId) {
  const { rows } = await (await db()).query("SELECT * FROM memories WHERE user_id = $1 ORDER BY CASE kind WHEN 'NOTE' THEN 0 WHEN 'FACT' THEN 1 ELSE 2 END, updated_at DESC LIMIT 150", [userId]);
  return rows.map(memory);
}

export async function notes(userId) {
  const { rows } = await (await db()).query("SELECT * FROM memories WHERE user_id = $1 AND kind = 'NOTE' ORDER BY created_at DESC LIMIT $2", [userId, MEMORY_RULES.maxNotes]);
  return rows.map(memory);
}

export async function countNotes(userId) {
  const { rows } = await (await db()).query("SELECT count(*)::int AS n FROM memories WHERE user_id = $1 AND kind = 'NOTE'", [userId]);
  return rows[0].n;
}

export async function addNote(userId, text, threadId = null) {
  const e = await embed(text);
  const { rows } = await (await db()).query(
    "INSERT INTO memories (user_id, kind, text, thread_id, embedding, embedding_model) VALUES ($1, 'NOTE', $2, $3, $4, $5) RETURNING *",
    [userId, text, threadId, lit(e.vector), e.model],
  );
  return memory(rows[0]);
}

/** BR-34: a fact learned from what the user said; a newer fact on the same topic replaces the old one. */
export async function upsertFact(userId, topic, text, threadId = null) {
  const e = await embed(text);
  const { rows } = await (await db()).query(
    `INSERT INTO memories (user_id, kind, topic, text, thread_id, embedding, embedding_model) VALUES ($1, 'FACT', $2, $3, $4, $5, $6)
     ON CONFLICT (user_id, topic) WHERE kind = 'FACT' DO UPDATE SET text = EXCLUDED.text, thread_id = EXCLUDED.thread_id, embedding = EXCLUDED.embedding, embedding_model = EXCLUDED.embedding_model, updated_at = now()
     RETURNING *`,
    [userId, topic, text, threadId, lit(e.vector), e.model],
  );
  return memory(rows[0]);
}

export async function facts(userId) {
  const { rows } = await (await db()).query("SELECT * FROM memories WHERE user_id = $1 AND kind = 'FACT' ORDER BY updated_at DESC LIMIT $2", [userId, MEMORY_RULES.maxFacts]);
  return rows.map(memory);
}

export async function upsertChatSummary(userId, threadId, text) {
  const e = await embed(text);
  await (await db()).query(
    `INSERT INTO memories (user_id, kind, text, thread_id, embedding, embedding_model) VALUES ($1, 'CHAT_SUMMARY', $2, $3, $4, $5)
     ON CONFLICT (thread_id) WHERE kind = 'CHAT_SUMMARY' DO UPDATE SET text = EXCLUDED.text, embedding = EXCLUDED.embedding, embedding_model = EXCLUDED.embedding_model, updated_at = now()`,
    [userId, text, threadId, lit(e.vector), e.model],
  );
}

/** Summaries of OTHER chats: the latest one always (continuity) plus the most related ones (vector search). */
export async function relevantSummaries(userId, text, excludeThreadId) {
  const p = await db();
  const e = await embed(text);
  const latest = (await p.query("SELECT * FROM memories WHERE user_id = $1 AND kind = 'CHAT_SUMMARY' AND thread_id <> $2 ORDER BY updated_at DESC LIMIT 1", [userId, excludeThreadId])).rows;
  const related = (await p.query(
    "SELECT *, embedding <=> $3 AS distance FROM memories WHERE user_id = $1 AND kind = 'CHAT_SUMMARY' AND thread_id <> $2 AND embedding_model = $4 ORDER BY embedding <=> $3 LIMIT $5",
    [userId, excludeThreadId, lit(e.vector), e.model, MEMORY_RULES.pastChatSummaries],
  )).rows;
  const seen = new Set();
  return [...latest, ...related].filter((r) => (seen.has(r.id) ? false : seen.add(r.id))).slice(0, MEMORY_RULES.pastChatSummaries).map(memory);
}

export async function deleteMemory(userId, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return false;
  const { rowCount } = await (await db()).query('DELETE FROM memories WHERE id = $1 AND user_id = $2', [id, userId]);
  return rowCount > 0;
}
