'use strict';

function observedReliability(worker) {
  const reputation = worker && worker.reputation;
  if (!reputation || reputation.reputationStatus !== 'observational'
      || !Number.isFinite(reputation.conservativeSuccessRate)
      || !Number.isInteger(reputation.attributableAttempts)
      || reputation.attributableAttempts < 5) {
    return null;
  }
  return Math.max(0, Math.min(1, reputation.conservativeSuccessRate));
}

function planWorkerCandidates(options = {}) {
  const runtime = options.runtime;
  const workers = Array.isArray(options.workers) ? options.workers : [];
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const heartbeatTimeoutMs = Number.isFinite(options.heartbeatTimeoutMs)
    ? Math.max(1, options.heartbeatTimeoutMs) : 60_000;

  if (typeof runtime !== 'string' || !runtime.trim()) {
    throw new TypeError('runtime is required');
  }

  const candidates = [];
  const seen = new Set();
  for (const worker of workers) {
    if (!worker || typeof worker.workerId !== 'string' || !worker.workerId.trim()) continue;
    if (seen.has(worker.workerId)) continue;
    seen.add(worker.workerId);
    if (worker.busy === true) continue;
    if (!Array.isArray(worker.supportedRuntimes) || !worker.supportedRuntimes.includes(runtime)) continue;
    if (!Number.isFinite(worker.lastSeenAt) || now - worker.lastSeenAt > heartbeatTimeoutMs
        || worker.lastSeenAt > now) continue;

    const lastAssignedAt = Number.isFinite(worker.lastAssignedAt) ? worker.lastAssignedAt : null;
    candidates.push({
      workerId: worker.workerId,
      runtime,
      lastSeenAt: worker.lastSeenAt,
      lastAssignedAt,
      reliabilityLowerBound: observedReliability(worker),
      reliabilitySampleCount: worker.reputation && Number.isInteger(worker.reputation.attributableAttempts)
        ? worker.reputation.attributableAttempts : 0
    });
  }

  candidates.sort((a, b) => {
    // Fairness is primary: workers idle for longer are considered first.
    const aAssigned = a.lastAssignedAt === null ? Number.NEGATIVE_INFINITY : a.lastAssignedAt;
    const bAssigned = b.lastAssignedAt === null ? Number.NEGATIVE_INFINITY : b.lastAssignedAt;
    if (aAssigned !== bAssigned) return aAssigned - bAssigned;

    // Reliability is only a tie-breaker when both workers have adequate samples.
    if (a.reliabilityLowerBound !== null && b.reliabilityLowerBound !== null
        && a.reliabilityLowerBound !== b.reliabilityLowerBound) {
      return b.reliabilityLowerBound - a.reliabilityLowerBound;
    }
    return a.workerId.localeCompare(b.workerId);
  });

  return {
    runtime,
    generatedAt: new Date(now).toISOString(),
    candidates,
    eligibleCount: candidates.length,
    dispatchesTasks: false,
    authorizesExecution: false,
    trustBoundary: 'coordinator-observed-heartbeats-and-attempt-history'
  };
}

module.exports = { planWorkerCandidates };
