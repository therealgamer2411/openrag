'use strict';

const ATTRIBUTABLE_OUTCOMES = new Set(['completed', 'failed', 'lease_expired']);

function wilsonLowerBound(successes, total, z = 1.96) {
  if (!Number.isInteger(successes) || !Number.isInteger(total) || total <= 0 || successes < 0 || successes > total) return null;
  const p = successes / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (center - margin) / denominator);
}

function summarizeWorkerReputation(attempts, options = {}) {
  const list = Array.isArray(attempts) ? attempts : [];
  const workerId = options.workerId;
  const relevant = list.filter(item => item && typeof item === 'object'
    && (!workerId || item.workerId === workerId));
  const attributable = relevant.filter(item => ATTRIBUTABLE_OUTCOMES.has(item.outcome));
  const completed = attributable.filter(item => item.outcome === 'completed').length;
  const failed = attributable.filter(item => item.outcome === 'failed').length;
  const expired = attributable.filter(item => item.outcome === 'lease_expired').length;
  const interrupted = relevant.filter(item => item.outcome === 'coordinator_restart').length;
  const total = attributable.length;
  const durations = attributable.map(item => item.elapsedMs).filter(Number.isFinite);
  const pointRate = total ? completed / total : null;
  const conservativeRate = wilsonLowerBound(completed, total);

  return {
    workerId: workerId || null,
    attempts: relevant.length,
    attributableAttempts: total,
    completed,
    failed,
    leaseExpired: expired,
    coordinatorInterrupted: interrupted,
    successRate: pointRate,
    conservativeSuccessRate: conservativeRate,
    meanObservedWallTimeMs: durations.length
      ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
    measuredDurations: durations.length,
    reputationStatus: total < 5 ? 'insufficient-sample' : 'observational',
    grantsPrivileges: false,
    authorizesScheduling: false,
    trustBoundary: 'coordinator-recorded-attempt-outcomes'
  };
}

module.exports = { summarizeWorkerReputation, wilsonLowerBound };
