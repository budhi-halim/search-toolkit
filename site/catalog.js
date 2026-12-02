// The interactive demo uses an orchard catalog. Recorded studies keep their frozen fixtures.
import { categories as studyCategories, LATIN_VOCABULARY, RECORD_FIELDS, slug } from '../src/catalog.js';

export const categories = studyCategories.map(category =>
  category.id === 'products' ? { id: 'products', label: 'Plants and fruit' } : category);
const fields = {
  products: 'description', names: 'name', phones: 'phone', emails: 'email', urls: 'url',
  codes: 'code', addresses: 'address', files: 'filepath', organizations: 'organization',
  numbers: 'amount', dates: 'date', phrases: 'note',
};
const types = Object.fromEntries(RECORD_FIELDS.map(field => [field.key, field.type]));
const orchard = [
  'apple tree', 'pear tree', 'dwarf apple tree', 'dwarf pear tree', 'wild apple tree',
  'flowering pear tree', 'cherry tree', 'apricot tree', 'apple tree and pear tree',
  'orange blossom', 'lemon grove', 'tree with green apples', 'olive branch', 'fig tree',
  'apple seedling', 'pear orchard', 'peach blossom', 'plum tree', 'maple leaf', 'oak sapling',
];
const anchors = [
  ...orchard.map((description, i) => ({ id: 'plant-' + (i + 1), description, code: 'PL-' + (101 + i), category: 'Plants and fruit' })),
  { id: 'split-fields', name: 'apple', description: 'tree', category: 'Field examples' },
  { id: 'dewi', name: 'Dewi Kusuma', email: 'dewi.kusuma@nusantara.example', phone: '+62 812-7654-3210', category: 'People' },
  { id: 'joanna', name: 'Joanna Wójcik', category: 'People' },
  { id: 'catalog-link', url: 'https://www.lumiere.example/docs/Étude', category: 'Web addresses' },
  { id: 'label', description: 'Apple (Gala)', category: 'Plants and fruit' },
  { id: 'entry-17', code: 'AbC-17', category: 'Specimen codes' },
  { id: 'entry-18', code: 'ABC-17', category: 'Specimen codes' },
  { id: 'observation', note: 'birds and bees', category: 'Field notes' },
];
const places = ['north garden', 'riverbank', 'west orchard', 'greenhouse', 'hillside', 'south garden'];
function observation(i) {
  const v = LATIN_VOCABULARY[i % LATIN_VOCABULARY.length];
  const plant = orchard[i % orchard.length];
  const place = places[Math.floor(i / orchard.length) % places.length];
  const n = i + 1000;
  const host = slug(v.organization) + '.example';
  return {
    id: 'observation-' + n, description: plant + ' · ' + place + ' ' + n, name: v.name,
    phone: '+44 20 7946 ' + String(n).padStart(4, '0'), email: slug(v.name) + '.' + n + '@' + host,
    url: 'https://' + host + '/plants/' + n, code: 'PL-' + n,
    address: n + ' ' + v.street + ', ' + v.city, filepath: './observations/' + n + '.csv',
    organization: v.organization + ' Botanical Society', amount: (n / 10).toFixed(1) + ' cm',
    date: '2026-' + String(i % 12 + 1).padStart(2, '0') + '-' + String(i % 28 + 1).padStart(2, '0'),
    note: plant + ' observed at ' + place, category: 'Field observations', language: v.language,
  };
}
export function buildCatalog({ layout = 'mixed', size = 500, category = 'products' } = {}) {
  if (!['mixed', 'separate', 'records'].includes(layout) || !Object.hasOwn(fields, category) ||
      !Number.isSafeInteger(size) || size < 1 || size > 200000) throw new RangeError('Invalid demo catalog settings');
  const selected = layout === 'separate' ? [[category, fields[category]]] : Object.entries(fields);
  const items = [];
  for (let i = 0; items.length < size; i++) {
    const row = i < anchors.length ? anchors[i] : observation(i - anchors.length);
    if (layout === 'records') { items.push({ ...row }); continue; }
    for (const [group, field] of selected) {
      if (!row[field]) continue;
      items.push({ id: row.id + ':' + field, text: row[field], kind: types[field],
        category: group, match: field === 'code' ? 'exact' : 'typo', recordId: row.id });
      if (items.length === size) break;
    }
  }
  const options = layout === 'records' ? { layout, fields: RECORD_FIELDS } : { layout, typeKey: 'kind', matchKey: 'match' };
  const description = layout === 'records' ? 'Each condition searches the declared fields of a record.' :
    layout === 'mixed' ? 'Independent values from twelve categories.' : categories.find(c => c.id === category).label + ' only.';
  return { items, options, description };
}
const example = (label, query, description, mode = 'combined', layout = 'mixed', category = 'products') =>
  ({ label, query, description, mode, layout, category });
