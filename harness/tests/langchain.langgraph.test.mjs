// LangChain / LangGraph orchestration (ADR-0006): the claim assessment StateGraph (BR-24, BR-31) and the
// assistant's RAG RunnableSequence (BR-16, BR-17, BR-20, BR-31). Uses LangChain's fake chat model: no network.
import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { runAssessment } from '../../services/claims-service/src/ai/claimAssessor.js';
import { llmFromChatModel, parseJsonReply } from '../../services/claims-service/src/ai/llm.js';
import { buildRagChain, PolicyRetriever } from '../../services/knowledge-service/src/retrieval/ragChain.js';
import { answererFromChatModel } from '../../services/knowledge-service/src/providers/azure/openai.js';
import { FALLBACK_ANSWER } from '../../services/knowledge-service/src/domain/constants.js';

// ------------------------------------------------------------------ claims: LangGraph
const NOW = new Date('2026-12-03T10:00:00Z');
const customer = { name: 'Ravi Kumar', dateOfBirth: '1990-05-15', status: 'ACTIVE', kycStatus: 'VERIFIED' };
const purchase = { id: 'p1', status: 'ACTIVE', category: 'INDIVIDUAL', policyName: 'Health Secure Individual', policyNumber: 'POL-IN-2026-00000001', sumInsured: 500000, startDate: '2026-06-01T00:00:00Z', endDate: '2027-05-31T00:00:00Z', addOns: [], insuredAge: 36 };
const doc = (documentType, fields) => ({ id: documentType, documentType, fileName: `${documentType}.pdf`, analysis: { status: 'ANALYZED', detectedType: documentType, typeMatches: true, fields, redFlags: [] } });
const claim = {
  claimType: 'HOSPITALIZATION', incidentDate: '2026-11-28', amount: 48500, description: 'Road accident, wrist fracture.',
  supportingDocuments: [
    doc('ID_PROOF', { patientName: 'Ravi Kumar', dateOfBirth: '1990-05-15' }),
    doc('DISCHARGE_SUMMARY', { patientName: 'Ravi Kumar', admissionDate: '2026-11-28', dischargeDate: '2026-12-01', diagnosis: 'Fracture of right wrist after road traffic accident', accident: true }),
    doc('HOSPITAL_BILL', { patientName: 'Ravi Kumar', billTotal: 48500 }),
  ],
};
const evidence = async () => [{ n: 1, fileName: 'IndividualHealth.pdf', pageNumber: 3, section: 'Coverage', snippet: 'Accidental hospitalisation is covered from day one.' }];
const fakeLlm = (reply) => llmFromChatModel(new FakeListChatModel({ responses: [reply] }), 'fake-chat');
const input = { customer, purchase, claim, approvedTotal: 0, now: NOW, evidenceFn: evidence };

test('BR-24 LangGraph: no model -> rules -> policy_evidence -> rule_summary', async () => {
  const out = await runAssessment({ ...input, llm: null });
  assert.equal(out.workflow.engine, 'langgraph');
  assert.deepEqual(out.workflow.steps.map((s) => s.split(':')[0]), ['rules', 'policy_evidence', 'rule_summary']);
  assert.equal(out.decision, 'ELIGIBLE');
  assert.equal(out.engine, 'rules');
  assert.equal(out.policyEvidence.length, 1);
});

test('BR-24 LangGraph: a LangChain chat model explains, but cannot change the decision or amount', async () => {
  const out = await runAssessment({ ...input, llm: fakeLlm('{"decision":"NOT_ELIGIBLE","recommendedAmount":1,"summary":"Your accident claim is covered [1].","concerns":["Confirm the bill matches the discharge dates"]}') });
  assert.deepEqual(out.workflow.steps.map((s) => s.split(':')[0]), ['rules', 'policy_evidence', 'explain', 'validate']);
  assert.equal(out.decision, 'ELIGIBLE');
  assert.notEqual(out.recommendedAmount, 1);
  assert.equal(out.summary, 'Your accident claim is covered [1].');
  assert.deepEqual(out.concerns, ['Confirm the bill matches the discharge dates']);
  assert.equal(out.engine, 'rules + fake-chat');
});

