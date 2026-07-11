const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const classSvc = require('../src/services/classService');

// Issue #4: a _classes change on any instance must clear this instance's cache,
// closing the fail-open window where a stale (more permissive) ACL would be served
// until the TTL. The change stream is injected so the wiring — including reconnect
// and shutdown — is testable without a replica set.

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeStream() {
  const s = new EventEmitter();
  s.close = async () => {};
  return s;
}

// Watch factory that records every stream it hands out, so tests can assert how
// many (re)connections happened.
function recordingFactory() {
  const streams = [];
  const watch = () => {
    const s = fakeStream();
    streams.push(s);
    return s;
  };
  return { watch, streams };
}

test('change on the active stream clears the cache', async () => {
  const { watch, streams } = recordingFactory();
  classSvc.startCacheInvalidation({ watch });
  assert.equal(streams.length, 1);

  classSvc._cache.set('channels', { def: null, expires: Date.now() + 60000 });
  classSvc._cache.set('spaces', { def: null, expires: Date.now() + 60000 });
  assert.equal(classSvc._cache.size, 2);

  streams[0].emit('change');
  assert.equal(classSvc._cache.size, 0);

  await classSvc.stopCacheInvalidation();
});

test('a transient error triggers a backoff reconnect', async () => {
  const { watch, streams } = recordingFactory();
  classSvc.startCacheInvalidation({ watch, baseDelayMs: 5, maxDelayMs: 10 });
  assert.equal(streams.length, 1);

  streams[0].emit('error', new Error('connection reset')); // transient → reconnect
  await delay(25);
  assert.equal(streams.length, 2);

  // the reconnected stream is wired up too
  classSvc._cache.set('x', { def: null, expires: Date.now() + 60000 });
  streams[1].emit('change');
  assert.equal(classSvc._cache.size, 0);

  await classSvc.stopCacheInvalidation();
});

test('an unsupported error (standalone MongoDB) does NOT reconnect', async () => {
  const { watch, streams } = recordingFactory();
  classSvc.startCacheInvalidation({ watch, baseDelayMs: 5 });

  const err = Object.assign(
    new Error('The $changeStream stage is only supported on replica sets'),
    { code: 40573 }
  );
  streams[0].emit('error', err);
  await delay(25);
  assert.equal(streams.length, 1); // permanent fallback to TTL, no retry

  await classSvc.stopCacheInvalidation();
});

test('a close/end event triggers a reconnect', async () => {
  const { watch, streams } = recordingFactory();
  classSvc.startCacheInvalidation({ watch, baseDelayMs: 5 });

  streams[0].emit('close');
  await delay(25);
  assert.equal(streams.length, 2);

  await classSvc.stopCacheInvalidation();
});

test('stop prevents any further reconnect', async () => {
  const { watch, streams } = recordingFactory();
  classSvc.startCacheInvalidation({ watch, baseDelayMs: 5 });
  await classSvc.stopCacheInvalidation();

  // listeners were removed and stopped=true, so this must not reconnect
  streams[0].emit('close');
  await delay(25);
  assert.equal(streams.length, 1);
});

test('calling start twice does not open a second stream', async () => {
  const { watch, streams } = recordingFactory();
  classSvc.startCacheInvalidation({ watch });
  classSvc.startCacheInvalidation({ watch });
  assert.equal(streams.length, 1);
  await classSvc.stopCacheInvalidation();
});

test('invalidateAll empties the cache', () => {
  classSvc._cache.set('a', { def: null, expires: Date.now() + 60000 });
  classSvc.invalidateAll();
  assert.equal(classSvc._cache.size, 0);
});

// Issue #6: getInvalidationStatus() is what /health reports, so it must reflect
// whether the change stream is actually up rather than always claiming "active".
test('getInvalidationStatus reflects stream health: active, degraded on unsupported error, active again after reconnect', async () => {
  assert.equal(classSvc.getInvalidationStatus(), 'degraded-ttl-only'); // no stream started yet

  const { watch, streams } = recordingFactory();
  classSvc.startCacheInvalidation({ watch, baseDelayMs: 5, maxDelayMs: 10 });
  assert.equal(classSvc.getInvalidationStatus(), 'active');

  const err = Object.assign(
    new Error('The $changeStream stage is only supported on replica sets'),
    { code: 40573 }
  );
  streams[0].emit('error', err); // permanent — falls back to TTL, no retry
  assert.equal(classSvc.getInvalidationStatus(), 'degraded-ttl-only');

  await classSvc.stopCacheInvalidation();
  assert.equal(classSvc.getInvalidationStatus(), 'degraded-ttl-only');

  const retry = recordingFactory();
  classSvc.startCacheInvalidation({ watch: retry.watch, baseDelayMs: 5, maxDelayMs: 10 });
  assert.equal(classSvc.getInvalidationStatus(), 'active');

  await classSvc.stopCacheInvalidation();
});
