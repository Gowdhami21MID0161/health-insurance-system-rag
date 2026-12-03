// BR-29 approval model lifecycle: trained on the seeded historical dataset plus claims the claims team has
// already decided (their features were stored at assessment time). Kept in memory; retrained on demand.
import { logger } from '@ims/common';
import { Claim } from '../models/Claim.js';
import { trainModel, summarizeModel, predictApproval, historicalClaims, approvalPatterns, claimFeatures } from '../domain/approvalModel.js';

let model = null;
let version = 0;

async function liveDecidedRows() {
  const decided = await Claim.find({ status: { $in: ['APPROVED', 'REJECTED'] }, 'aiAssessment.modelFeatures': { $exists: true } }, { status: 1, aiAssessment: 1 }).lean();
  return decided.map((c) => ({ ...c.aiAssessment.modelFeatures, approved: c.status === 'APPROVED' ? 1 : 0, source: 'live' }));
}

export async function trainingRows() {
  return [...historicalClaims(), ...(await liveDecidedRows())];
}

export async function retrain() {
  const rows = await trainingRows();
  version += 1;
  model = trainModel(rows, { version: `v${version}` });
  logger.info({ version: model.version, samples: model.samples, accuracy: model.accuracy, auc: model.auc }, 'Approval model trained');
  return model;
}

export async function getModel() {
  return model || retrain();
}

export async function modelSummary() {
  return summarizeModel(await getModel());
}

/** Features of a claim at assessment time (stored for future training) and the advisory prediction. */
export async function predictForClaim({ claim, purchase, customer, assessment }) {
  const docs = claim.supportingDocuments || [];
  const features = claimFeatures({
    areaType: customer?.areaType,
    claimType: claim.claimType,
    amount: claim.amount,
    policyAgeDays: purchase?.startDate ? (new Date(claim.incidentDate) - new Date(purchase.startDate)) / 86_400_000 : 0,
    monthsSinceLastClaim: assessment.claimHistory?.monthsSinceLast ?? null,
    docsComplete: !(assessment.missingDocuments || []).length && docs.every((d) => d.analysis?.status === 'ANALYZED' && d.analysis?.typeMatches !== false),
    ruleDecision: assessment.decision,
  });
  try {
    return { features, prediction: predictApproval(await getModel(), features) };
  } catch (err) {
    logger.warn({ err: err.message }, 'Approval model unavailable');
    return { features, prediction: null };
  }
}

export async function patterns() {
  return approvalPatterns(await trainingRows());
}