export const scenarios = [
  example('Fruit trees', '(aple OR pear) tree NOT dwarf', 'Match apple or pear trees, allowing a typo in apple. Exclude dwarf varieties.'),
  example('Exact alternatives', '(apple OR pear) tree NOT dwarf', 'Expand the same alternatives using exact phrases.', 'logical'),
  example('A simple typo', 'appel tree', 'Find apple tree with two letters transposed.', 'nearfind'),
  example('Swapped words and a typo', 'tree aple', 'Try the words in a different order with one missing letter.'),
  example('Left to right', 'apple OR pear NOT dwarf', 'Apply the exclusion to the result of the alternatives.'),
  example('Nested alternatives', '((apple OR pear) tree AND wild) OR cherry tree', 'Find wild apple or pear trees, plus cherry trees.'),
  example('Search across fields', 'Dewi Kusma AND nusantara.example', 'Match a name and email within the same record.', 'combined', 'records'),
  example('Exact specimen codes', 'AbC-17', 'Specimen codes require a whole, case-sensitive match.', 'combined', 'records'),
  example('Literal parentheses', 'Apple (Gala)', 'Parentheses around a variety name remain part of the text.'),
  example('Phone formatting', '+6281276543210', 'Search the same number without spaces or dashes.', 'combined', 'separate', 'phones'),
  example('Web addresses', 'lumiere.example/docs/Étude', 'Omit the scheme and www prefix.', 'combined', 'separate', 'urls'),
  example('Latin diacritics', 'Joanna Wójck', 'Find a Polish name with a missing letter.', 'combined', 'separate', 'names'),
  example('Exclusions only', 'NOT dwarf', 'Browse plants after excluding dwarf varieties.', 'combined', 'separate'),
  example('Lowercase operators', 'birds and bees', 'Lowercase and is part of the phrase.'),
  example('Single-field phrases', 'apple tree', 'A name of apple and a description of tree cannot supply a single phrase.', 'logical', 'records'),
  example('Browse all entries', '*', 'Return every eligible entry in catalog order.', 'logical'),
];

export function benchmarkQueries({ layout, items }) {
  const values = layout === 'records'
    ? items.flatMap(row => [row.description, row.name, row.email, row.url, row.phone].filter(Boolean))
    : items.map(row => row.text);
  const plain = Array.from({ length: 30 }, (_, i) => {
    const value = values[(17 * i + 3) % values.length];
    if (i % 3 || value.length <= 5) return value;
    const middle = Math.floor(value.length / 2);
    return value.slice(0, middle) + value.slice(middle).replace(/\p{L}/u, '');
  });
  const compound = plain.map((a, i) => {
    const b = plain[(i + 7) % plain.length];
    return ['(' + a + ' OR ' + b + ')', a + ' NOT dwarf', a + ' AND ' + b,
      a + ' OR ' + b + ' NOT wild', 'NOT (' + a + ' OR ' + b + ')'][i % 5];
  });
  return [...plain, ...compound];
}
