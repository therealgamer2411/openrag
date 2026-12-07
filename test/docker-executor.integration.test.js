'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { executeInDocker } = require('../lib/docker-executor');

const dockerInfo = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 5000 });
const dockerAvailable = !dockerInfo.error && dockerInfo.status === 0;

test('isolated Docker worker executes JavaScript and Python when Docker is available', { skip: !dockerAvailable }, async () => {
  const js = await executeInDocker({ runtime: 'javascript', code: "console.log('openrag-js-ok')", timeoutMs: 10000 });
  assert.equal(js.ok, true, js.stderr);
  assert.match(js.stdout, /openrag-js-ok/);

  const py = await executeInDocker({ runtime: 'python', code: "print('openrag-python-ok')", timeoutMs: 10000 });
  assert.equal(py.ok, true, py.stderr);
  assert.match(py.stdout, /openrag-python-ok/);
});

test('isolated Docker worker terminates an infinite JavaScript workload', { skip: !dockerAvailable }, async () => {
  const result = await executeInDocker({ runtime: 'javascript', code: 'while (true) {}', timeoutMs: 1500 });
  assert.equal(result.ok, false);
  assert.match(result.stderr, /timed out/i);
});
