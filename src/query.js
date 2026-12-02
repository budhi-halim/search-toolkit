/**
 * Shared phrase-language parser — unchanged grammar from Phrase Search 1.0.
 * Runtime dependencies: none. All compiled query data is structured-cloneable.
 * See docs/LANGUAGE.md for the deliberately custom query language.
 */

export const LANGUAGE_VERSION = '1.0.0';
export const NATIVE_ALTERNATIVE_LIMIT = 64;
export const LIMITS = Object.freeze({ queryLength: 8192, depth: 64, astNodes: 2048, planNodes: 8192, nfaStates: 32768, normalizationVariants: 4096 });

export function normalizeText(value) {
  return String(value ?? '').normalize('NFC').toLowerCase();
}

class QueryProblem extends Error {
  constructor(status, code, message, start = 0, end = start + 1) {
    super(message); this.status = status; this.code = code; this.start = start; this.end = end;
  }
}

const isBoundary = char => char === undefined || /[\s()]/u.test(char);
const isWhitespace = value => /^\s*$/u.test(value);
function operatorAt(source, at) {
  if (!isBoundary(source[at - 1])) return null;
  for (const word of ['AND', 'OR', 'NOT']) {
    if (source.startsWith(word, at) && isBoundary(source[at + word.length])) return word;
  }
  return null;
}

function hasOperators(source) {
  for (let at = 0; at < source.length; at++) if (operatorAt(source, at)) return true;
  return false;
}

function scanGroups(source, context) {
  const root = { kind: 'group', start: 0, end: source.length, children: [], structural: true };
  const stack = [root];
  let textStart = 0;
  const flush = end => {
    if (end > textStart) stack.at(-1).children.push({ kind: 'text', value: source.slice(textStart, end), start: textStart, end });
  };
  for (let at = 0; at < source.length;) {
    const char = source[at];
    const op = operatorAt(source, at);
    if (op) {
      flush(at);
      stack.at(-1).children.push({ kind: 'op', value: op, start: at, end: at + op.length });
      at += op.length; textStart = at;
    } else if (char === '(') {
      flush(at);
      const group = { kind: 'group', start: at, end: null, children: [], structural: false };
      stack.at(-1).children.push(group); stack.push(group);
      context.depth = Math.max(context.depth, stack.length - 1);
      if (context.depth > LIMITS.depth) throw new QueryProblem('invalid', 'too_complex', `Use at most ${LIMITS.depth} nested parenthesis levels.`, at);
      at++; textStart = at;
    } else if (char === ')') {
      flush(at);
      if (stack.length === 1) throw new QueryProblem('invalid', 'unexpected_closing_parenthesis', 'This closing parenthesis has no opening parenthesis.', at);
      const group = stack.pop(); group.end = at + 1;
      group.structural = group.children.some(child => child.kind === 'op' || (child.kind === 'group' && child.structural));
      at++; textStart = at;
    } else at++;
  }
  flush(source.length);
  if (stack.length > 1) {
    const group = stack.at(-1);
    throw new QueryProblem('incomplete', 'missing_closing_parenthesis', 'Finish this expression with a closing parenthesis.', group.start, source.length);
  }
  return root;
}

function makeNode(type, fields, context) {
  context.nodes++;
  if (context.nodes > LIMITS.astNodes) throw new QueryProblem('invalid', 'too_complex', `Use at most ${LIMITS.astNodes} syntax nodes.`, 0, context.source.length);
  return { type, ...fields };
}

