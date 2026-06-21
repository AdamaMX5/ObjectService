const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { buildVerifyOptions } = require('../src/middleware/auth');

// Issue #3: issuer/audience pinning is opt-in via env vars. buildVerifyOptions
// must always pin RS256 and only add issuer/audience when configured. The
// integration cases below sign real RS256 tokens and confirm jwt.verify enforces
// the options end-to-end.

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function sign(payload, opts = {}) {
  return jwt.sign(payload, privateKey, { algorithm: 'RS256', ...opts });
}

test('always pins RS256, no issuer/audience by default', () => {
  const opts = buildVerifyOptions({});
  assert.deepEqual(opts.algorithms, ['RS256']);
  assert.equal(opts.issuer, undefined);
  assert.equal(opts.audience, undefined);
});

test('issuer enforced only when JWT_ISSUER is set', () => {
  assert.equal(buildVerifyOptions({ JWT_ISSUER: 'https://auth.example' }).issuer, 'https://auth.example');
});

test('audience parses single value and comma-separated list', () => {
  assert.equal(buildVerifyOptions({ JWT_AUDIENCE: 'object.svc' }).audience, 'object.svc');
  assert.deepEqual(
    buildVerifyOptions({ JWT_AUDIENCE: 'a.svc, b.svc , c.svc' }).audience,
    ['a.svc', 'b.svc', 'c.svc']
  );
});

test('whitespace/empty JWT_AUDIENCE adds no audience enforcement', () => {
  assert.equal('audience' in buildVerifyOptions({ JWT_AUDIENCE: ' , ' }), false);
  assert.equal('audience' in buildVerifyOptions({ JWT_AUDIENCE: '' }), false);
});

test('with no pinning configured, any RS256 token (any iss/aud) verifies', () => {
  const token = sign({ sub: '1', iss: 'whatever', aud: 'anything' });
  const decoded = jwt.verify(token, publicKey, buildVerifyOptions({}));
  assert.equal(decoded.sub, '1');
});

test('non-RS256 token is rejected even with no pinning (alg-confusion resistance)', () => {
  // Classic RS/HS confusion: forge an HS256 token using the PEM public key as the
  // HMAC secret. The unconditional RS256 pin must reject it regardless of env.
  const forged = jwt.sign({ sub: '1' }, publicKey, { algorithm: 'HS256' });
  assert.throws(() => jwt.verify(forged, publicKey, buildVerifyOptions({})), /invalid algorithm/);
});

test('issuer mismatch is rejected when JWT_ISSUER is configured', () => {
  const env = { JWT_ISSUER: 'https://auth.freischule.info' };
  const good = sign({ sub: '1' }, { issuer: 'https://auth.freischule.info' });
  assert.equal(jwt.verify(good, publicKey, buildVerifyOptions(env)).sub, '1');

  const bad = sign({ sub: '1' }, { issuer: 'https://evil.example' });
  assert.throws(() => jwt.verify(bad, publicKey, buildVerifyOptions(env)), /jwt issuer invalid/);
});

test('audience mismatch is rejected when JWT_AUDIENCE is configured', () => {
  const env = { JWT_AUDIENCE: 'object.freischule.info' };
  const good = sign({ sub: '1' }, { audience: 'object.freischule.info' });
  assert.equal(jwt.verify(good, publicKey, buildVerifyOptions(env)).sub, '1');

  const bad = sign({ sub: '1' }, { audience: 'other.service' });
  assert.throws(() => jwt.verify(bad, publicKey, buildVerifyOptions(env)), /jwt audience invalid/);
});
