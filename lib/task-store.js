'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

class TaskStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath || path.join(process.cwd(), 'data', 'openrag-state.json');
    this.maxTasks = options.maxTasks || 5000;
    this.leaseMs = options.leaseMs || 60_000;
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
          if (task.status === 'running') {
            task.status = task.attempts >= 3 ? 'failed' : 'queued';
            task.workerId = null; task.leaseUntil = null;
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
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, tasks: [...this.tasks.values()] }), { mode: 0o600, flag: 'wx' });
        fs.renameSync(tmp, this.filePath);
      } finally {
        try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    };
    // A failed disk write must not permanently poison the serialization queue.
    // Later operations get another chance to persist the complete in-memory state.
    const next = this.sequence.catch(() => {}).then(run);
    this.sequence = next;
    return next;
  }
  async create(input) {
    if (this.tasks.size >= this.maxTasks) {
      const terminal = [...this.tasks.values()].filter(t => ['completed','failed','cancelled'].includes(t.status));
      for (const task of terminal.slice(0, Math.max(1, terminal.length - this.maxTasks / 2))) this.tasks.delete(task.id);
      if (this.tasks.size >= this.maxTasks) throw new Error('Task capacity reached');
    }
    const task = {
      id: 'job_' + crypto.randomBytes(16).toString('hex'),
      runtime: input.runtime, code: input.code, status: 'queued',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      workerId: null, leaseUntil: null, attempts: 0, result: null, error: null,
      timeoutMs: input.timeoutMs || 10_000
    };
    this.tasks.set(task.id, task);
    await this.persist();
    return this.publicTask(task, true);
  }
  publicTask(task, includeCode = false) {
    const { code, ...safe } = task;
    return includeCode ? { ...safe, code } : safe;
  }
  async claim(workerId) {
    const now = Date.now();
    for (const task of this.tasks.values()) {
      if (task.status === 'running' && task.leaseUntil <= now) {
        task.status = task.attempts >= 3 ? 'failed' : 'queued';
        task.workerId = null; task.leaseUntil = null;
      }
    }
    const task = [...this.tasks.values()].find(t => t.status === 'queued' && t.attempts < 3);
    if (!task) { await this.persist(); return null; }
    task.status = 'running';
    task.workerId = workerId;
    task.leaseUntil = now + this.leaseMs;
    task.attempts += 1;
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return this.publicTask(task, true);
  }
  async finish(id, workerId, result) {
    const task = this.tasks.get(id);
    if (!task || task.status !== 'running' || task.workerId !== workerId || task.leaseUntil < Date.now()) return null;
    task.status = 'completed'; task.result = result; task.completedBy = workerId; task.workerId = null; task.leaseUntil = null;
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return this.publicTask(task);
  }
  async fail(id, workerId, message) {
    const task = this.tasks.get(id);
    if (!task || task.status !== 'running' || task.workerId !== workerId || task.leaseUntil < Date.now()) return null;
    task.error = String(message).slice(0, 2000);
    task.workerId = null; task.leaseUntil = null;
    task.status = task.attempts < 3 ? 'queued' : 'failed';
    task.updatedAt = new Date().toISOString();
    await this.persist();
    return this.publicTask(task);
  }
  count(status) { let total = 0; for (const task of this.tasks.values()) if (!status || task.status === status) total += 1; return total; }
  get(id) { const task = this.tasks.get(id); return task ? this.publicTask(task) : null; }
  list(limit = 50) { return [...this.tasks.values()].slice(-limit).reverse().map(t => this.publicTask(t)); }
}
module.exports = { TaskStore };
