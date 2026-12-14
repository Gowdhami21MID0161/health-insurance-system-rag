import { randomUUID, createHash } from 'node:crypto';
import multer from 'multer';
import {
  audit, paginate, logger, AppError, BadRequest, NotFound, Conflict, RuleViolation,
} from '@ims/common';
import { ragConfig } from './config.js';
import { getProviders } from './providers/index.js';
import { KnowledgeDocument } from './models/KnowledgeDocument.js';
import { uploadViolation, sanitizeFileName, blobNameFor } from './domain/uploadRules.js';
import { DOCUMENT_STATUS } from './domain/constants.js';
import { enqueueIngestion, pendingJobs } from './ingestion/queue.js';
import { buildUserContext } from './retrieval/userContext.js';
import { answerQuestion } from './retrieval/retriever.js';
import { validateQuestion } from './domain/guardrails.js';
import { screenChatMessage } from './domain/guardrails.js';
import * as memoryStore from './memory/store.js';
import { learnWithRules, learnWithModel } from './chat/factLearner.js';
import { noteViolation, rememberIntent, titleFrom, messagesToFold, localSummary, clampSummary, expiryFrom, chatGist, MEMORY_RULES } from './domain/chatMemory.js';
import { runChat } from './chat/runner.js';
import { defaultDeps } from './chat/tools.js';
import { adminDeps } from './chat/adminTools.js';
import { getChatLlm, markChatLlmDown } from './chat/llm.js';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';

// ---------------------------------------------------------------- helpers
function receiveFile(req, res) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: ragConfig.maxUploadBytes, files: 1, fields: 5 },
  }).single('file');
  return new Promise((resolve, reject) => upload(req, res, (err) => {
    if (!err) return resolve();
    if (err.code === 'LIMIT_FILE_SIZE') return reject(new AppError(413, 'PAYLOAD_TOO_LARGE', `File exceeds the ${Math.round(ragConfig.maxUploadBytes / 1048576)} MB limit`));
    return reject(BadRequest(`Upload failed: ${err.message}`));
  }));
}

// Per-user question limit (GPT calls cost money). In-memory; use Redis when running several replicas.
const asked = new Map();
function checkRateLimit(userId) {
  const windowMs = 10 * 60_000;
  const now = Date.now();
  const recent = (asked.get(userId) || []).filter((t) => now - t < windowMs);
  if (recent.length >= ragConfig.questionsPerWindow) {
    throw new AppError(429, 'TOO_MANY_REQUESTS', 'You have asked many questions in a short time. Please wait a few minutes.');
  }
  recent.push(now);
  asked.set(userId, recent);
}

// ---------------------------------------------------------------- chatbot helpers (BR-33, BR-34, BR-35)
const chatSummary = (t) => ({ id: t.id, title: t.title, focus: t.focus || {}, messageCount: t.messageCount || 0, createdAt: t.createdAt, lastMessageAt: t.lastMessageAt, expiresAt: t.expiresAt });

async function ownChat(req) {
  const t = await memoryStore.getThread(req.user.id, req.params.chatId);
  if (!t) throw NotFound('Chat not found'); // BR-34: other people's chats do not exist for you
  return t;
}

async function saveNote(userId, text, threadId = null) {
  const v = noteViolation(text, await memoryStore.countNotes(userId));
  if (v) throw RuleViolation('BR-34', v);
  const note = await memoryStore.addNote(userId, String(text).trim(), threadId);
  audit('CHATBOT_NOTE_SAVED', { userId, memoryId: note.id });
  return note;
}

/** BR-34 short-term: fold older messages of a long chat into its running summary (model when available, else rules). */
async function foldSummary(thread) {
  if (thread.messageCount - (thread.summarizedCount || 0) <= MEMORY_RULES.foldAfter) return;
  const messages = await memoryStore.threadMessages(thread.id);
  const fold = messagesToFold({ messages, summarizedCount: thread.summarizedCount });
  if (!fold.length) return;
  let summary = null;
  const llm = getChatLlm();
  if (llm) {
    try {
      const transcript = fold.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n').slice(0, 12000);
      const reply = await llm.chatModel.invoke([
        new SystemMessage('Summarise this insurance chat in at most 8 short lines. Keep policy, claim and customer names / numbers, the problems discussed, what was advised and anything still open. Never include card, Aadhaar or PAN numbers.'),
        new HumanMessage(`Earlier summary:\n${thread.summary || '(none)'}\n\nChat:\n${transcript}`),
      ]);
      summary = clampSummary(typeof reply.content === 'string' ? reply.content : '');
    } catch (err) { markChatLlmDown(err); }
  }
  thread.summary = summary || localSummary(thread.summary, fold, thread.focus);
  thread.summarizedCount = (thread.summarizedCount || 0) + fold.length;
}

