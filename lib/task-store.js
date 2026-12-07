'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { appendAttempt, summarizeResourceUsage } = require('./resource-metering');

class TaskStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath || path.join(process.cwd(), 'data', 'openrag-state.json');
    this.maxTasks = options.maxTasks || 5000;
    this.leaseMs = options.leaseMs || 60_000;
    this.verificationQuorum = options.verificationQuorum || 2;
    this.verificationMaxAttempts = options.verificationMaxAttempts || 3;
    if (!Number.isInteger(this.verificationQuorum) || this.verificationQuorum < 2 || this.verificationQuorum > 3) {
      throw new Error('verificationQuorum must be 2 or 3');
    }
    if (!Number.isInteger(this.verificationMaxAttempts) || this.verificationMaxAttempts < this.verificationQuorum || this.verificationMaxAttempts > 5) {
      throw new Error('verificationMaxAttempts must be between verificationQuorum and 5');
    }
    this.tasks = new Map();
    this.sequence = Promise.resolve();
    this.load();
  }
  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (parsed && Array.isArray(parsed.tasks)) {
        for (const task of parsed.tasks.slice(-this.maxTasks)) {
          if (!task || typeof task.id !== 'string') continue;
          if (!task.resourceUsage || !Array.isArray(task.resourceUsage.attempts)) task.resourceUsage = { version: 1, attempts: [] };
          if (!task.verification || !Array.isArray(task.verification.submissions)) {
            task.verification = {
              status: task.status === 'completed' ? 'legacy-unverified' : 'pending',
              required: this.verificationQuorum,
              maxAttempts: this.verificationMaxAttempts,
              attempts: 0,
              triedWorkerIds: [],
              submissions: []
            };
          } else {
            if (!Array.isArray(task.verification.triedWorkerIds)) task.verification.triedWorkerIds = [];
            if (!Number.isInteger(task.verification.attempts)) task.verification.attempts = 0;
            if (!Number.isInteger(task.verification.required)) task.verification.required = this.verificationQuorum;
            if (!Number.isInteger(task.verification.maxAttempts)) task.verification.maxAttempts = this.verificationMaxAttempts;
          }
          if (task.status === 'running') {
            appendAttempt(task, null, 'coordinator_restart', { unknownDuration: true, reason: 'duration unavailable after coordinator restart' });
            if (task.phase === 'verify') {
              task.status = 'verifying';
              if (task.verification.attempts >= this.verificationMaxAttempts) task.status = 'verification_failed';
            } else {
              task.status = task.attempts >= 3 ? 'failed' : 'queued';
            }
            task.workerId = null;
            task.leaseUntil = null;
            task.phase = null;
          }
          this.tasks.set(task.id, task);
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Cannot load OpenRAG state: ' + error.message);
    }
  }
  persist() {
    const run = () => {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = this.filePath + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify({ version: 2, tasks: [...this.tasks.values()] }), { mode: 0o600, flag: 'wx' });
        fs.renameSync(tmp, this.filePath);
      } finally {
        try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    };
    const next = this.sequence.catch(() => {}).then(run);
    this.sequence = next;
    return next;
  }
  makeVerification() {
    return {
      status: 'pending',
      required: this.verificationQuorum,
      maxAttempts: this.verificationMaxAttempts,
      attempts: 0,
      triedWorkerIds: [],
      submissions: []
    };
  }
  create(input) {
    return this.createAsync(input);
  }
  async createAsync(input) {
    if (this.tasks.size >= this.maxTasks) {
      const terminal = [...this.tasks.values()].filter(t => ['completed','failed','cancelled','verification_failed'].includes(t.status));
      for (const task of terminal.slice(0, Math.max(1, terminal.length - this.maxTasks / 2))) this.tasks.delete(task.id);
      if (this.tasks.size >= this.maxTasks) throw new Error('Task capacity reached');
    }
    const task = {
      id: 'job_' + crypto.randomBytes(16).toString('hex'),
      runtime: input.runtime, code: input.code, status: 'queued',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      workerId: null, leaseUntil: null, phase: null, attempts: 0,
      result: null, error: null, timeoutMs: input.timeoutMs || 10_000,
      verification: this.makeVerification(),
      resourceUsage: { version: 1, attempts: [] },
      activeAttempt: null
    };
    this.tasks.set(task.id, task);
    await this.persist();
    return this.publicTask(task, true);
  }
  publicTask(task, includeCode = false) {
    const { code, activeAttempt, ...safe } = task;
    const verification = task.verification ? {
      status: task.verification.status,
      required: task.verification.required,
      maxAttempts: task.verification.maxAttempts,
      attempts: task.verification.attempts,
      submissions: task.verification.submissions.map(item => ({
        workerId: item.workerId,
        digest: item.digest,
        submittedAt: item.submittedAt
      }))
    } : null;
    const resourceUsage = task.resourceUsage && Array.isArray(task.resourceUsage.attempts)
      ? { attempts: task.resourceUsage.attempts.map(item => ({ ...item })), summary: summarizeResourceUsage(task.resourceUsage) }
      : { attempts: [], summary: summarizeResourceUsage(null) };
    const output = { ...safe, verification, resourceUsage };
    return includeCode ? { ...output, code } : output;
  }
  recoverExpired(now) {
    for (const task of this.tasks.values()) {
      if (task.status !== 'running' || task.leaseUntil > now) continue;
      appendAttempt(task, now, 'lease_expired');
      if (task.phase === 'verify') {
        task.status = task.verification.attempts >= this.verificationMaxAttempts ? 'verification_failed' : 'verifying';
      } else {
        task.status = task.attempts >= 3 ? 'failed' : 'queued';
      }
      task.workerId = null;
      task.leaseUntil = null;
      task.phase = null;
      task.updatedAt = new Date(now).toISOString();
    }
  }
  async claim(workerId, now = Date.now()) {
    this.recoverExpired(now);
    let task = [...this.tasks.values()].find(item =>
      item.status === 'verifying' &&
      item.verification.attempts < this.verificationMaxAttempts &&
      !item.verification.triedWorkerIds.includes(workerId) &&
      !item.verification.submissions.some(submission => submission.workerId === workerId)
    );
    let phase = 'verify';
    if (!task) {
      task = [...this.tasks.values()].find(item => item.status === 'queued' && item.attempts < 3);
      phase = 'execute';
    }
    if (!task) { await this.persist(); return null; }
    task.status = 'running';
    task.phase = phase;
    task.workerId = workerId;
    task.leaseUntil = now + this.leaseMs;
    task.activeAttempt = { workerId, phase, runtime: task.runtime, startedAtMs: now };
    if (phase === 'verify') {
      task.verification.attempts += 1;
      task.verification.triedWorkerIds.push(workerId);
    } else task.attempts += 1;
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return this.publicTask(task, true);
  }
  resultDigest(task, result) {
    const canonical = JSON.stringify({
      runtime: task.runtime,
      exitCode: Number(result.exitCode),
      stdout: typeof result.stdout === 'string' ? result.stdout : ''
    });
    return crypto.createHash('sha256').update(canonical).digest('hex');
  }
  async finish(id, workerId, result, now = Date.now()) {
    const task = this.tasks.get(id);
    if (!task || task.status !== 'running' || task.workerId !== workerId || task.leaseUntil < now) return null;
    if (!result || Number(result.exitCode) !== 0 || typeof result.stdout !== 'string') return null;
    if (task.verification.submissions.some(item => item.workerId === workerId)) return null;
    const safeResult = {
      stdout: result.stdout.slice(0, 32768),
      stderr: typeof result.stderr === 'string' ? result.stderr.slice(0, 32768) : '',
      exitCode: 0,
      completedAt: new Date(now).toISOString()
    };
    safeResult.digest = this.resultDigest(task, safeResult);
    appendAttempt(task, now, 'completed');
    task.verification.submissions.push({
      workerId,
      digest: safeResult.digest,
      result: safeResult,
      submittedAt: safeResult.completedAt
    });
    task.error = null;
    task.workerId = null;
    task.leaseUntil = null;
    task.phase = null;
    task.updatedAt = new Date().toISOString();

    const matching = task.verification.submissions.find(item =>
      task.verification.submissions.filter(candidate => candidate.digest === item.digest).length >= this.verificationQuorum
    );
    if (matching) {
      const agreeing = task.verification.submissions.filter(item => item.digest === matching.digest);
      task.status = 'completed';
      task.result = matching.result;
      task.completedBy = matching.workerId;
      task.verifiedBy = agreeing.map(item => item.workerId);
      task.verification.status = 'verified';
      task.verifiedAt = new Date().toISOString();
    } else if (task.verification.submissions.length >= this.verificationMaxAttempts) {
      task.status = 'verification_failed';
      task.result = null;
      task.error = 'Independent workers did not produce a matching result within the verification attempt limit.';
      task.verification.status = 'mismatch';
    } else {
      task.status = 'verifying';
      task.verification.status = 'awaiting-independent-result';
    }
    await this.persist();
    return this.publicTask(task);
  }
  async fail(id, workerId, message, now = Date.now()) {
    const task = this.tasks.get(id);
    if (!task || task.status !== 'running' || task.workerId !== workerId || task.leaseUntil < now) return null;
    const phase = task.phase;
    appendAttempt(task, now, 'failed', { reason: String(message).slice(0, 200) });
    task.error = String(message).slice(0, 2000);
    task.workerId = null;
    task.leaseUntil = null;
    task.phase = null;
    if (phase === 'verify') {
      task.status = task.verification.attempts < this.verificationMaxAttempts ? 'verifying' : 'verification_failed';
    } else {
      task.status = task.attempts < 3 ? 'queued' : 'failed';
    }
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return this.publicTask(task);
  }
  count(status) { let total = 0; for (const task of this.tasks.values()) if (!status || task.status === status) total += 1; return total; }
  get(id) { const task = this.tasks.get(id); return task ? this.publicTask(task) : null; }
  list(limit = 50) { return [...this.tasks.values()].slice(-limit).reverse().map(t => this.publicTask(t)); }
}
module.exports = { TaskStore };
