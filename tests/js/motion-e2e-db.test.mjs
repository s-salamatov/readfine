// scripts/motion-e2e-db.sh fails loudly and stays quiet on success. docker and uv are
// stubs first on PATH, so no real container or database is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/motion-e2e-db.sh', import.meta.url));

function run(t, { docker, uv }) {
  const bin = mkdtempSync(path.join(tmpdir(), 'rf-motion-db-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  for (const [name, body] of [['docker', docker], ['uv', uv]]) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
  const started = Date.now();
  // DOCKER_HOST points nowhere: should a real docker ever be reached, it can touch nothing.
  const result = spawnSync('sh', [script], {
    env: { PATH: `${bin}:/usr/bin:/bin`, DOCKER_HOST: 'tcp://127.0.0.1:1' },
    encoding: 'utf8',
    timeout: 10_000,
  });
  return { ...result, ms: Date.now() - started };
}

test('motion db script: a failed docker run is reported with its output and stops at once', (t) => {
  const r = run(t, {
    docker: 'case "$1" in exec) exit 1;; run) echo "stub: no space left" >&2; exit 125;; esac',
    uv: 'exit 0',
  });
  assert.equal(r.status, 1, `status ${r.status}, signal ${r.signal}: ${r.stderr}`);
  assert.ok(r.ms < 5000, `took ${r.ms} ms`);
  assert.match(r.stderr, /docker run failed/);
  assert.match(r.stderr, /stub: no space left/);
});

test('motion db script: a failed migration shows alembic\'s own output', (t) => {
  const r = run(t, { docker: 'exit 0', uv: 'echo "stub: alembic boom"; exit 1' });
  assert.equal(r.status, 1, `status ${r.status}, signal ${r.signal}: ${r.stderr}`);
  assert.match(r.stderr, /alembic upgrade failed/);
  assert.match(r.stderr, /stub: alembic boom/);
});

test('motion db script: a ready container and a good migration stay quiet', (t) => {
  const r = run(t, { docker: 'exit 0', uv: 'echo "stub: alembic chatter"; echo "stub: alembic log" >&2; exit 0' });
  assert.equal(r.status, 0, `status ${r.status}, signal ${r.signal}: ${r.stderr}`);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});
