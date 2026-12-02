/** Input transformations are separate from parser and native resource limits. */
export class SearchError extends Error {
  constructor(code, message, options) { super(message, options); this.name = 'SearchError'; this.code = code; }
}
export function coded(error) {
  if (!(error instanceof Error)) error = new Error(String(error));
  if (error.name === 'AbortError' && error.code !== 'ABORTED') {
    const aborted = new SearchError('ABORTED', error.message, { cause: error }); aborted.name = 'AbortError'; return aborted;
  }
  if (!error.code) error.code = error.name === 'AbortError' ? 'ABORTED'
    : error.name === 'NotReadyError' ? 'NOT_READY'
    : /disposed/i.test(error.message) ? 'DISPOSED'
    : error instanceof TypeError ? 'INVALID_ARGUMENT'
    : error instanceof RangeError ? 'INVALID_OPTION' : 'ENGINE_ERROR';
  return error;
}
export function checkAbort(signal) {
  if (signal?.aborted) throw coded(new DOMException('Search operation aborted', 'AbortError'));
}
export const defaultInputPolicy = Object.freeze({
  query: text => text.normalize('NFC'),
  value: text => text.normalize('NFC'),
});
export function validateInputPolicy(policy) {
  if (policy === undefined || policy === false) return;
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) throw new SearchError('INVALID_INPUT_POLICY', 'inputPolicy must be false or an object with query/value functions');
  for (const key of Object.keys(policy)) if (!['query', 'value'].includes(key) || typeof policy[key] !== 'function') throw new SearchError('INVALID_INPUT_POLICY', 'inputPolicy accepts only query/value functions');
}
export function applyInputPolicy(text, kind, options = {}, context = {}) {
  if (typeof text !== 'string') throw new SearchError('INVALID_ARGUMENT', kind + ' must be a string');
  // These checks also run with a custom or disabled transformation policy.
  const max = kind === 'query' ? 8192 : 1048576;
  const check = value => {
    if (typeof value !== 'string') throw new SearchError('INVALID_INPUT_POLICY', 'Input policies must return strings synchronously');
    if (kind === 'value' && value.length > max) throw new SearchError('INPUT_TOO_LARGE', kind + ' exceeds ' + max + ' UTF-16 code units');
    if (!value.isWellFormed()) throw new SearchError('INVALID_UNICODE', kind + ' contains an unpaired surrogate');
    if (/\u0000/u.test(value)) throw new SearchError('INVALID_INPUT', kind + ' contains a null character');
    return value;
  };
  // Oversized queries retain the parser's invalid/too_complex result contract.
  if (kind === 'query' && text.length > max) return text;
  check(text);
  const policy = options.inputPolicy;
  validateInputPolicy(policy);
  const transform = policy === false ? null : (policy ?? defaultInputPolicy)[kind];
  try { return check(transform ? transform(text, Object.freeze({ kind, ...context })) : text); }
  catch (error) { if (error instanceof SearchError) throw error; throw new SearchError('INPUT_POLICY_ERROR', 'The ' + kind + ' input policy failed', { cause: error }); }
}
