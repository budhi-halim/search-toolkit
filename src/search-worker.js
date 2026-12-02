import { coded } from './input-policy.js';
import { createSearch } from './index.js';

/** Browser protocol, also injectable for readiness/update regression tests. */
export function createSearchWorkerHandler({ postMessage, createIndex = createSearch } = {}) {
  if (typeof postMessage !== 'function') throw new TypeError('postMessage must be a function');
  let index = null, revision = null, scopeKey = null, generation = 0;
  return async event => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'prepare') {
      const current = ++generation;
      revision = message.revision; scopeKey = message.scopeKey;
      const started = performance.now();
      let candidate = null;
      try {
        index?.dispose(); index = null;
        if (message.options?.inputPolicyModule) {
          const policyModule = await import(message.options.inputPolicyModule);
          message.options.inputPolicy = policyModule.default;
        }
        candidate = await createIndex(message.catalog, { ...message.options, revision, scopeKey, copyCatalog: false });
        if (current !== generation) { candidate.dispose(); return; }
        index = candidate;
        postMessage({ type: 'ready', revision, scopeKey, prepareMs: performance.now() - started, metadata: index.metadata });
      } catch (error) {
        error = coded(error);
        candidate?.dispose();
        if (current === generation) postMessage({ type: 'prepare-error', revision, scopeKey, name: error.name, message: error.message, code: error.code });
      }
    } else if (message.type === 'search') {
      if (message.revision !== revision || message.scopeKey !== scopeKey) return;
      try {
        if (!index) throw Object.assign(new Error('No prepared search index'), { name: 'NotReadyError' });
        const mode = message.mode ?? 'combined';
        if (!['nearfind', 'logical', 'combined'].includes(mode)) throw new RangeError('Unknown search mode');
        if (message.options?.filter !== undefined) throw new TypeError('Worker filters must use allowedIds');
        const result = index[mode](message.query, message.options);
        postMessage({ type: 'results', revision, scopeKey, requestId: message.requestId, result });
      } catch (error) {
        error = coded(error);
        postMessage({ type: 'search-error', revision, scopeKey, requestId: message.requestId, name: error.name, message: error.message, code: error.code });
      }
    }
  };
}

if (typeof self !== 'undefined') self.onmessage = createSearchWorkerHandler({ postMessage: message => self.postMessage(message) });
