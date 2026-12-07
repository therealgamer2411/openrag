'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeWorkerReputation, wilsonLowerBound } = require('../lib/worker-reputation');

test('reputation uses only coordinator-recorded attributable outcomes for one worker', () => {
  const attempts = [
    { workerId: 'a', outcome: 'completed', elapsedMs: 100 },
    { workerId: 'a', outcome: 'completed', elapsedMs: 300 },
    { workerId: 'a', outcome: 'failed', elapsedMs: 200 },
    { workerId: 'a', outcome: 'lease_expired', elapsedMs: 500 },
    { workerId: 'a', outcome: 'coordinator_restart', elapsedMs: null },
    { workerId: 'b', outcome: 'failed', elapsedMs: 900 }
  ];
  const result = summarizeWorkerReputation(attempts, { workerId: 'a' });
  assert.equal(result.attempts, 5);
  assert.equal(result.attributableAttempts, 4);
  assert.equal(result.completed, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.leaseExpired, 1);
  assert.equal(result.coordinatorInterrupted, 1);
  assert.equal(result.successRate, 0.5);
  assert.equal(result.meanObservedWallTimeMs, 275);
  assert.equal(result.reputationStatus, 'insufficient-sample');
  assert.equal(result.grantsPrivileges, false);
  assert.equal(result.authorizesScheduling, false);
});

test('reputation remains unavailable with no attributable observations', () => {
  const result = summarizeWorkerReputation([
    { workerId: 'a', outcome: 'coordinator_restart', elapsedMs: null }
  ], { workerId: 'a' });
  assert.equal(result.successRate, null);
  assert.equal(result.conservativeSuccessRate, null);
  assert.equal(result.meanObservedWallTimeMs, null);
});

test('conservative success estimate penalizes small samples', () => {
  const one = wilsonLowerBound(1, 1);
  const many = wilsonLowerBound(100, 100);
  assert.ok(one < many);
  assert.ok(one > 0);
  assert.ok(many < 1);
});

test('malformed inputs do not create fabricated reputation', () => {
  const result = summarizeWorkerReputation(null);
  assert.equal(result.attempts, 0);
  assert.equal(result.successRate, null);
  assert.equal(result.reputationStatus, 'insufficient-sample');
});
