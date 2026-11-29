/**
 * Shared hyperlocal grocery product & store search matcher.
 * Supports space/punctuation normalization, multi-word matching,
 * common Indian grocery transliterations/synonyms, and 1-typo tolerance
 * for longer search terms — with zero external or paid APIs.
 */

const GROCERY_SYNONYM_GROUPS: string[][] = [
  ['dal', 'daal', 'dhal', 'lentil', 'lentils', 'pulses', 'toor', 'arhar', 'moong', 'masoor', 'urad', 'chana'],
  ['atta', 'aata', 'flour', 'wheat', 'gehun', 'chakki', 'maida'],
  ['chawal', 'rice', 'basmati', 'kolam', 'sona', 'poha'],
  ['doodh', 'dudh', 'milk', 'dairy'],
  ['dahi', 'curd', 'yogurt', 'yoghurt'],
  ['paneer', 'panir', 'cottage'],
  ['ghee', 'ghi', 'butter', 'makkhan'],
  ['tel', 'oil', 'mustard', 'sunflower', 'groundnut', 'soyabean', 'refined'],
  ['namak', 'salt', 'sendha'],
  ['chini', 'cheeni', 'sakkar', 'shakkar', 'sugar', 'jaggery', 'gud'],
  ['chai', 'tea', 'patti', 'coffee'],
  ['haldi', 'turmeric'],
  ['mirch', 'mirchi', 'chilli', 'chili', 'pepper'],
  ['dhaniya', 'dhania', 'coriander'],
  ['jeera', 'jira', 'cumin'],
  ['masala', 'masale', 'spice', 'spices'],
  ['aloo', 'alu', 'potato', 'potatoes'],
  ['pyaz', 'pyaaz', 'kanda', 'onion', 'onions'],
  ['tamatar', 'tomato', 'tomatoes'],
  ['sabji', 'sabzi', 'vegetable', 'vegetables', 'veggies'],
  ['fal', 'phal', 'fruit', 'fruits'],
  ['seb', 'apple'],
  ['kela', 'banana'],
  ['aam', 'mango'],
  ['nimbu', 'lemon', 'lime'],
  ['besan', 'gram', 'chickpea'],
  ['sooji', 'suji', 'rava', 'semolina'],
  ['biscuit', 'biscuits', 'biskut', 'cookie', 'cookies'],
  ['namkeen', 'farsan', 'snacks', 'chips', 'bhujia'],
  ['sabun', 'soap', 'detergent', 'surf'],
  ['shampoo', 'hair'],
  ['toothpaste', 'paste', 'brush'],
  ['bread', 'pav', 'bun', 'bakery', 'cake', 'rusk'],
  ['juice', 'drink', 'drinks', 'beverage', 'beverages', 'cold', 'soda'],
  ['water', 'paani', 'pani'],
  ['egg', 'eggs', 'anda', 'ande']
];

const SYNONYM_MAP: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const group of GROCERY_SYNONYM_GROUPS) {
    for (const term of group) {
      const existing = map.get(term) || [];
      for (const peer of group) {
        if (peer !== term && !existing.includes(peer)) {
          existing.push(peer);
        }
      }
      map.set(term, existing);
    }
  }
  return map;
})();

export function normalizeSearchText(raw?: string | null): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchQuery(raw?: string | null): string[] {
  const normalized = normalizeSearchText(raw);
  if (!normalized) return [];
  return normalized.split(' ').filter(Boolean);
}

function isWithinEditDistanceOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a === b) return true;

  let i = 0;
  let j = 0;
  let edits = 0;

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    edits++;
    if (edits > 1) return false;
    if (a.length > b.length) {
      i++;
    } else if (b.length > a.length) {
      j++;
    } else {
      i++;
      j++;
    }
  }

  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
}

function tokenMatchesHaystack(token: string, haystackNormalized: string, haystackWords: string[]): boolean {
  if (haystackNormalized.includes(token)) return true;

  // Check synonym / transliteration peers (e.g. "daal" -> "dal", "aata" -> "atta")
  const synonyms = SYNONYM_MAP.get(token);
  if (synonyms) {
    for (const syn of synonyms) {
      if (haystackNormalized.includes(syn)) return true;
    }
  }

  // Tolerate 1 minor character typo for words >= 4 chars (e.g. "tommato" -> "tomato", "paner" -> "paneer")
  if (token.length >= 4) {
    for (const word of haystackWords) {
      if (word.length >= 3 && (word.startsWith(token) || isWithinEditDistanceOne(token, word))) {
        return true;
      }
    }
  }

  return false;
}

export function matchesProductSearch(
  product: {
    id?: number | string;
    name?: string | null;
    brand?: string | null;
    description?: string | null;
    category_name?: string | null;
    unit?: string | null;
    store_name?: string | null;
  },
  query: string,
  options?: { includeStoreName?: boolean; includeId?: boolean }
): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;

  const parts = [
    product.name || '',
    product.brand || '',
    product.description || '',
    product.category_name || '',
    product.unit || '',
    options?.includeStoreName ? product.store_name || '' : '',
    options?.includeId && product.id !== undefined ? String(product.id) : ''
  ];
  const haystackNormalized = normalizeSearchText(parts.join(' '));
  if (!haystackNormalized) return false;
  const haystackWords = haystackNormalized.split(' ').filter(Boolean);

  return tokens.every(token => tokenMatchesHaystack(token, haystackNormalized, haystackWords));
}

export function matchesStoreSearch(
  store: {
    name?: string | null;
    address?: string | null;
    locality?: string | null;
    city?: string | null;
    village?: string | null;
    district?: string | null;
    state?: string | null;
    pincode?: string | null;
    landmark?: string | null;
    description?: string | null;
    available_product_names?: string[] | null;
  },
  query: string,
  extraProductTerms?: string[]
): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;

  const storeFields = [
    store.name || '',
    store.address || '',
    store.locality || '',
    store.city || '',
    store.village || '',
    store.district || '',
    store.state || '',
    store.pincode || '',
    store.landmark || '',
    store.description || ''
  ];
  const storeHaystack = normalizeSearchText(storeFields.join(' '));
  const storeWords = storeHaystack ? storeHaystack.split(' ').filter(Boolean) : [];
  if (storeHaystack && tokens.every(t => tokenMatchesHaystack(t, storeHaystack, storeWords))) {
    return true;
  }

  const candidateTerms = [
    ...(Array.isArray(store.available_product_names) ? store.available_product_names : []),
    ...(Array.isArray(extraProductTerms) ? extraProductTerms : [])
  ];
  for (const term of candidateTerms) {
    const normTerm = normalizeSearchText(term);
    if (!normTerm) continue;
    const termWords = normTerm.split(' ').filter(Boolean);
    if (tokens.every(t => tokenMatchesHaystack(t, normTerm, termWords))) {
      return true;
    }
  }

  return false;
}
