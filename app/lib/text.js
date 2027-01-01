// Text helpers for search: everything is compared in lower-case Latin without diacritics,
// so "Булевар ослобођења", "Bulevar oslobođenja" and "bulevar oslobodjenja" all match.

const CYR = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'đ', е: 'e', ж: 'ž', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj',
  м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'ć', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'č',
  џ: 'dž', ш: 'š',
  // Russian letters, for people typing on a Russian keyboard
  ё: 'e', й: 'j', щ: 'šč', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'ju', я: 'ja', і: 'i',
};

const FOLD = {
  đ: 'dj', č: 'c', ć: 'c', š: 's', ž: 'z', á: 'a', é: 'e', í: 'i', ó: 'o', ö: 'o', ő: 'o', ú: 'u', ü: 'u', ű: 'u',
  ä: 'a', ß: 'ss', ë: 'e', è: 'e', à: 'a', â: 'a', ê: 'e', î: 'i', ô: 'o', û: 'u', ç: 'c', ñ: 'n', ý: 'y',
};

/** Serbian (and Russian) Cyrillic -> Latin, keeping capital letters. */
export function latin(s) {
  let out = '';
  for (const ch of s || '') {
    const lo = ch.toLowerCase();
    const t = CYR[lo];
    if (t === undefined) out += ch;
    else out += ch !== lo && t ? t[0].toUpperCase() + t.slice(1) : t;
  }
  return out;
}

/** Search key: Latin, lower case, no diacritics, single spaces. */
export function norm(s) {
  let out = '';
  for (const ch of latin(s || '').toLowerCase()) out += FOLD[ch] ?? ch;
  // a typed "dj" and a transliterated "đ" must meet; so must "dž"/"dz"
  return out.replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Damerau–Levenshtein distance with an upper bound; returns bound + 1 when it is exceeded. */
export function editDistance(a, b, bound) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > bound) return bound + 1;
  let prev2 = null;
  let prev = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    const cur = new Array(lb + 1);
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > bound) return bound + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[lb];
}

/** How many typos we forgive for a word of this length. */
export function typoBudget(len) {
  return len >= 8 ? 2 : len >= 4 ? 1 : 0;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
