'use strict';

function appendAttempt(task, now, outcome, options = {}) {
  if (!task.activeAttempt) return null;
  const active = task.activeAttempt;
  const finishedAt = options.unknownDuration ? null : (Number.isFinite(now) ? now : Date.now());
  const startedAt = Number.isFinite(active.startedAtMs) ? active.startedAtMs : null;
  const elapsedMs = startedAt !== null && finishedAt >= startedAt
    ? finishedAt - startedAt : null;
  const record = {
    workerId: active.workerId,
    phase: active.phase,
    runtime: active.runtime,
    startedAt: Number.isFinite(startedAt) ? new Date(startedAt).toISOString() : null,
    completedAt: Number.isFinite(finishedAt) ? new Date(finishedAt).toISOString() : null,
    elapsedMs,
    outcome,
    measurement: elapsedMs === null ? 'unavailable' : 'coordinator-wall-clock',
    billable: false,
    ...(options.reason ? { reason: options.reason } : {})
  };
  if (!task.resourceUsage || !Array.isArray(task.resourceUsage.attempts)) {
    task.resourceUsage = { version: 1, attempts: [] };
  }
  task.resourceUsage.attempts.push(record);
  task.activeAttempt = null;
  return record;
}

function summarizeResourceUsage(resourceUsage) {
  const attempts = resourceUsage && Array.isArray(resourceUsage.attempts)
    ? resourceUsage.attempts : [];
  const measured = attempts.filter(item => Number.isFinite(item.elapsedMs));
  return {
    attempts: attempts.length,
    completed: attempts.filter(item => item.outcome === 'completed').length,
    failed: attempts.filter(item => item.outcome === 'failed').length,
    expired: attempts.filter(item => item.outcome === 'lease_expired').length,
    interrupted: attempts.filter(item => item.outcome === 'coordinator_restart').length,
    measuredWallTimeMs: measured.reduce((sum, item) => sum + item.elapsedMs, 0),
    billableUnits: 0,
    trustLevel: 'coordinator-measured-wall-time-only'
  };
}

module.exports = { appendAttempt, summarizeResourceUsage };
