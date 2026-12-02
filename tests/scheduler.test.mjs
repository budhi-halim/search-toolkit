import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchScheduler } from '../src/scheduler.js';

function clockFor(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = 0;
  return { now: () => time, advance(ms) { time += ms; t.mock.timers.tick(ms); } };
}
async function settle() { await Promise.resolve(); await Promise.resolve(); }

test('new options-object calls default to adaptive while numeric legacy calls stay fixed', t => {
  const clock = clockFor(t), calls = [];
  const adaptive = createSearchScheduler(value => calls.push(value), { now: clock.now });
  adaptive.schedule('a'); clock.advance(1); adaptive.schedule('b');
  assert.deepEqual(calls, ['a', 'b']);
  assert.equal(adaptive.mode, 'adaptive');
  assert.equal(createSearchScheduler(() => {}).mode, 'adaptive');
  assert.equal(createSearchScheduler(() => {}, 80).mode, 'fixed');
});

test('overload keeps one active search and only the latest trailing input', async t => {
  const clock = clockFor(t), calls = [], releases = [];
  let active = 0, maxActive = 0;
  const scheduler = createSearchScheduler(value => {
    active++; maxActive = Math.max(maxActive, active);
    calls.push({ value, at: clock.now() });
    return new Promise(resolve => releases.push(() => { active--; resolve(); }));
  }, 10, { now: clock.now });
  scheduler.schedule('a');
  clock.advance(4); scheduler.schedule('ab');
  clock.advance(4); scheduler.schedule('abc');
  clock.advance(27);
  assert.deepEqual(calls, [{ value: 'a', at: 0 }]);
  releases.shift()(); await settle();
  assert.deepEqual(calls, [{ value: 'a', at: 0 }, { value: 'abc', at: 35 }]);
  clock.advance(3); scheduler.schedule('abcd');
  clock.advance(7); scheduler.schedule('abcde');
  clock.advance(25); releases.shift()(); await settle();
  assert.deepEqual(calls.map(call => call.value), ['a', 'abc', 'abcde']);
  assert.equal(calls[2].at, 70);
  assert.equal(maxActive, 1);
  releases.shift()(); await settle();
  assert.equal(scheduler.pending, false);
  assert.equal(scheduler.running, false);
});

test('an empty flush cannot accelerate a later input', t => {
  const clock = clockFor(t), calls = [];
  const scheduler = createSearchScheduler(value => calls.push(value), 20, { now: clock.now });
  scheduler.schedule('first');
  clock.advance(1); scheduler.flush(); scheduler.schedule('later');
  assert.deepEqual(calls, ['first']);
  clock.advance(18); assert.deepEqual(calls, ['first']);
  clock.advance(1); assert.deepEqual(calls, ['first', 'later']);
});

test('interval changes and flush do not overlap work; cancellation clears only pending input', async t => {
  const clock = clockFor(t), calls = [];
  let release;
  const scheduler = createSearchScheduler(value => {
    calls.push(value);
    if (value === 'active') return new Promise(resolve => { release = resolve; });
  }, 80, { now: clock.now });
  scheduler.schedule('active');
  scheduler.schedule('cancelled'); scheduler.cancel();
  scheduler.setInterval(1); scheduler.flush();
  scheduler.schedule('newest');
  assert.deepEqual(calls, ['active']);
  release(); await settle();
  assert.deepEqual(calls, ['active']);
  clock.advance(1);
  assert.deepEqual(calls, ['active', 'newest']);
  scheduler.schedule('last'); scheduler.flush();
  assert.deepEqual(calls, ['active', 'newest', 'last']);
});

test('promise rejection releases the active slot and preserves latest pending input', async t => {
  const clock = clockFor(t), calls = [], errors = [];
  let reject;
  const scheduler = createSearchScheduler(value => {
    calls.push(value);
    if (value === 'failure') return new Promise((resolve, fail) => { reject = fail; });
  }, 5, { now: clock.now, onError: error => errors.push(error.message) });
  scheduler.schedule('failure'); scheduler.schedule('old'); scheduler.schedule('recovery');
  clock.advance(8); reject(new Error('failed search')); await settle();
  assert.deepEqual(calls, ['failure', 'recovery']);
  assert.deepEqual(errors, ['failed search']);
  assert.equal(scheduler.running, false);
});

test('a throwing thenable getter cannot permanently lock the scheduler', t => {
  const clock = clockFor(t), calls = [], errors = [];
  const scheduler = createSearchScheduler(value => {
    calls.push(value);
    if (value === 'broken') return { get then() { throw new Error('broken thenable'); } };
  }, 0, { now: clock.now, onError: error => errors.push(error.message) });
  scheduler.schedule('broken'); scheduler.schedule('next');
  assert.deepEqual(calls, ['broken', 'next']);
  assert.deepEqual(errors, ['broken thenable']);
  assert.equal(scheduler.running, false);
});

