/**
 * One active calculation plus one replaceable latest input. Adaptive mode
 * starts the latest input as soon as the active calculation completes. Fixed
 * mode also enforces a minimum start-to-start interval. Equal semantic keys
 * share the active calculation or the last successful idle completion.
 *
 * Pass a key(...args) callback to define semantic equality. The default only
 * equates identical single arguments; it never guesses that case/whitespace
 * are irrelevant in a URL, code, email local-part, or other structured value.
 * Include external search settings/catalog generation in the key, or call
 * invalidate() after changing them. UI/worker code must also reject responses
 * whose semantic key no longer matches the latest requested input.
 *
 * New calls default to adaptive: createSearchScheduler(callback, {key}). The
 * earlier numeric form, createSearchScheduler(callback, 80), keeps fixed mode
 * for compatibility; either form can specify mode explicitly.
 *
 * cancel() clears pending work and identity reuse, not work already executing.
 * flush() requests an existing pending input as soon as possible. Synchronous
 * main-thread work still blocks input events; use a Worker for expensive work.
 */
export function createSearchScheduler(callback, intervalOrOptions, options = {}) {
  if (typeof callback !== 'function') throw new TypeError('A search callback is required');
  let interval = 80, defaultMode = 'adaptive';
  if (typeof intervalOrOptions === 'number') { interval = intervalOrOptions; defaultMode = 'fixed'; }
  else if (intervalOrOptions !== undefined) {
    if (!intervalOrOptions || typeof intervalOrOptions !== 'object' || Array.isArray(intervalOrOptions))
      throw new TypeError('The second argument must be an interval or options object');
    options = { ...intervalOrOptions, ...options };
    interval = options.interval ?? 80;
  }
  if (!Number.isFinite(interval) || interval < 0) throw new RangeError('interval must be a non-negative number');
  let mode = options.mode ?? defaultMode;
  if (!['adaptive', 'fixed'].includes(mode)) throw new RangeError('mode must be adaptive or fixed');
  const now = options.now ?? (() => performance.now());
  const keyFor = options.key ?? ((...args) => args.length === 1 ? args[0] : args);
  if (typeof keyFor !== 'function') throw new TypeError('key must be a function');
  const onError = options.onError ?? ((error) => setTimeout(() => { throw error; }, 0));
  let timer = null;
  let pending = null;
  let running = false;
  let active = null;
  let completedKey, hasCompleted = false, generation = 0;
  let lastStart = -Infinity;
  let flushRequested = false;

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }
  function arrange() {
    clearTimer();
    if (!pending || running) return;
    const wait = mode === 'adaptive' || flushRequested ? 0 : Math.max(0, interval - (now() - lastStart));
    if (wait <= 0) invoke();
    else timer = setTimeout(invoke, wait);
  }
  function finished(success) {
    if (success && active.generation === generation) {
      completedKey = active.key;
      hasCompleted = true;
    }
    active = null;
    running = false;
    arrange();
  }
  function invoke() {
    clearTimer();
    if (!pending || running) return;
    const input = pending;
    pending = null;
    flushRequested = false;
    lastStart = now();
    running = true;
    active = { ...input, generation };
    // Once another calculation starts, an older completion is no longer a
    // safe reason to suppress a later request (the UI may have discarded it).
    hasCompleted = false;
    let result, asynchronous;
    // Reading a thenable's `then` can itself throw. Treat that as callback
    // failure too, so a malformed thenable cannot leave the scheduler locked.
    try { result = callback(...input.args); asynchronous = result && typeof result.then === 'function'; }
    catch (error) { finished(false); onError(error); return; }
    if (asynchronous) {
      Promise.resolve(result).then(() => finished(true), (error) => { finished(false); onError(error); });
    } else finished(true);
  }
  function invalidate() { generation++; hasCompleted = false; }
  return {
    schedule(...args) {
      const key = keyFor(...args);
      if ((running && active.generation === generation && Object.is(key, active.key)) ||
          (!running && hasCompleted && Object.is(key, completedKey))) {
        pending = null;
        flushRequested = false;
        clearTimer();
        return;
      }
      pending = { args, key };
      arrange();
    },
    setInterval(value) {
      if (!Number.isFinite(value) || value < 0) throw new RangeError('interval must be a non-negative number');
      interval = value;
      arrange();
    },
    setMode(value) {
      if (!['adaptive', 'fixed'].includes(value)) throw new RangeError('mode must be adaptive or fixed');
      mode = value;
      arrange();
    },
    // A flush applies only to an input that already exists. It must not make
    // the next, unrelated input bypass the throttle when the queue is empty.
    flush() { if (pending) { flushRequested = true; arrange(); } },
    cancel() { clearTimer(); pending = null; flushRequested = false; invalidate(); },
    invalidate,
    get pending() { return pending !== null; },
    get running() { return running; },
    get mode() { return mode; },
    get interval() { return interval; },
  };
}