function parseGroup(group, context) {
  const source = context.source;
  const tokens = group.children.map(child => child.kind === 'group' && !child.structural
    ? { kind: 'text', value: source.slice(child.start, child.end), start: child.start, end: child.end }
    : child);
  let cursor = 0;
  const skipPadding = () => { while (tokens[cursor]?.kind === 'text' && isWhitespace(tokens[cursor].value)) cursor++; };

  function phrase() {
    const parts = [];
    while (cursor < tokens.length && tokens[cursor].kind !== 'op') {
      const token = tokens[cursor++];
      parts.push(token.kind === 'group' ? { node: parseGroup(token, context), start: token.start, end: token.end } : { text: token.value, start: token.start, end: token.end });
    }
    if (parts[0]?.text !== undefined) parts[0].text = parts[0].text.trimStart();
    if (parts.at(-1)?.text !== undefined) parts.at(-1).text = parts.at(-1).text.trimEnd();
    const retained = parts.filter(part => part.text === undefined || part.text !== '');
    if (!retained.length) {
      const position = tokens[cursor]?.start ?? (group.end - (group === context.root ? 0 : 1));
      throw new QueryProblem('incomplete', 'missing_operand', 'Add a search condition.', position, Math.min(source.length, position + 1));
    }
    let ast = null;
    for (const part of retained) {
      let next = part.node ?? makeNode('literal', { value: part.text }, context);
      // Asterisk is a condition only when it is the complete phrase.
      if (retained.length === 1 && next.type === 'literal' && next.value === '*') next = makeNode('all', {}, context);
      if (!ast) ast = next;
      else if (ast.type === 'literal' && next.type === 'literal') ast = makeNode('literal', { value: ast.value + next.value }, context);
      else ast = makeNode('concat', { left: ast, right: next, separator: '' }, context);
    }
    return ast;
  }

  function unary() {
    skipPadding();
    const token = tokens[cursor];
    if (!token) {
      const end = group.end - (group === context.root ? 0 : 1);
      throw new QueryProblem('incomplete', 'missing_operand', 'Add a condition after the operator.', Math.max(group.start, end - 1), end);
    }
    if (token.kind === 'op') {
      if (token.value === 'NOT') {
        cursor++;
        return makeNode('not', { child: unary() }, context);
      }
      throw new QueryProblem('invalid', 'unexpected_operator', `${token.value} needs a condition before it.`, token.start, token.end);
    }
    return phrase();
  }

  let left = unary();
  while (cursor < tokens.length) {
    skipPadding();
    if (cursor >= tokens.length) break;
    const token = tokens[cursor];
    if (token.kind !== 'op') throw new QueryProblem('invalid', 'unexpected_input', 'An operator is required here.', token.start, token.end);
    if (token.value === 'NOT') left = makeNode('and', { left, right: unary() }, context);
    else {
      cursor++;
      const right = unary();
      left = makeNode(token.value === 'AND' ? 'and' : 'or', { left, right }, context);
    }
  }
  return left;
}

/** Parse raw syntax before any case/Unicode folding. No ranking decisions here. */
export function parseQuery(query, options = {}) {
  const source = typeof query === 'string' ? query : '';
  const context = { source, nodes: 0, depth: 0, root: null };
  try {
    if (typeof query !== 'string') throw new QueryProblem('invalid', 'invalid_query_type', 'The query must be a string.', 0, 0);
    if (source.length > LIMITS.queryLength) throw new QueryProblem('invalid', 'too_complex', `Use at most ${LIMITS.queryLength} query characters.`, LIMITS.queryLength, source.length);
    const trimmed = source.trim();
    let ast;
    if (!trimmed) ast = makeNode('all', {}, context);
    else if (options.literal) ast = makeNode('literal', { value: trimmed }, context);
    else if (trimmed === '*') ast = makeNode('all', {}, context);
    else if (!hasOperators(source)) ast = makeNode('literal', { value: trimmed }, context);
    else { context.root = scanGroups(source, context); ast = parseGroup(context.root, context); }
    return { status: 'valid', query: source, ast, diagnostics: [], stats: { astNodes: context.nodes, maxDepth: context.depth } };
  } catch (error) {
    if (!(error instanceof QueryProblem)) throw error;
    return { status: error.status, query: source, ast: null, diagnostics: [{ code: error.code, message: error.message, start: error.start, end: Math.max(error.start, error.end) }], stats: { astNodes: context.nodes, maxDepth: context.depth } };
  }
}

const positivePattern = node => node.type === 'literal' || ((node.type === 'or' || node.type === 'concat') && positivePattern(node.left) && positivePattern(node.right));
const sequencePattern = parts => parts.reduce((left, right) => left ? { type: 'concat', left, right, separator: '' } : right, null);

/**
 * Construct complete phrases first, then push NOT to leaves. This preserves
 * the established contextual-parentheses rules without expanding Boolean DNF.
 * Logical mode keeps large OR/concat phrase families as compact native NFAs.
 * Fuzzy phrase construction has an explicit budget, never a result-count cap.
 */
