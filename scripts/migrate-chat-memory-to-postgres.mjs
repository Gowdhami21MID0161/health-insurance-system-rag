// One-off: copy chats and memories saved by the earlier MongoDB chat store (ims_knowledge.chatconversations /
// chatmemories) into the PostgreSQL + pgvector memory store (BR-34). Safe to run twice: chats already copied are
// skipped (matched by user, title and first message time). The MongoDB copies are left untouched.
// Run inside the knowledge-service container:
//   docker cp scripts/migrate-chat-memory-to-postgres.mjs ims-knowledge-service:/tmp/migrate.mjs
//   docker exec -w /app/services/knowledge-service ims-knowledge-service node /tmp/migrate.mjs
import mongoose from '/app/node_modules/mongoose/index.js';
import * as store from '/app/services/knowledge-service/src/memory/store.js';
import { expiryFrom } from '/app/services/knowledge-service/src/domain/chatMemory.js';

await mongoose.connect(process.env.MONGO_URI);
const db = mongoose.connection.db;
let chats = 0; let msgs = 0; let notes = 0;
for (const c of await db.collection('chatconversations').find().toArray()) {
  const first = c.messages?.[0]?.at;
  const mine = await store.listThreads(c.userId, 500);
  if (mine.some((t) => t.title === c.title && first && Math.abs(new Date(t.createdAt) - new Date(c.createdAt || first)) < 1000)) continue;
  const t = await store.createThread(c.userId, c.title);
  Object.assign(t, { titleSet: true, summary: c.summary || '', summarizedCount: c.summarizedCount || 0, focus: c.focus || {}, lastMessageAt: c.lastMessageAt || new Date(), expiresAt: c.expiresAt || expiryFrom() });
  await store.addMessages(t, (c.messages || []).map(({ role, content, at, tools, sources, actions, engine }) => ({ role, content, at, tools, sources, actions, engine })));
  await store.updateThread(t);
  chats += 1; msgs += (c.messages || []).length;
}
for (const m of await db.collection('chatmemories').find({ kind: 'NOTE' }).toArray()) {
  if ((await store.notes(m.userId)).some((n) => n.text === m.text)) continue;
  await store.addNote(m.userId, m.text); notes += 1;
}
console.log(`copied ${chats} chats, ${msgs} messages, ${notes} notes to PostgreSQL`);
await mongoose.disconnect();
process.exit(0);
