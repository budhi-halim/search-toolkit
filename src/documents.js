import { applyInputPolicy } from './input-policy.js';
/** One schema for all three search functions. A phrase never joins two fields. */
export function prepareDocuments(catalog, options = {}) {
  if (!Array.isArray(catalog)) throw new TypeError('catalog must be an array');
  const fields = options.fields ?? [];
  if (!Array.isArray(fields)) throw new TypeError('fields must be an array');
  const layout = options.layout ?? (fields.length ? 'records' : 'mixed');
  if (!['records', 'mixed', 'separate'].includes(layout)) throw new RangeError('layout must be records, mixed, or separate');
  if (layout === 'records' && !fields.length) throw new RangeError('Record search requires declared fields');
  const definitions = fields.map(spec => typeof spec === 'string' ? { key: spec } : { ...spec });
  if (definitions.some(spec => typeof spec.key !== 'string' || !spec.key) || new Set(definitions.map(spec => spec.key)).size !== definitions.length) throw new TypeError('Each field needs a unique nonempty key');
  const idKey = options.idKey ?? 'id', textKey = options.textKey ?? 'text';
  const rows = [], values = [], byId = new Map();
  function policy(spec = {}) {
    const match = spec.match ?? options.match;
    if (match !== undefined && !['typo', 'exact', 'disabled'].includes(match)) throw new RangeError('match must be typo, exact, or disabled');
    const searchable = (spec.searchable ?? options.searchable ?? true) && match !== 'disabled';
    const typo = spec.typo ?? (match ? match === 'typo' : options.typo ?? true);
    const extent = spec.extent ?? options.extent ?? (match === 'exact' ? 'whole' : 'contains');
    const caseSensitive = spec.caseSensitive ?? options.caseSensitive ?? (match === 'exact');
    if (!['contains', 'whole'].includes(extent)) throw new RangeError('extent must be contains or whole');
    if (searchable && typo && extent === 'whole') throw new RangeError('Fuzzy fields currently use contains; whole-field matching is supported with typo:false');
    if (searchable && typo && caseSensitive) throw new RangeError('caseSensitive:true requires typo:false; fuzzy structured-identity safeguards remain active separately');
    return { searchable, typo: Boolean(typo), extent, caseSensitive: Boolean(caseSensitive) };
  }
  for (let index = 0; index < catalog.length; index++) {
    const entry = catalog[index];
    if (entry !== null && typeof entry !== 'string' && (typeof entry !== 'object' || Array.isArray(entry))) throw new TypeError('Entries must be strings, record objects, or null placeholders');
    if (layout === 'records' && typeof entry === 'string') throw new TypeError('Record layouts require object rows; use mixed or separate for strings');
    const id = String(typeof entry === 'string' ? index : entry?.[idKey] ?? index);
    if (byId.has(id)) throw new RangeError(`Duplicate catalog ID: ${id}`);
    const row = { id, index, item: entry };
    byId.set(id, index); rows.push(row);
    if (entry === null) continue;
    const specs = layout === 'records' ? definitions : [{
      key: textKey,
      ...(options.matchKey && typeof entry !== 'string' ? { match: entry[options.matchKey] } : {}),
      ...(options.policyKey && typeof entry !== 'string' && entry[options.policyKey] ? entry[options.policyKey] : {}),
      type: options.kind ?? (options.typeKey && typeof entry !== 'string' ? entry[options.typeKey] : undefined),
    }];
    for (const spec of specs) {
      const settings = policy(spec);
      if (!settings.searchable) continue;
      const raw = typeof entry === 'string' ? entry : entry[spec.key];
      if (raw === undefined || raw === null || String(raw).trim() === '') continue;
      if (typeof raw === 'object') throw new TypeError(`Search field ${spec.key} must contain a scalar value`);
      values.push({ row: index, field: spec.key, text: applyInputPolicy(String(raw), 'value', options, { field: spec.key, id, index }), ...(spec.type ? { type: spec.type } : {}), ...settings });
    }
  }
  return { rows, values, byId, layout, fields: definitions, idKey, textKey };
}

/** Every leaf receives the same external universe, including NOT-only queries. */
export function eligibilityRows(documents, options = {}) {
  const { allowedIds, filter } = options;
  if (filter !== undefined && typeof filter !== 'function') throw new TypeError('filter must be a function');
  if (allowedIds === undefined && filter === undefined) return null;
  if (allowedIds !== undefined && (typeof allowedIds === 'string' || !allowedIds?.[Symbol.iterator])) throw new TypeError('allowedIds must be an iterable of IDs');
  const allowed = allowedIds === undefined ? null : new Set(Array.from(allowedIds, String));
  const mask = new Uint8Array(documents.rows.length);
  for (const row of documents.rows) {
    if (allowed && !allowed.has(row.id)) continue;
    if (filter && !filter(row.item, { id: row.id, index: row.index })) continue;
    mask[row.index] = 1;
  }
  return mask;
}