export function compileSearchQuery(query, options = {}) {
  const mode = options.mode ?? 'combined';
  if (!['nearfind', 'logical', 'combined'].includes(mode)) throw new RangeError('Unknown search mode.');
  const literal = mode === 'nearfind' || Boolean(options.literal);
  const parsed = parseQuery(query, { literal });
  if (parsed.status !== 'valid') return { ...parsed, mode, plan: null, explanation: '' };
  // Standalone Nearfind forwards the original value to exact-only fields;
  // fuzzy fields apply their own canonicalization inside the shared scorer.
  if (mode === 'nearfind' && query.trim()) parsed.ast = { type: 'literal', value: query };
  const phraseLimit = options.phraseLimit ?? 512;
  if (!Number.isSafeInteger(phraseLimit) || phraseLimit < 1 || phraseLimit > 4096) throw new RangeError('phraseLimit must be an integer from 1 to 4096.');
  const nodes = [], leaves = [], leafCache = new Map(), nodeCache = new Map();
  const problem = message => { throw new QueryProblem('invalid', 'too_complex', message, 0, query.length); };
  function add(node) {
    const key = JSON.stringify(node);
    if (nodeCache.has(key)) return nodeCache.get(key);
    if (nodes.length >= LIMITS.planNodes) problem(`This expression needs more than ${LIMITS.planNodes} compiled conditions. Simplify an adjacent compound group.`);
    const id = nodes.length; nodes.push(node); nodeCache.set(key, id); return id;
  }
  function leaf(value, negated) {
    const key = JSON.stringify(value);
    let id = leafCache.get(key);
    if (id === undefined) {
      if (mode !== 'logical' && leaves.length >= phraseLimit) problem(`This expression constructs more than ${phraseLimit} distinct fuzzy phrases. Split it into smaller searches or use logical mode for compact exact matching.`);
      id = leaves.length; leaves.push(value); leafCache.set(key, id);
    }
    return add({ op: 'leaf', leaf: id, negated });
  }
  function join(op, left, right) {
    // Keep positive evidence in A OR ALL; membership folding would erase rank.
    return left === right ? left : add({ op, left, right });
  }
  let work = 0;
  function construct(parts, prefix = '', negated = false) {
    if (++work > 65536) problem('Phrase construction is too large. Simplify adjacent compound groups.');
    if (!parts.length) return leaf({ text: prefix }, negated);
    if (mode === 'logical' && parts.some(part => part.type !== 'literal') && parts.every(positivePattern)) {
      const pattern = sequencePattern(prefix ? [{ type: 'literal', value: prefix }, ...parts] : parts);
      return leaf({ pattern }, negated);
    }
    const [first, ...rest] = parts;
    switch (first.type) {
      case 'literal': return construct(rest, prefix + first.value, negated);
      case 'concat': return construct([first.left, { type: 'literal', value: first.separator ?? '' }, first.right, ...rest], prefix, negated);
      case 'all': return add({ op: negated ? 'none' : 'all' });
      case 'not': return construct([first.child, ...rest], prefix, !negated);
      case 'and': case 'or': {
        const op = negated ? (first.type === 'and' ? 'or' : 'and') : first.type;
        return join(op, construct([first.left, ...rest], prefix, negated), construct([first.right, ...rest], prefix, negated));
      }
      default: throw new Error(`Unknown syntax node: ${first.type}`);
    }
  }
  try {
    const root = construct([parsed.ast]);
    const plan = { mode, leaves, nodes, root };
    return { ...parsed, mode, plan, explanation: explainQueryPlan(plan), stats: { ...parsed.stats, leaves: leaves.length, planNodes: nodes.length, phraseLimit: mode === 'logical' ? null : phraseLimit } };
  } catch (error) {
    if (!(error instanceof QueryProblem)) throw error;
    return { ...parsed, status: error.status, plan: null, explanation: '', diagnostics: [{ code: error.code, message: error.message, start: error.start, end: error.end }] };
  }
}

export function explainQueryPlan(plan) {
  let budget = 100;
  const patternLabel = node => {
    if (--budget < 0) return '…';
    if (node.type === 'literal') return `⟦${node.value}⟧`;
    if (node.type === 'or') return `(${patternLabel(node.left)} OR ${patternLabel(node.right)})`;
    return `${patternLabel(node.left)}${node.separator ?? ''}${patternLabel(node.right)}`;
  };
  function label(index) {
    if (--budget < 0) return '…';
    const node = plan.nodes[index];
    if (node.op === 'all') return 'ALL ELIGIBLE';
    if (node.op === 'none') return 'NO RESULTS';
    if (node.op === 'leaf') {
      const value = plan.leaves[node.leaf];
      const text = value.pattern ? patternLabel(value.pattern) : `⟦${value.text}⟧`;
      return `${node.negated ? 'NOT ' : ''}${text}`;
    }
    return `(${label(node.left)} ${node.op.toUpperCase()} ${label(node.right)})`;
  }
  return label(plan.root);
}

