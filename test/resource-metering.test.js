'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { appendAttempt, summarizeResourceUsage } = require('../lib/resource-metering');

test('records coordinator-measured wall time without claiming CPU or billable usage', () => {
  const task = {
    activeAttempt: { workerId: 'worker-a', phase: 'execute', runtime: 'javascript', startedAtMs: 1000 },
    resourceUsage: { version: 1, attempts: [] }
  };
  const record = appendAttempt(task, 2750, 'completed');
  assert.equal(record.elapsedMs, 1750);
  assert.equal(record.measurement, 'coordinator-wall-clock');
  assert.equal(record.billable, false);
  assert.equal(task.activeAttempt, null);
  assert.equal(summarizeResourceUsage(task.resourceUsage).measuredWallTimeMs, 1750);
  assert.equal(summarizeResourceUsage(task.resourceUsage).billableUnits, 0);
});

test('does not invent duration for attempts interrupted by coordinator restart', () => {
  const task = {
    activeAttempt: { workerId: 'worker-b', phase: 'verify', runtime: 'python', startedAtMs: 1000 },
    resourceUsage: { version: 1, attempts: [] }
  };
  const record = appendAttempt(task, null, 'coordinator_restart', { unknownDuration: true, reason: 'duration unavailable after process restart' });
  assert.equal(record.elapsedMs, null);
  assert.equal(record.measurement, 'unavailable');
  assert.equal(summarizeResourceUsage(task.resourceUsage).interrupted, 1);
  assert.equal(summarizeResourceUsage(task.resourceUsage).measuredWallTimeMs, 0);
});

test('summarizes only coordinator-observed elapsed time', () => {
  const usage = { attempts: [
    { outcome: 'completed', elapsedMs: 500 },
    { outcome: 'failed', elapsedMs: 250 },
    { outcome: 'lease_expired', elapsedMs: 1000 },
    { outcome: 'coordinator_restart', elapsedMs: null }
  ] };
  const summary = summarizeResourceUsage(usage);
  assert.equal(summary.attempts, 4);
  assert.equal(summary.completed, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.expired, 1);
  assert.equal(summary.interrupted, 1);
  assert.equal(summary.measuredWallTimeMs, 1750);
  assert.equal(summary.billableUnits, 0);
});
