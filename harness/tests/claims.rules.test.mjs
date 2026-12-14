import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transition, canTransition, TRANSITIONS, TransitionError } from '../../services/claims-service/src/domain/stateMachine.js';
import { claimViolation, claimNumber } from '../../services/claims-service/src/domain/eligibility.js';

const purchase = { userId: 'u1', status: 'ACTIVE', sumInsured: 500000, startDate: '2026-01-01T00:00:00Z', endDate: '2026-12-31T00:00:00Z' };
const now = new Date('2026-06-15T00:00:00Z');

test('BR-10 claims only on own ACTIVE purchase within coverage', () => {
  const ok = { purchase, userId: 'u1', incidentDate: '2026-06-01', amount: 1000, now };
  assert.equal(claimViolation(ok), null);
  assert.equal(claimViolation({ ...ok, userId: 'u2' }).status, 404);
  assert.equal(claimViolation({ ...ok, purchase: { ...purchase, status: 'PENDING_PAYMENT' } }).rule, 'BR-10');
  assert.equal(claimViolation({ ...ok, incidentDate: '2025-12-31' }).rule, 'BR-10');
  assert.equal(claimViolation({ ...ok, incidentDate: '2026-06-20' }).rule, 'BR-10', 'future incident');
});

test('BR-11 claim amount cannot exceed remaining sum insured', () => {
  const ok = { purchase, userId: 'u1', incidentDate: '2026-06-01', now };
  assert.equal(claimViolation({ ...ok, amount: 500000 }), null);
  assert.equal(claimViolation({ ...ok, amount: 500001 }).rule, 'BR-11');
  assert.equal(claimViolation({ ...ok, amount: 200000, approvedTotal: 400000 }).rule, 'BR-11');
});

test('BR-12 state machine allows only specified transitions', () => {
  const all = Object.keys(TRANSITIONS);
  const allowed = new Set(['DOCUMENTS_PENDING>SUBMITTED', 'SUBMITTED>UNDER_REVIEW', 'SUBMITTED>REJECTED', 'UNDER_REVIEW>APPROVED', 'UNDER_REVIEW>REJECTED', 'REJECTED>DOCUMENTS_PENDING', 'SUBMITTED>DOCUMENTS_PENDING']); // BR-32 reopen; APPROVED is terminal
  assert.throws(() => transition({ status: 'DOCUMENTS_PENDING', amount: 10 }, 'APPROVED', { approvedAmount: 5 }), (e) => e.rule === 'BR-12', 'admins cannot decide a claim still waiting for documents');
  for (const from of all) for (const to of all) assert.equal(canTransition(from, to), allowed.has(`${from}>${to}`), `${from} -> ${to}`);
  assert.throws(() => transition({ status: 'SUBMITTED', amount: 10 }, 'APPROVED', { approvedAmount: 5 }), (e) => e instanceof TransitionError && e.rule === 'BR-12');
  assert.throws(() => transition({ status: 'APPROVED', amount: 10 }, 'REJECTED', { reason: 'x'.repeat(20) }), (e) => e.rule === 'BR-12');
});

test('BR-13 decision data is mandatory and bounded', () => {
  const claim = { status: 'UNDER_REVIEW', amount: 1000 };
  assert.throws(() => transition(claim, 'APPROVED', { approvedAmount: 1001 }), (e) => e.rule === 'BR-13');
  assert.throws(() => transition(claim, 'APPROVED', { approvedAmount: 0 }), (e) => e.rule === 'BR-13');
  assert.throws(() => transition(claim, 'REJECTED', { reason: 'too short' }), (e) => e.rule === 'BR-13');
  assert.equal(transition(claim, 'APPROVED', { approvedAmount: 800 }).approvedAmount, 800);
});