test('adaptive starts the newest pending input immediately after completion', async t => {
  const clock = clockFor(t), starts = [], releases = [];
  const scheduler = createSearchScheduler(value => {
    starts.push({ value, at: clock.now() });
    return new Promise(resolve => releases.push(resolve));
  }, 200, { mode: 'adaptive', now: clock.now });
  scheduler.schedule('first');
  clock.advance(5); scheduler.schedule('middle');
  clock.advance(5); scheduler.schedule('last');
  clock.advance(10); releases.shift()(); await settle();
  assert.deepEqual(starts, [{ value: 'first', at: 0 }, { value: 'last', at: 20 }]);
  releases.shift()(); await settle();
});

test('A to B to equivalent A reuses the active calculation and does not restart it', async t => {
  const clock = clockFor(t), calls = [], rendered = [];
  const key = value => value.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
  let latest = '', release;
  const scheduler = createSearchScheduler(value => {
    calls.push(value);
    return new Promise(resolve => { release = () => { if (key(value) === key(latest)) rendered.push(value); resolve(); }; });
  }, 80, { mode: 'adaptive', now: clock.now, key });
  const input = value => { latest = value; scheduler.schedule(value); };
  input('María Silva');
  clock.advance(5); input('other person');
  clock.advance(5); input('  MARÍA   SILVA  ');
  assert.equal(scheduler.pending, false);
  clock.advance(25); release(); await settle();
  assert.deepEqual(calls, ['María Silva']);
  assert.deepEqual(rendered, ['María Silva']);
  input('maría silva');
  assert.deepEqual(calls, ['María Silva']);
});

test('latest semantic identity rejects stale output while allowing the trailing calculation', async t => {
  const clock = clockFor(t), calls = [], rendered = [], releases = [];
  let latest;
  const scheduler = createSearchScheduler(value => {
    calls.push(value);
    return new Promise(resolve => releases.push(() => {
      if (value === latest) rendered.push(value);
      resolve();
    }));
  }, 80, { mode: 'adaptive', now: clock.now });
  latest = 'https://host.invalid/Case'; scheduler.schedule(latest);
  clock.advance(5); latest = 'https://host.invalid/case'; scheduler.schedule(latest);
  releases.shift()(); await settle();
  assert.deepEqual(calls, ['https://host.invalid/Case', 'https://host.invalid/case']);
  assert.deepEqual(rendered, []);
  releases.shift()(); await settle();
  assert.deepEqual(rendered, ['https://host.invalid/case']);
});

test('cancelled active work cannot suppress a new request with the same key', async t => {
  const clock = clockFor(t), calls = [], releases = [];
  const scheduler = createSearchScheduler(value => {
    calls.push(value);
    return new Promise(resolve => releases.push(resolve));
  }, 80, { mode: 'adaptive', now: clock.now });
  scheduler.schedule('same'); scheduler.cancel(); scheduler.schedule('same');
  releases.shift()(); await settle();
  assert.deepEqual(calls, ['same', 'same']);
  releases.shift()(); await settle();
  scheduler.invalidate(); scheduler.schedule('same');
  assert.deepEqual(calls, ['same', 'same', 'same']);
  releases.shift()(); await settle();
});

test('a failed active calculation does not become a remembered completion', async t => {
  const clock = clockFor(t), calls = [], errors = [];
  let reject;
  const scheduler = createSearchScheduler(value => {
    calls.push(value);
    if (calls.length === 1) return new Promise((resolve, fail) => { reject = fail; });
  }, 80, { mode: 'adaptive', now: clock.now, onError: error => errors.push(error.message) });
  scheduler.schedule('same'); reject(new Error('failed')); await settle();
  scheduler.schedule('same');
  assert.deepEqual(calls, ['same', 'same']);
  assert.deepEqual(errors, ['failed']);
});

test('switching from fixed to adaptive drains an idle pending input without waiting', t => {
  const clock = clockFor(t), calls = [];
  const scheduler = createSearchScheduler(value => calls.push(value), 80, { mode: 'fixed', now: clock.now });
  scheduler.schedule('first'); clock.advance(5); scheduler.schedule('last');
  assert.deepEqual(calls, ['first']);
  scheduler.setMode('adaptive');
  assert.deepEqual(calls, ['first', 'last']);
  assert.equal(scheduler.mode, 'adaptive');
});

test('dataset or permission generation changes invalidate an otherwise identical query', async t => {
  const clock = clockFor(t), calls = [], releases = [];
  let scope = 'team-a', revision = 1;
  const scheduler = createSearchScheduler(query => {
    calls.push({ query, scope, revision });
    return new Promise(resolve => releases.push(resolve));
  }, 80, { mode: 'adaptive', now: clock.now, key: query => JSON.stringify([query, scope, revision]) });
  scheduler.schedule('same');
  scheduler.cancel(); scope = 'team-b'; revision++;
  scheduler.schedule('same');
  releases.shift()(); await settle();
  assert.deepEqual(calls.map(call => call.scope), ['team-a', 'team-b']);
  releases.shift()(); await settle();
  revision++; scheduler.invalidate(); scheduler.schedule('same');
  assert.equal(calls.length, 3);
  assert.equal(calls[2].revision, 3);
  releases.shift()(); await settle();
});
