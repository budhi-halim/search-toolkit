import test from 'node:test';
import assert from 'node:assert/strict';
import { compileSearchQuery } from '../src/query.js';

test('complete phrases are built before fuzzy lookup, left to right', () => {
  const p = compileSearchQuery('(cheese OR bbq) seasoning AND (smoked OR spicy) OR onion powder');
  assert.equal(p.status, 'valid');
  assert.deepEqual(p.plan.leaves.map(leaf => leaf.text), ['cheese seasoning', 'bbq seasoning', 'smoked', 'spicy', 'onion powder']);
  const q = compileSearchQuery('cheese OR bbq NOT creamy');
  assert.equal(q.explanation, '((⟦cheese⟧ OR ⟦bbq⟧) AND NOT ⟦creamy⟧)');
  assert.equal(compileSearchQuery('(cheese NOT bbq) seasoning').explanation, '(⟦cheese seasoning⟧ AND NOT ⟦bbq seasoning⟧)');
});

test('raw syntax is protected; lower-case and mistyped operators remain literal', () => {
  for (const text of ['salt and pepper', 'salt ADN pepper', 'ABC-AND-123', 'and@example.test', 'Vitamin C (500mg)', 'a*b?c', 'test NOTIFY']) {
    const p = compileSearchQuery(text);
    assert.equal(p.status, 'valid');
    assert.deepEqual(p.plan.leaves, [{ text }]);
  }
  assert.equal(compileSearchQuery('cheese OR').status, 'incomplete');
  assert.equal(compileSearchQuery('(cheese OR bbq').status, 'incomplete');
  assert.deepEqual(compileSearchQuery('cheese OR bbq', { mode: 'nearfind' }).plan.leaves, [{ text: 'cheese OR bbq' }]);
});

test('NOT is normalized without DNF expansion or discarded positive evidence', () => {
  const p = compileSearchQuery('NOT (cheese OR bbq)');
  assert.equal(p.explanation, '(NOT ⟦cheese⟧ AND NOT ⟦bbq⟧)');
  assert.equal(compileSearchQuery('NOT NOT cheese').explanation, '⟦cheese⟧');
  assert.equal(compileSearchQuery('cheese OR *').explanation, '(⟦cheese⟧ OR ALL ELIGIBLE)');
  assert.equal(compileSearchQuery('(NOT cheese) (NOT bbq)').explanation, '⟦cheese bbq⟧');
});

test('huge fuzzy phrase family errors explicitly, while logical plan stays compact', () => {
  const query = Array.from({ length: 13 }, (_, i) => `(a${i} OR b${i})`).join(' ');
  const fuzzy = compileSearchQuery(query);
  assert.equal(fuzzy.status, 'invalid');
  assert.equal(fuzzy.diagnostics[0].code, 'too_complex');
  const exact = compileSearchQuery(query, { mode: 'logical' });
  assert.equal(exact.status, 'valid');
  assert.equal(exact.plan.leaves.length, 1);
  assert.ok(exact.plan.leaves[0].pattern);
});
