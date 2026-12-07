'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const token = () => crypto.randomBytes(32).toString('hex');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function start(name, args, env, processes, logs) {
  const child = spawn(process.execPath, args, {
    cwd: ROOT, env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  const append = chunk => {
    logs[name] = (logs[name] || '') + chunk.toString();
    if (logs[name].length > 12000) logs[name] = logs[name].slice(-12000);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.on('error', error => append(Buffer.from('\nPROCESS ERROR: ' + error.message)));
  processes.push({ name, child });
  return child;
}

async function stopAll(processes) {
  for (const { child } of [...processes].reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill('SIGTERM');
    await Promise.race([
      new Promise(resolve => child.once('close', resolve)),
      sleep(4000).then(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); })
    ]);
  }
}

async function request(base, route, options = {}) {
  const response = await fetch(new URL(route, base), {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.token ? { authorization: 'Bearer ' + options.token } : {}),
      ...options.headers
    },
    signal: AbortSignal.timeout(10000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(route + ' returned HTTP ' + response.status + ': ' + (data.error || 'request failed'));
  return data;
}

async function waitForHealth(base, child, timeoutMs = 30000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error('Coordinator exited before becoming healthy');
    try {
      const health = await request(base, '/health');
      if (health.status === 'ok') return;
    } catch {}
    await sleep(300);
  }
  throw new Error('Coordinator did not become healthy within ' + timeoutMs + 'ms');
}

async function waitForVerifiedTask(base, id, developerToken, timeoutMs = 120000) {
  const until = Date.now() + timeoutMs;
  let last;
  while (Date.now() < until) {
    const data = await request(base, '/api/jobs/' + encodeURIComponent(id), { token: developerToken });
    last = data.task;
    if (last.status === 'completed') {
      if (!Array.isArray(last.verifiedBy) || last.verifiedBy.length < 2) {
        throw new Error('Task completed without two distinct verification worker IDs: ' + id);
      }
      return last;
    }
    if (['failed', 'verification_failed', 'cancelled'].includes(last.status)) {
      throw new Error('Task reached terminal state ' + last.status + ': ' + (last.error || id));
    }
    await sleep(500);
  }
  throw new Error('Timed out waiting for verified task ' + id + '; last state=' + (last && last.status));
}

async function main() {
  const docker = spawn('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'ignore', windowsHide: true });
  const dockerReady = await new Promise(resolve => {
    docker.once('error', () => resolve(false));
    docker.once('close', code => resolve(code === 0));
  });
  if (!dockerReady) throw new Error('Docker Engine is unavailable. Start Docker before running npm run smoke.');

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'openrag-smoke-'));
  const processes = [];
  const logs = {};
  try {
    const pair = crypto.generateKeyPairSync('ed25519');
    const privateKeyPath = path.join(temp, 'manifest-private.pem');
    const publicKeyPath = path.join(temp, 'manifest-public.pem');
    fs.writeFileSync(privateKeyPath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    fs.writeFileSync(publicKeyPath, pair.publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o600 });

    const port = await freePort();
    const base = 'http://127.0.0.1:' + port;
    const guestToken = token(), browserWorkerToken = token(), developerToken = token();
    const workerA = token(), workerB = token();
    const workerTokens = { 'smoke-worker-a': workerA, 'smoke-worker-b': workerB };

    const coordinator = start('coordinator', ['server.js'], {
      HOST: '127.0.0.1', PORT: String(port),
      ALLOWED_ORIGINS: 'http://localhost',
      OPENRAG_GUEST_TOKEN: guestToken,
      OPENRAG_WORKER_TOKEN: browserWorkerToken,
      OPENRAG_DEVELOPER_TOKEN: developerToken,
      OPENRAG_WORKER_TOKENS: JSON.stringify(workerTokens),
      OPENRAG_STATE_FILE: path.join(temp, 'state.json'),
      OPENRAG_MANIFEST_PRIVATE_KEY_FILE: privateKeyPath,
      MAX_TASKS: '50', MAX_NODES: '10'
    }, processes, logs);

    await waitForHealth(base, coordinator);
    for (const [id, secret] of Object.entries(workerTokens)) {
      start(id, ['worker/agent.js'], {
        OPENRAG_COORDINATOR_URL: base,
        OPENRAG_WORKER_ID: id,
        OPENRAG_WORKER_TOKEN: secret,
        OPENRAG_MANIFEST_PUBLIC_KEY_FILE: publicKeyPath,
        OPENRAG_POLL_MS: '500'
      }, processes, logs);
    }

    // Allow both workers to register their independent credentials and heartbeats.
    await sleep(1500);

    const cases = [
      { runtime: 'javascript', code: "console.log('openrag-smoke-js-ok')", expected: 'openrag-smoke-js-ok' },
      { runtime: 'python', code: "print('openrag-smoke-python-ok')", expected: 'openrag-smoke-python-ok' }
    ];

    for (const item of cases) {
      const created = await request(base, '/api/jobs', {
        method: 'POST', token: developerToken,
        body: JSON.stringify({ runtime: item.runtime, code: item.code, timeoutMs: 10000 })
      });
      const completed = await waitForVerifiedTask(base, created.task.id, developerToken);
      if (!completed.result || !completed.result.stdout.includes(item.expected)) {
        throw new Error(item.runtime + ' task returned unexpected stdout');
      }
      console.log('[OpenRAG smoke] ' + item.runtime + ' task verified by: ' + completed.verifiedBy.join(', '));
    }

    console.log('[OpenRAG smoke] PASS — coordinator, two worker agents, signed leases, Docker execution, and cross-worker verification.');
  } catch (error) {
    console.error('[OpenRAG smoke] FAIL — ' + error.message);
    for (const [name, output] of Object.entries(logs)) {
      console.error('\n--- ' + name + ' logs ---\n' + output);
    }
    throw error;
  } finally {
    await stopAll(processes);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