test('BR-14 every transition produces an audit timeline entry with actor', () => {
  const at = new Date('2026-06-15T10:00:00Z');
  const patch = transition({ status: 'SUBMITTED', amount: 10 }, 'UNDER_REVIEW', { actorId: 'admin1', actorRole: 'ADMIN', note: 'docs ok', now: at });
  assert.deepEqual(patch.timelineEntry, { status: 'UNDER_REVIEW', at, actorId: 'admin1', actorRole: 'ADMIN', note: 'docs ok' });
  assert.match(claimNumber(42, at), /^CLM-2026-000042$/);
});

// ------------------------------------------------------------------ BR-32 fix and resubmit a rejected claim
test('BR-32 only the owner can reopen a REJECTED or not-yet-reviewed SUBMITTED claim, at most 3 times; APPROVED is final', async () => {
  const { reopenViolation, reopenPatch, MAX_REOPENS } = await import('../../services/claims-service/src/domain/resubmission.js');
  const rejected = { userId: 'u1', status: 'REJECTED', rejectionReason: 'Hospital bill total does not match the claim', reopenCount: 0 };
  assert.equal(reopenViolation({ claim: rejected, userId: 'u1' }), null);
  assert.equal(reopenViolation({ claim: rejected, userId: 'u2' }).status, 404, 'other customers cannot see the claim');
  assert.equal(reopenViolation({ claim: { ...rejected, status: 'APPROVED' }, userId: 'u1' }).rule, 'BR-32');
  assert.equal(MAX_REOPENS, 3);
  assert.equal(reopenViolation({ claim: { ...rejected, status: 'DOCUMENTS_PENDING' }, userId: 'u1' }).rule, 'BR-12', 'already editable');
  assert.equal(reopenViolation({ claim: { ...rejected, status: 'UNDER_REVIEW' }, userId: 'u1' }).rule, 'BR-32', 'claims team is reviewing');
  assert.equal(reopenViolation({ claim: { ...rejected, status: 'SUBMITTED' }, userId: 'u1' }), null, 'go back and edit before review');
  assert.match(reopenPatch({ ...rejected, status: 'SUBMITTED' }, { actorId: 'u1' }).timelineEntry.note, /before the claims team review/);
  assert.equal(reopenViolation({ claim: { ...rejected, reopenCount: MAX_REOPENS }, userId: 'u1' }).rule, 'BR-32', 'reopen limit');
  assert.ok(canTransition('REJECTED', 'DOCUMENTS_PENDING'));
  assert.ok(!canTransition('APPROVED', 'DOCUMENTS_PENDING'));
  const now = new Date('2026-12-10T10:00:00Z');
  const { fields, timelineEntry } = reopenPatch({ ...rejected, aiAssessment: { decision: 'NOT_ELIGIBLE', checks: [{ id: 'WAITING_PERIOD', label: 'Waiting period', status: 'FAIL', detail: 'not over' }, { id: 'IDENTITY', label: 'Patient identity', status: 'PASS', detail: 'ok' }] }, assessmentCount: 3 }, { actorId: 'u1', now });
  assert.equal(fields.status, 'DOCUMENTS_PENDING');
  assert.equal(fields.reopenCount, 1);
  assert.equal(fields.aiAssessment, undefined, 'old assessment cleared');
  assert.equal(fields.assessmentCount, 0);
  assert.deepEqual(fields.previousIssues.map((i) => i.id), ['WAITING_PERIOD'], 'failed checks kept so the customer knows what to fix');
  assert.ok(!('rejectionReason' in fields), 'rejection reason is kept so the customer knows what to fix');
  assert.equal(timelineEntry.actorRole, 'CUSTOMER');
  assert.match(timelineEntry.note, /Hospital bill total does not match/);
});