/** BR-34 long-term: one dated, embedded summary per chat, recalled in later chats. */
async function rememberChat(thread) {
  if (thread.messageCount < MEMORY_RULES.minMessagesForSummary) return;
  const messages = thread.summary ? [] : await memoryStore.threadMessages(thread.id);
  await memoryStore.upsertChatSummary(thread.userId, thread.id, chatGist({ ...thread, messages }, thread.lastMessageAt));
}

async function findDocument(id) {
  const doc = await KnowledgeDocument.findOne({ documentId: id });
  if (!doc) throw NotFound('Document not found');
  return doc;
}

// ---------------------------------------------------------------- handlers (keyed by operationId)
export const handlers = {
  async askAssistant(req, res) {
    checkRateLimit(req.user.id);
    const providers = getProviders();
    const context = await buildUserContext(req.user);
    const guardrail = validateQuestion(req.body.question, context); // BR-30: before any retrieval or model call
    if (guardrail.blocked) {
      audit('ASSISTANT_GUARDRAIL_BLOCKED', { category: guardrail.category, questionChars: req.body.question.length });
      return res.json({ answer: guardrail.message, grounded: false, citations: [], context, mode: providers.mode, guardrail });
    }
    const result = await answerQuestion({
      question: req.body.question.trim(),
      context,
      filter: req.body.planType ? { planType: req.body.planType } : {},
      providers,
      settings: ragConfig,
    });
    logger.info({ grounded: result.grounded, citations: result.citations.length, ...result.retrieval, questionChars: req.body.question.length }, 'assistant answered');
    const { retrieval, ...answer } = result;
    res.json({ ...answer, context, mode: providers.mode, guardrail });
  },

  async getAssistantContext(req, res) {
    res.json(await buildUserContext(req.user));
  },

  async uploadDocument(req, res) {
    await receiveFile(req, res);
    const { category, planType } = req.body || {};
    const v = uploadViolation({ file: req.file, category, planType: planType || undefined }, { maxBytes: ragConfig.maxUploadBytes });
    if (v?.rule) throw RuleViolation(v.rule, v.message);
    if (v) throw new AppError(v.status, v.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', v.message);

    const fileName = sanitizeFileName(req.file.originalname);
    const contentHash = createHash('sha256').update(req.file.buffer).digest('hex');
    const dupName = await KnowledgeDocument.findOne({ fileName }, { documentId: 1 });
    if (dupName) throw Conflict(`A document named "${fileName}" already exists. Delete it first or use Re-index.`);
    const dupContent = await KnowledgeDocument.findOne({ contentHash }, { fileName: 1 });
    if (dupContent) throw Conflict(`This file was already uploaded as "${dupContent.fileName}".`);

    const documentId = randomUUID();
    const blobName = blobNameFor(documentId, fileName);
    const { storage } = getProviders();
    const { url } = await storage.put(blobName, req.file.buffer, {
      contentType: 'application/pdf',
      metadata: { documentid: documentId, category, uploadedby: req.user.id },
    });
    let doc;
    try {
      doc = await KnowledgeDocument.create({
        documentId, fileName, blobUrl: url, blobName, uploadDate: new Date(), uploadedBy: req.user.id,
        category, planType: planType || null, status: DOCUMENT_STATUS.UPLOADED, sizeBytes: req.file.size, contentHash,
      });
    } catch (err) {
      await storage.delete(blobName).catch(() => {}); // compensate: no orphan blobs
      throw err;
    }
    audit('KNOWLEDGE_DOCUMENT_UPLOADED', { documentId, fileName, category, planType, sizeBytes: req.file.size });
    enqueueIngestion(documentId);
    res.status(202).json(doc);
  },

  async listDocuments(req, res) {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.category) filter.category = req.query.category;
    res.json(await paginate(KnowledgeDocument, filter, req.query, { sort: { uploadDate: -1 } }));
  },

  async getDocument(req, res) {
    res.json(await findDocument(req.params.id));
  },

  async deleteDocument(req, res) {
    const doc = await findDocument(req.params.id);
    if (doc.status === DOCUMENT_STATUS.PROCESSING) throw Conflict('Document is being indexed. Try again when processing finishes.');
    const { index, storage } = getProviders();
    const removedChunks = await index.deleteByDocument(doc.documentId); // BR-21: vectors
    await storage.delete(doc.blobName); //                                   BR-21: blob
    await KnowledgeDocument.deleteOne({ documentId: doc.documentId }); //    BR-21: metadata
    audit('KNOWLEDGE_DOCUMENT_DELETED', { documentId: doc.documentId, fileName: doc.fileName, removedChunks });
    res.status(204).end();
  },

  async reindexDocument(req, res) {
    const doc = await findDocument(req.params.id);
    if (doc.status === DOCUMENT_STATUS.PROCESSING) throw Conflict('Document is already being indexed');
    doc.status = DOCUMENT_STATUS.UPLOADED;
    doc.error = null;
    await doc.save();
    audit('KNOWLEDGE_DOCUMENT_REINDEX', { documentId: doc.documentId, fileName: doc.fileName });
    enqueueIngestion(doc.documentId);
    res.status(202).json(doc);
  },

  async searchKnowledge(req, res) {
    const { query, category, planType, top = 10 } = req.body;
    const { embedder, index } = getProviders();
    const [vector] = await embedder.embed([query]);
    const results = await index.search({ text: query, vector, filter: { category, planType }, top });
    res.json({
      query,
      results: results.map((r) => ({
        chunkId: r.chunkId, documentId: r.documentId, fileName: r.fileName, pageNumber: r.pageNumber,
        section: r.section, category: r.category, planType: r.planType || undefined, text: r.text,
        score: Math.round((r.relevance || 0) * 10000) / 10000,
      })),
    });
  },

  /** Service-to-service: policy wording for the claims AI assessment (BR-24). */
  async internalRetrievePassages(req, res) {
    const { query, planType, top = 5 } = req.body;
    const { embedder, index } = getProviders();
    const [vector] = await embedder.embed([query]);
    const results = await index.search({ text: query, vector, filter: planType ? { planType } : {}, top });
    res.json({
      query,
      results: results.map((r) => ({
        chunkId: r.chunkId, documentId: r.documentId, fileName: r.fileName, pageNumber: r.pageNumber,
        section: r.section, category: r.category, planType: r.planType || undefined, text: r.text,
        score: Math.round((r.relevance || 0) * 10000) / 10000,
      })),
    });
  },

  // ---------------------------------------------------------------- chatbot (CL-16, CL-17, AD-15, BR-33, BR-34, BR-35)
  async listChats(req, res) {
    res.json((await memoryStore.listThreads(req.user.id)).map(chatSummary));
  },

  async createChat(req, res) {
    // BR-34: reuse the latest chat if it is still empty, so clicking New chat twice does not pile up empty chats
    const [latest] = await memoryStore.listThreads(req.user.id, 1);
    const t = latest && !latest.messageCount && !req.body?.title ? latest : await memoryStore.createThread(req.user.id, req.body?.title?.trim());
    res.status(201).json({ ...chatSummary(t), summary: '', messages: [] });
  },

  async getChat(req, res) {
    const t = await ownChat(req);
    res.json({ ...chatSummary(t), summary: t.summary, messages: await memoryStore.threadMessages(t.id) });
  },

  /** CL-17: one continuous history for the single chat window - every chat's messages with chat dividers, and the memory. */
  async getChatHistory(req, res) {
    const limit = Math.min(Number(req.query.limit) || 80, 200);
    const [messages, chats, memories] = await Promise.all([memoryStore.history(req.user.id, limit), memoryStore.listThreads(req.user.id), memoryStore.listMemories(req.user.id)]);
    res.json({ messages, chats: chats.map(chatSummary), currentChatId: chats[0]?.id || null, memories });
  },

  async deleteChat(req, res) {
    const t = await ownChat(req);
    // BR-34: its messages, its summary and every note / fact learned in it are forgotten
    const gone = await memoryStore.deleteThread(req.user.id, t.id);
    audit('CHATBOT_CHAT_DELETED', { userId: req.user.id, chatId: t.id, memoriesForgotten: gone?.forgotten || 0 });
    res.status(204).end();
  },

  async sendChatMessage(req, res) {
    checkRateLimit(req.user.id);
    const thread = await ownChat(req);
    const message = req.body.message.trim();
    const now = new Date();
    const isAdmin = req.user.role === 'ADMIN';
    let reply;
    let memorySaved = null;
    let learned = [];
    const guard = screenChatMessage(message, { email: req.user.email, staff: isAdmin }); // BR-30 (BR-35: staff may name customers)
    const remember = guard.blocked ? null : rememberIntent(message);
    if (guard.blocked) {
      audit('CHATBOT_GUARDRAIL_BLOCKED', { userId: req.user.id, category: guard.category });
      reply = { role: 'assistant', content: guard.message, at: now, tools: [], sources: [], actions: [], engine: `guardrail:${guard.category}` };
    } else if (remember) {
      try {
        memorySaved = await saveNote(req.user.id, remember, thread.id);
        reply = { role: 'assistant', content: `Got it. I will remember this in all our chats: "${memorySaved.text}"`, at: now, tools: [], sources: [{ kind: 'MEMORY', label: 'Saved note', ref: memorySaved.id }], actions: [], engine: 'memory' };
      } catch (err) {
        reply = { role: 'assistant', content: `I did not save that. ${err.message}`, at: now, tools: [], sources: [], actions: [], engine: 'memory' };
      }
    } else {
      // BR-34: short-term = last messages across ALL chats + this chat's summary + focus (carried into new chats);
      // long-term = notes + latest / related earlier chat summaries + related earlier messages (pgvector).
      // BR-34: learn what the user says about themselves from every message (not only "remember that")
      learned = await learnWithRules({ userId: req.user.id, threadId: thread.id, message }).catch(() => []);
      const recent = await memoryStore.recentMessages(req.user.id);
      const [notes, facts, pastChats, related] = await Promise.all([
        memoryStore.notes(req.user.id),
        memoryStore.facts(req.user.id),
        memoryStore.relevantSummaries(req.user.id, message, thread.id),
        memoryStore.relatedMessages(req.user.id, message, { excludeFromId: recent[0]?.id || null }),
      ]);
      const deps = isAdmin ? adminDeps(req.user) : defaultDeps(req.user);
      deps.answerDocs = async (question) => answerQuestion({ question, context: await buildUserContext(req.user), providers: getProviders(), settings: ragConfig });
      const out = await runChat({
        message, chat: { messages: recent, summary: thread.summary, focus: thread.focus }, memory: { notes, facts, pastChats, related },
        customerName: req.user.name, now, admin: isAdmin, llm: getChatLlm(), onModelError: markChatLlmDown,
        ctx: { deps, saveNote: async (text) => { memorySaved = await saveNote(req.user.id, text, thread.id); return memorySaved; } },
      });
      reply = { role: 'assistant', content: out.content, at: new Date(), tools: out.tools, sources: out.sources, actions: out.actions, engine: out.engine };
      thread.focus = out.focus;
    }
    if (!thread.titleSet && !thread.messageCount) { thread.title = titleFrom(message); thread.titleSet = true; }
    await memoryStore.addMessages(thread, [{ role: 'user', content: message, at: now }, reply]);
    thread.messageCount += 2;
    thread.lastMessageAt = new Date();
    thread.expiresAt = expiryFrom(thread.lastMessageAt); // BR-34: 90 days after the last message
    await foldSummary(thread);
    await memoryStore.updateThread(thread);
    await rememberChat(thread);
    logger.info({ engine: reply.engine, tools: (reply.tools || []).map((t) => t.name), sources: (reply.sources || []).length }, 'chatbot answered');
    res.json({ reply, chat: chatSummary(thread), ...(memorySaved ? { memorySaved } : {}), ...(learned.length ? { learned } : {}) });
    // after the reply: the local model looks for anything else worth remembering (never slows the answer)
    if (!guard.blocked && !remember) void learnWithModel({ userId: req.user.id, threadId: thread.id, message, llm: getChatLlm(), skip: learned.map((f) => f.topic) });
  },

  async listChatMemories(req, res) {
    res.json(await memoryStore.listMemories(req.user.id));
  },

  async deleteChatMemory(req, res) {
    if (!(await memoryStore.deleteMemory(req.user.id, req.params.memoryId))) throw NotFound('Memory not found');
    audit('CHATBOT_MEMORY_DELETED', { userId: req.user.id, memoryId: req.params.memoryId });
    res.status(204).end();
  },

  async knowledgeStatus(req, res) {
    const p = getProviders();
    const [byStatus, indexStats] = await Promise.all([
      KnowledgeDocument.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      p.index.stats().catch((err) => ({ error: err.message })),
    ]);
    res.json({
      mode: p.mode,
      providers: { storage: p.storage.name, embeddings: p.embedder.name, index: p.index.name, answers: p.answerer.name },
      missingAzureVariables: p.mode !== 'azure' ? ragConfig.missingAzureVars : [],
      documents: Object.fromEntries(byStatus.map((x) => [x._id, x.count])),
      index: indexStats,
      pendingJobs: pendingJobs(),
      settings: { chunkSize: ragConfig.chunkSize, chunkOverlap: ragConfig.chunkOverlap, retrieveTopK: ragConfig.retrieveTopK, answerTopN: ragConfig.answerTopN },
    });
  },
};
