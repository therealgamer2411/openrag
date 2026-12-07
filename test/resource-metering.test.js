'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { appendAttempt, summarizeResourceUsage } = require('../lib/resource-metering');
const { TaskStore } = require('../lib/task-store');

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

test('TaskStore records coordinator-timed execution and verification attempts', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-metering-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new TaskStore(path.join(dir, 'state.json'), { leaseMs: 10000 });
  const task = await store.create({ runtime: 'javascript', code: 'console.log(1)' });
  await store.claim('worker-a', 1000);
  const first = await store.finish(task.id, 'worker-a', { stdout: '1', exitCode: 0 }, 2250);
  assert.equal(first.status, 'verifying');
  assert.equal(first.resourceUsage.summary.measuredWallTimeMs, 1250);
  assert.equal(first.resourceUsage.attempts[0].phase, 'execute');
  assert.equal(first.resourceUsage.attempts[0].outcome, 'completed');
  await store.claim('worker-b', 3000);
  const done = await store.finish(task.id, 'worker-b', { stdout: '1', exitCode: 0 }, 4100);
  assert.equal(done.status, 'completed');
  assert.equal(done.resourceUsage.summary.attempts, 2);
  assert.equal(done.resourceUsage.summary.measuredWallTimeMs, 3350);
  assert.equal(done.resourceUsage.summary.billableUnits, 0);
});

test('expired leases are recorded separately from completed attempts', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-metering-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new TaskStore(path.join(dir, 'state.json'), { leaseMs: 100 });
  const task = await store.create({ runtime: 'python', code: 'print(1)' });
  await store.claim('worker-expired', 1000);
  const replacement = await store.claim('worker-next', 1200);
  assert.equal(replacement.id, task.id);
  const usage = store.get(task.id).resourceUsage;
  assert.equal(usage.summary.expired, 1);
  assert.equal(usage.attempts[0].elapsedMs, 200);
  assert.equal(usage.attempts[0].outcome, 'lease_expired');
});

test('coordinator restart records interrupted attempts without inventing elapsed time', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-metering-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.json');
  const first = new TaskStore(file);
  const task = await first.create({ runtime: 'python', code: 'print(1)' });
  await first.claim('worker-interrupted', 1000);
  const restarted = new TaskStore(file);
  const recovered = restarted.get(task.id);
  assert.equal(recovered.status, 'queued');
  assert.equal(recovered.resourceUsage.summary.interrupted, 1);
  assert.equal(recovered.resourceUsage.attempts[0].elapsedMs, null);
  assert.equal(recovered.resourceUsage.summary.measuredWallTimeMs, 0);
});
