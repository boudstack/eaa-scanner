'use strict';

const { CHECKPOINTS, BY_KEY } = require('./checkpoints');

/**
 * Collapse all findings into a per-checkpoint status map and compute the
 * snapshot score.
 *
 * Category status:
 *   'fail'   if any finding for it is a fail
 *   'review' else if any finding is a review
 *   'pass'   otherwise
 *
 * Score = 100 - sum over non-pass categories of:
 *   weight            when status === 'fail'
 *   weight * 0.4      when status === 'review'
 * Floored at 0. This is an INTERNAL prioritisation number, not a compliance
 * metric — report copy must never present it as such.
 */
function computeCheckpointStatuses(findings) {
  const status = {};
  for (const cp of CHECKPOINTS) status[cp.key] = 'pass';

  for (const f of findings) {
    if (!(f.key in status)) continue;
    if (f.status === 'fail') {
      status[f.key] = 'fail';
    } else if (f.status === 'review' && status[f.key] !== 'fail') {
      status[f.key] = 'review';
    }
  }
  return status;
}

function computeScore(statuses) {
  let penalty = 0;
  for (const cp of CHECKPOINTS) {
    const st = statuses[cp.key];
    if (st === 'fail') penalty += cp.weight;
    else if (st === 'review') penalty += cp.weight * 0.4;
  }
  return Math.max(0, Math.round(100 - penalty));
}

function summarise(findings) {
  const statuses = computeCheckpointStatuses(findings);
  const score = computeScore(statuses);
  const failingCategories = CHECKPOINTS.filter((c) => statuses[c.key] === 'fail').length;
  const reviewCategories = CHECKPOINTS.filter((c) => statuses[c.key] === 'review').length;
  const autoDetectedIssues = findings.filter((f) => f.status === 'fail').length;

  return { statuses, score, failingCategories, reviewCategories, autoDetectedIssues };
}

/**
 * Pick the top N highest-weight FAILING categories for the detailed-examples
 * section (fail > review, then by weight).
 */
function topFailingCategories(statuses, n = 5) {
  return CHECKPOINTS.filter((c) => statuses[c.key] === 'fail' || statuses[c.key] === 'review')
    .sort((a, b) => {
      const rank = (k) => (statuses[k] === 'fail' ? 1 : 0);
      const ra = rank(a.key);
      const rb = rank(b.key);
      if (ra !== rb) return rb - ra;
      return b.weight - a.weight;
    })
    .slice(0, n);
}

module.exports = { computeCheckpointStatuses, computeScore, summarise, topFailingCategories, BY_KEY };
