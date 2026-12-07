'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planWorkerCandidates } = require('../lib/worker-scheduler');

const reputation = (lower, count = 12) => ({
  reputationStatus: 'observational',
  attributableAttempts: count,
  conservativeSuccessRate: lower
});

test('planner excludes busy, stale, future, and runtime-incompatible workers', () => {
  const result = planWorkerCandidates({
    runtime: 'python', now: 100_000, heartbeatTimeoutMs: 60_000,
    workers: [
      { workerId: 'ready', supportedRuntimes: ['python'], lastSeenAt: 99_000, busy: false },
      { workerId: 'busy', supportedRuntimes: ['python'], lastSeenAt: 99_000, busy: true },
      { workerId: 'stale', supportedRuntimes: ['python'], lastSeenAt: 1 },
      { workerId: 'wrong-runtime', supportedRuntimes: ['javascript'], lastSeenAt: 99_000 },
      { workerId: 'future', supportedRuntimes: ['python'], lastSeenAt: 100_001 }
    ]
  });
  assert.deepEqual(result.candidates.map(item => item.workerId), ['ready']);
  assert.equal(result.eligibleCount, 1);
});

test('fairness takes priority and older idle workers are ranked first', () => {
  const result = planWorkerCandidates({
    runtime: 'javascript', now: 1000,
    workers: [
      { workerId: 'recent', supportedRuntimes: ['javascript'], lastSeenAt: 990, lastAssignedAt: 900, reputation: reputation(0.99) },
      { workerId: 'idle', supportedRuntimes: ['javascript'], lastSeenAt: 990, lastAssignedAt: 100, reputation: reputation(0.2) }
    ]
  });
  assert.deepEqual(result.candidates.map(item => item.workerId), ['idle', 'recent']);
});

test('reliability is only a tie-breaker for workers with adequate samples', () => {
  const result = planWorkerCandidates({
    runtime: 'python', now: 1000,
    workers: [
      { workerId: 'lower', supportedRuntimes: ['python'], lastSeenAt: 990, lastAssignedAt: 100, reputation: reputation(0.55) },
      { workerId: 'higher', supportedRuntimes: ['python'], lastSeenAt: 990, lastAssignedAt: 100, reputation: reputation(0.8) }
    ]
  });
  assert.deepEqual(result.candidates.map(item => item.workerId), ['higher', 'lower']);
});

test('insufficient reputation samples are neutral and stable by worker ID', () => {
  const result = planWorkerCandidates({
    runtime: 'python', now: 1000,
    workers: [
      { workerId: 'z-worker', supportedRuntimes: ['python'], lastSeenAt: 990, lastAssignedAt: null, reputation: reputation(0.99, 2) },
      { workerId: 'a-worker', supportedRuntimes: ['python'], lastSeenAt: 990, lastAssignedAt: null }
    ]
  });
  assert.deepEqual(result.candidates.map(item => item.workerId), ['a-worker', 'z-worker']);
  assert.equal(result.candidates[1].reliabilityLowerBound, null);
});

test('planner does not mutate worker inputs or dispatch tasks', () => {
  const workers = [{
    workerId: 'worker-1', supportedRuntimes: ['javascript'],
    lastSeenAt: 990, lastAssignedAt: null
  }];
  const before = structuredClone(workers);
  const result = planWorkerCandidates({ runtime: 'javascript', now: 1000, workers });
  assert.deepEqual(workers, before);
  assert.equal(result.dispatchesTasks, false);
  assert.equal(result.authorizesExecution, false);
});

test('runtime is required', () => {
  assert.throws(() => planWorkerCandidates({ workers: [] }), /runtime is required/);
});
