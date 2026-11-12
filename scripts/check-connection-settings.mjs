import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultServiceOrigin, normalizeServiceOrigin, normalizeConnection, readConnectionSettings, saveConnectionSettings } from '../desktop/connection-settings.mjs';

const temporary = mkdtempSync(join(tmpdir(), 'pig-connection-test-'));
try {
  assert.deepEqual(readConnectionSettings(temporary), { origin: defaultServiceOrigin, mode: 'auto' });
  assert.equal(normalizeServiceOrigin(' https://example.com/app '), 'https://example.com');
  assert.equal(normalizeServiceOrigin('https://example.com:8443/'), 'https://example.com:8443');
  for (const address of ['', null, 'http://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pass@example.com', 'https://example.com/?token=secret', 'https://example.com/#secret', 'https://example.com/api/private']) {
    assert.throws(() => normalizeServiceOrigin(address));
  }
  assert.throws(() => normalizeConnection({ origin: defaultServiceOrigin, mode: 'disable-tls' }));
  assert.deepEqual(saveConnectionSettings(temporary, { origin: 'https://example.com/app', mode: 'direct', ignored: 'not persisted' }), { origin: 'https://example.com', mode: 'direct' });
  assert.deepEqual(readConnectionSettings(temporary), { origin: 'https://example.com', mode: 'direct' });
  assert.doesNotMatch(readFileSync(join(temporary, 'service-connection.json'), 'utf8'), /ignored/);
  writeFileSync(join(temporary, 'service-connection.json'), '{bad json');
  assert.equal(readConnectionSettings(temporary).origin, defaultServiceOrigin);
  console.log('PASS: HTTPS-only connection settings, URL normalization, credential/query rejection, proxy modes, persistence, and damaged-profile recovery.');
} finally { rmSync(temporary, { recursive: true, force: true }); }