test('BR-32 claim details can be edited only while DOCUMENTS_PENDING and must still pass BR-10 / BR-11', async () => {
  const { claimUpdate } = await import('../../services/claims-service/src/domain/resubmission.js');
  const now = new Date('2026-12-10T10:00:00Z');
  const purchase = { userId: 'u1', status: 'ACTIVE', sumInsured: 300000, startDate: '2026-12-01T00:00:00Z', endDate: '2027-11-30T00:00:00Z' };
  const claim = { userId: 'u1', status: 'DOCUMENTS_PENDING', claimType: 'HOSPITALIZATION', incidentDate: new Date('2026-12-09T00:00:00Z'), amount: 15000, description: 'Fell from the stairs and was admitted.' };
  const ok = claimUpdate({ claim, userId: 'u1', body: { amount: 48500, incidentDate: '2026-12-10' }, purchase, now });
  assert.equal(ok.violation, undefined);
  assert.deepEqual(ok.changes, { amount: 48500, incidentDate: '2026-12-10' });
  assert.match(ok.summary, /amount 15000 -> 48500/);
  assert.deepEqual(claimUpdate({ claim, userId: 'u1', body: { amount: 15000 }, purchase, now }).changes, {}, 'unchanged values are ignored');
  assert.equal(claimUpdate({ claim, userId: 'u2', body: { amount: 1 }, purchase, now }).violation.status, 404);
  assert.equal(claimUpdate({ claim: { ...claim, status: 'REJECTED' }, userId: 'u1', body: { amount: 1000 }, purchase, now }).violation.rule, 'BR-32', 'reopen first');
  assert.equal(claimUpdate({ claim: { ...claim, status: 'SUBMITTED' }, userId: 'u1', body: { amount: 1000 }, purchase, now }).violation.status, 409);
  assert.equal(claimUpdate({ claim, userId: 'u1', body: { incidentDate: '2026-11-20' }, purchase, now }).violation.rule, 'BR-10', 'before the policy started');
  assert.equal(claimUpdate({ claim, userId: 'u1', body: { incidentDate: '2026-12-25' }, purchase, now }).violation.rule, 'BR-10', 'future date');
  assert.equal(claimUpdate({ claim, userId: 'u1', body: { amount: 300001 }, purchase, now }).violation.rule, 'BR-11');
  assert.equal(claimUpdate({ claim, userId: 'u1', body: { amount: 200000 }, purchase, approvedTotal: 150000, now }).violation.rule, 'BR-11', 'remaining sum insured');
});

test('BR-10 documents with a treatment date outside the coverage period are flagged before any AI assessment', async () => {
  const { documentCoverageIssue, documentCoverageIssues } = await import('../../services/claims-service/src/domain/eligibility.js');
  const purchase = { startDate: '2026-12-10T03:54:47Z', endDate: '2027-12-09T03:54:47Z' };
  const now = new Date('2026-12-10T12:00:00Z');
  const doc = (fields, fileName = '2-discharge-summary.pdf') => ({ id: fileName, fileName, analysis: { fields } });
  assert.equal(documentCoverageIssue({ doc: doc({ admissionDate: '2026-12-10' }), purchase, now }), null, 'admitted on the start date');
  assert.match(documentCoverageIssue({ doc: doc({ admissionDate: '2026-12-09' }), purchase, now }), /admitted 09 Dec 2026, before your cover started on 10 Dec 2026\. Your cover: 10 Dec 2026 to 09 Dec 2027/);
  assert.match(documentCoverageIssue({ doc: doc({ diagnosisDate: '2026-12-25' }), purchase, now }), /in the future/);
  assert.equal(documentCoverageIssue({ doc: doc({ admissionDate: null, billTotal: 100 }), purchase, now }), null, 'no date, nothing to check');
  assert.equal(documentCoverageIssue({ doc: doc({ admissionDate: '2026-12-09' }), purchase: null, now }), null, 'policy unavailable: the AI checks it later');
  const issues = documentCoverageIssues({ docs: [doc({ admissionDate: '2026-12-09' }), doc({ admissionDate: '2026-12-10' }, '3-final-hospital-bill.pdf')], purchase, now });
  assert.deepEqual(issues.map((i) => i.docId), ['2-discharge-summary.pdf']);
});