test('BR-31 LangGraph validate node drops model text with invented figures', async () => {
  const out = await runAssessment({ ...input, llm: fakeLlm('{"summary":"You will receive 99999 rupees.","concerns":["Bill of 77777 looks high","Check dates"]}') });
  assert.notEqual(out.summary, 'You will receive 99999 rupees.');
  assert.ok(out.workflow.steps.some((s) => s.includes('rejected') && s.includes('99999')));
  assert.deepEqual(out.concerns, ['Check dates']);
});

test('BR-24 LangGraph: model failure or non-JSON reply falls back to rule_summary', async () => {
  const out = await runAssessment({ ...input, llm: fakeLlm('not json at all') });
  assert.deepEqual(out.workflow.steps.map((s) => s.split(':')[0]), ['rules', 'policy_evidence', 'explain', 'rule_summary']);
  assert.equal(out.decision, 'ELIGIBLE');
  assert.ok(out.summary.length > 0);
  assert.deepEqual(parseJsonReply('Sure: {"a":1}'), { a: 1 });
});

// ------------------------------------------------------------------ knowledge: LangChain
const passage = (chunkId, text, o = {}) => ({ chunkId, text, relevance: 0.9, absolute: false, fileName: 'IndividualHealth.pdf', pageNumber: 4, section: 'Waiting periods', category: 'POLICY', planType: 'INDIVIDUAL', ...o });
const providers = (answerer, results = [passage('c1', 'Pre-existing diseases have a waiting period of 36 months.')]) => ({
  embedder: { name: 'fake-embed', embed: async (t) => t.map(() => [0.1, 0.2]) },
  index: { search: async () => results },
  answerer,
});
const settings = { retrieveTopK: 10, answerTopN: 5, minRelevance: 0.2 };
const context = { role: 'Client', policies: [{ planType: 'INDIVIDUAL', status: 'ACTIVE', policyNumber: 'POL-IN-2026-00000001' }] };
const chat = (reply) => answererFromChatModel(new FakeListChatModel({ responses: [reply] }), 'fake-chat');

test('LangChain PolicyRetriever returns reranked Documents with passage metadata (BR-20)', async () => {
  const r = new PolicyRetriever({ providers: providers(null, [passage('a', 'x', { relevance: 0.8 }), passage('b', 'y', { relevance: 0.9, planType: 'FAMILY' })]), context });
  const docs = await r.invoke('waiting period');
  assert.equal(docs[0].metadata.chunkId, 'a', 'active-policy boost ranks the owned plan first');
  assert.equal(docs[0].pageContent, 'x');
});

test('BR-16/17/31 LangChain RAG chain: grounded, cited, validated answer with a pipeline trace', async () => {
  const out = await buildRagChain({ providers: providers(chat('The waiting period for pre-existing diseases is 36 months [1].')), settings, context })
    .invoke({ question: 'What is the waiting period?', context });
  assert.equal(out.grounded, true);
  assert.equal(out.citations[0].fileName, 'IndividualHealth.pdf');
  assert.equal(out.pipeline.framework, 'langchain');
  assert.deepEqual(out.pipeline.steps.map((s) => s.split(':')[0]), ['retrieve', 'prompt', 'model', 'validate']);
});

test('BR-31 LangChain RAG chain removes sentences with unsupported figures', async () => {
  const out = await buildRagChain({ providers: providers(chat('The waiting period is 36 months [1]. The co-payment is 45% [1].')), settings, context })
    .invoke({ question: 'What is the waiting period?', context });
  assert.ok(out.answer.includes('36 months'));
  assert.ok(!out.answer.includes('45%'));
  assert.equal(out.validation.removedSentences, 1);
});

test('BR-16 LangChain evidence gate: no passages -> fallback, the model is never called', async () => {
  let called = false;
  const answerer = { name: 'spy', chatModel: null, generate: async () => { called = true; return 'x'; } };
  const out = await buildRagChain({ providers: providers(answerer, []), settings, context }).invoke({ question: 'Anything?', context });
  assert.equal(out.answer, FALLBACK_ANSWER);
  assert.equal(called, false);
  assert.ok(out.pipeline.steps[1].startsWith('evidence_gate'));
});

test('BR-16 LangChain chain: an uncited model answer becomes the fallback', async () => {
  const out = await buildRagChain({ providers: providers(chat('It is probably around two years.')), settings, context }).invoke({ question: 'Waiting period?', context });
  assert.equal(out.answer, FALLBACK_ANSWER);
  assert.equal(out.grounded, false);
});
