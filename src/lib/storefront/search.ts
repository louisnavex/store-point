// Storefront catalogue search.
//
// Shoppers search by product name, SKU, or words from the description, and
// small typos should not produce a dead end. The catalogue is already loaded in
// full for the public shop, so this runs instantly in the browser without a
// round trip. Results are ranked: exact SKU/name matches first, then prefix and
// word matches, then typo-tolerant matches.

export interface SearchableProduct {
  name: string;
  sku: string;
  description: string;
  categoryName?: string;
  categoryParentName?: string | null;
}

/** Lowercase, strip accents and punctuation so "Café" matches "cafe". */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Bounded Levenshtein distance; returns `limit + 1` as soon as it is exceeded. */
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let minimum = i;
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (current[j]! < minimum) minimum = current[j]!;
    }
    if (minimum > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length]!;
}

function typoMatches(words: string[], token: string): boolean {
  if (token.length < 3) return false;
  const allowed = token.length <= 5 ? 1 : 2;
  return words.some(
    (word) =>
      Math.abs(word.length - token.length) <= allowed && distance(word, token, allowed) <= allowed,
  );
}

/**
 * Return products matching every word of the query, best match first.
 * An empty query returns the catalogue unchanged.
 */
export function searchProducts<T extends SearchableProduct>(products: T[], query: string): T[] {
  const needle = fold(query);
  if (!needle) return products;
  const tokens = needle.split(' ').filter(Boolean);
  if (tokens.length === 0) return products;

  const ranked: Array<{ product: T; score: number; index: number }> = [];

  products.forEach((product, index) => {
    const name = fold(product.name);
    const sku = fold(product.sku);
    const description = fold(product.description);
    const categoryName = fold(product.categoryName ?? '');
    const parentCategoryName = fold(product.categoryParentName ?? '');
    const nameWords = name.split(' ').filter(Boolean);
    const catWords = categoryName.split(' ').filter(Boolean);
    const parentWords = parentCategoryName.split(' ').filter(Boolean);
    const allWords = Array.from(
      new Set([
        ...nameWords,
        ...sku.split(' '),
        ...description.split(' '),
        ...catWords,
        ...parentWords,
      ].filter(Boolean)),
    );

    let score = 0;
    for (const token of tokens) {
      let tokenScore = 0;
      if (sku === needle) tokenScore = 130;
      else if (sku.includes(token)) tokenScore = 80;

      if (name === needle) tokenScore = Math.max(tokenScore, 120);
      else if (name.startsWith(token)) tokenScore = Math.max(tokenScore, 85);
      else if (nameWords.some((word) => word.startsWith(token))) tokenScore = Math.max(tokenScore, 70);
      else if (name.includes(token)) tokenScore = Math.max(tokenScore, 50);

      if (categoryName && (categoryName === token || catWords.includes(token))) {
        tokenScore = Math.max(tokenScore, 65);
      } else if (categoryName.includes(token)) {
        tokenScore = Math.max(tokenScore, 45);
      }

      if (parentCategoryName && (parentCategoryName === token || parentWords.includes(token))) {
        tokenScore = Math.max(tokenScore, 60);
      } else if (parentCategoryName.includes(token)) {
        tokenScore = Math.max(tokenScore, 40);
      }

      if (tokenScore === 0 && description.includes(token)) tokenScore = 30;
      if (tokenScore === 0 && typoMatches(allWords, token)) tokenScore = 20;

      // Every query word must match something, so "blue mug" doesn't return
      // every blue item when no mug exists.
      if (tokenScore === 0) return;
      score += tokenScore;
    }

    ranked.push({ product, score, index });
  });

  return ranked.sort((a, b) => b.score - a.score || a.index - b.index).map((entry) => entry.product);
}
