// The street gazetteer: every named street of the larger cities, from
// OpenStreetMap, with its Georgian, Russian and English names (src/data/,
// built by scripts/build-streets.mjs).
//
// Two jobs. Lookup: what a subscriber typed — "Aleksandre Kazbegis gamziri",
// "Казбеги Александра", "пр. Казбеги", "I. Skhirtladze St" — becomes the real
// streets it may mean, whatever the script and the order of the words. Keys:
// a street picked from the gazetteer is matched against the notices by its
// surname, read off its canonical Georgian name, where it is the word in the
// genitive ("ალექსანდრე ყაზბეგის გამზირი"); and where the city has another
// street of that surname, a notice that names the other's first name or kind
// ("ირინე სხირტლაძის" against Simon's; "ყაზბეგის ქ." against the avenue) is
// not about this one.
//
// Street names © OpenStreetMap contributors, ODbL 1.0.
import { STREETS } from "./data/streets.ts";
import { skel, hasGeorgian, toNominative, addressLocal } from "./georgian.ts";
import type { Lang } from "./i18n.ts";

/** What kind of street a word says it is. */
type Kind =
  | "street" | "avenue" | "lane" | "deadend" | "square" | "highway" | "alley" | "embankment"
  | "rise" | "descent" | "block" | "micro" | "settlement" | "quarter" | "passage" | "bridge";

/**
 * Street words by kind, as skeletons: Georgian in its case forms and
 * abbreviations, then Russian, English and Georgian romanised. Whole words,
 * not prefixes, or "კუჩუხიძე" would be a street word.
 */
const KIND_WORDS: [Kind, RegExp, RegExp][] = [
  ["street", /^(k|kucha?|kuch(is|aze|as|ebi|ebis|ebze))$/, /^(ul|ulica|ulici|ulicu|st|str|stret|kucha|kuchis|kuchaze)$/],
  ["avenue", /^gamz(iri?|iris|irze|irs|irebi)?$/, /^(pr|prosp|prospekt|prospekta|prospekte|ave|av|avenu|gamz|gamziri|gamzirze|gamzirs)$/],
  ["lane", /^(shes|shesahv(evi|evis|evze|evs)?)$/, /^(per|pereulok|pereulka|pereulke|lane|ln|shesahvevi|shesahvevis)$/],
  ["deadend", /^chih(i|is|ze|s)?$/, /^(tup|tupik|tupika|tupike|blind|dead|end|chihi|chihis)$/],
  ["square", /^moed(ani|nis|anze|ans|ani)$/, /^(pl|ploshad|ploshadi|skuer|sq|moedani)$/],
  ["highway", /^gzatkecil(i|is|ze)?$/, /^(shose|hwy|highvai|gzatkecili)$/],
  ["alley", /^heiv(ani|nis|anze)$/, /^(aleia|alei|heivani)$/],
  ["embankment", /^sanapir(o|os|oze)$/, /^(nab|naberezhnaia|embankment|sanapiro)$/],
  ["rise", /^agmart(i|is|ze)$/, /^(podem|rise|agmarti)$/],
  ["descent", /^dagmart(i|is|ze)$/, /^(spusk|descent|dagmarti)$/],
  ["block", /^(kv|kvartal(i|is)?|kvartl(is)?)$/, /^(kv|kvartal|block|blok|kvartali)$/],
  ["micro", /^(mr|mkr|mikroraion(i|is)?)$/, /^(mkr|mikroraion|mikroraioni|microdistrict|mikrodistrikt)$/],
  ["settlement", /^dasahleb(a|is)$/, /^(pos|poselok|dasahleba|setlement)$/],
  ["quarter", /^(uban(i|is)?|ubn(is)?)$/, /^(ubani|kuarter)$/],
  ["passage", /^(gasasvlel|gasavlel)(i|is)?$/, /^(proezd|pasage)$/],
  ["bridge", /^hid(i|is|ze)$/, /^(most|bridg|hidi)$/],
];

/** Words that name nothing: "მე-3", "им. Руставели", "named after". */
const FILLER = /^(me|im|imeni|of|named|after)$/;

/** "улица" and "St." are what people say of any street; "проспект" is not. */
const LOOSE: Kind[] = ["street"];

export function kindOf(word: string): Kind | undefined {
  const k = skel(word);
  if (!k) return undefined;
  const ka = hasGeorgian(word);
  return KIND_WORDS.find(([, kaRe, otherRe]) => (ka ? kaRe : otherRe).test(k))?.[0];
}

/**
 * A name word, reduced so that its case forms and spellings meet: the Georgian
 * genitive "ყაზბეგის", romanised "Kazbegis", Russian "Казбеги" and "Kazbegi"
 * are all "kazbeg"; "Александра" and "Alexander" are "aleksandr".
 */
export function norm(word: string): string {
  if (/\d/.test(word)) return word.replace(/\D/g, "");
  let k = skel(hasGeorgian(word) ? toNominative(word) : word);
  // A Georgian genitive in Latin or Cyrillic letters: "Kazbegis", "Pshavelas".
  if (!hasGeorgian(word) && k.length >= 6) k = k.replace(/is$/, "").replace(/([aeiou])s$/, "$1");
  return k.length > 3 && /[aeiou]$/.test(k) ? k.slice(0, -1) : k;
}

interface Words {
  names: string[];
  nums: string[];
  kind?: Kind;
  /** An old or other name, not the one on the signs now. */
  alias?: boolean;
}

const ROMAN = /^X{0,2}(?:IX|IV|V?I{0,3})$/;

/** "III" → "3": Georgian names number their lanes so, "ვაჟა-ფშაველას III შესახვევი". */
export function roman(word: string): string | undefined {
  if (!word || !ROMAN.test(word)) return undefined;
  const v: Record<string, number> = { I: 1, V: 5, X: 10 };
  let n = 0;
  for (let i = 0; i < word.length; i++) {
    const a = v[word[i]!]!;
    const b = v[word[i + 1] ?? ""] ?? 0;
    n += a < b ? -a : a;
  }
  return String(n);
}

/** The words of a street name or a query: names, numbers and the kind said. */
function wordsOf(text: string): Words {
  const out: Words = { names: [], nums: [] };
  // "3-й переулок", "2nd Lane": the ordinal ending is not a word of its own.
  const plain = text.replace(/(\d+)\s*-?\s*(?:й|я|е|ый|ий|ой|ая|th|st|nd|rd)(?![\p{L}])/giu, "$1");
  // A lone "I" in Latin is an initial, "I. Skhirtladze"; in a Georgian name, a number.
  const romans = hasGeorgian(text);
  for (const w of plain.split(/[^\p{L}\p{N}'’]+/u)) {
    if (!w) continue;
    const r = romans || w.length > 1 ? roman(w) : undefined;
    if (r) {
      out.nums.push(r);
      continue;
    }
    if (/\d/.test(w)) {
      out.nums.push(norm(w));
      continue;
    }
    const kind = kindOf(w);
    if (kind) {
      out.kind ??= kind;
      continue;
    }
    const n = norm(w);
    if (n && !FILLER.test(n)) out.names.push(n);
  }
  return out;
}

export interface Street {
  ka: string;
  ru: string;
  en: string;
  kind?: Kind;
  /** Every name it goes by, as words. */
  variants: Words[];
}

const index = new Map<string, Street[]>();

function streetsOf(city: string): Street[] {
  let list = index.get(city);
  if (list) return list;
  list = (STREETS[city] ?? []).map(([ka, ru, en, ...also]) => {
    const variants = [
      ...[ka!, ru!, en!].filter(Boolean).map(wordsOf),
      ...also.filter(Boolean).map((a) => ({ ...wordsOf(a), alias: true })),
    ].filter((v) => v.names.length > 0);
    return { ka: ka!, ru: ru ?? "", en: en ?? "", kind: wordsOf(ka!).kind, variants };
  });
  index.set(city, list);
  return list;
}

/** Whether the gazetteer covers this municipality. */
export function hasStreets(city: string): boolean {
  return (STREETS[city]?.length ?? 0) > 0;
}

/** At most this many streets are offered for one query. */
const MAX_HITS = 5;

/** How far a typed word is from a word of the name; undefined if too far. */
function wordCost(q: string, t: string): number | undefined {
  if (q === t) return 0;
  if (q.length === 1) return t.startsWith(q) ? 0.2 : undefined; // an initial: "I. Skhirtladze"
  if (q.length >= 3 && t.startsWith(q)) return 0.5; // typed short: "Казб"
  if (t.length >= 4 && q.startsWith(t)) return 0.3; // a case ending: "Kazbegze"
  if (Math.min(q.length, t.length) >= 5 && withinOne(q, t)) return 0.8; // a typo
  return undefined;
}

/** Edit distance of at most one. */
function withinOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** How well the typed words fit one name of a street; undefined if they do not. */
function fit(q: Words, v: Words): number | undefined {
  const used = new Set<number>();
  let cost = 0;
  // Longest first, so "I" does not take the surname before "Skhirtladze" does.
  for (const w of [...q.names].sort((a, b) => b.length - a.length)) {
    let best: [number, number] | undefined;
    v.names.forEach((t, i) => {
      if (used.has(i)) return;
      const c = wordCost(w, t);
      if (c !== undefined && (!best || c < best[1])) best = [i, c];
    });
    if (!best) return undefined;
    used.add(best[0]);
    cost += best[1];
  }
  // A shorter name fits better; a numbered lane is not its avenue unless the
  // number is typed — "Важа-Пшавела 45" is the avenue, house 45.
  cost += (v.names.length - used.size) * 0.15;
  for (const n of v.nums) if (!q.nums.includes(n)) cost += 2;
  // The name it had: "Казбеги" is the avenue before the street renamed from it.
  return v.alias ? cost + 0.7 : cost;
}

export interface StreetHit {
  street: Street;
  cost: number;
}

/**
 * The streets of `city` that what was typed may mean, best first: every typed
 * word must be a word of one of a street's names, in any order and script.
 */
export function findStreets(typed: string, city: string): StreetHit[] {
  const q = wordsOf(typed);
  const hits = search(q, city);
  if (hits.length) return hits;
  // "Tbilisi Kazbegi", the city in front without a comma.
  const town = norm(city);
  return q.names.includes(town) ? search({ ...q, names: q.names.filter((n) => n !== town) }, city) : [];
}

function search(q: Words, city: string): StreetHit[] {
  if (q.names.join("").length < 4) return [];
  const hits: StreetHit[] = [];
  for (const street of streetsOf(city)) {
    let cost: number | undefined;
    for (const v of street.variants) {
      const c = fit(q, v);
      if (c !== undefined && (cost === undefined || c < cost)) cost = c;
    }
    if (cost === undefined) continue;
    if (q.kind && street.kind && q.kind !== street.kind) cost += LOOSE.includes(q.kind) ? 0.5 : 1.5;
    hits.push({ street, cost });
  }
  hits.sort((a, b) => a.cost - b.cost || a.street.ka.localeCompare(b.street.ka));
  const best = hits[0]?.cost ?? 0;
  return hits.filter((h) => h.cost <= best + 0.6).slice(0, MAX_HITS);
}

/** The one street a geocoder's name stands for, if it is clear which. */
export function streetNamed(name: string, city: string): Street | undefined {
  const exact = streetsOf(city).find((s) => s.ka === name || s.ru === name || s.en === name);
  if (exact) return exact;
  const [first, second] = findStreets(name, city);
  return first && (!second || first.cost < second.cost) ? first.street : undefined;
}

/**
 * A gazetteer street as a reader of `lang` knows it. Straight off the list,
 * not the search index: the bot's webhook calls this, and building the index
 * costs more CPU than a Worker request has.
 */
export function streetName(ka: string, city: string, lang: Lang): string {
  if (lang === "ka") return ka;
  const row = STREETS[city]?.find((r) => r[0] === ka);
  const name = lang === "ru" ? row?.[1] : row?.[2];
  return name || addressLocal(ka, lang);
}

/**
 * What tells this street from its namesakes in a notice: its own first name
 * and kind, and those of the other streets of the city with its surname.
 */
export interface Guard {
  kind?: Kind;
  first?: string;
  notKinds?: Kind[];
  notFirsts?: string[];
  /** The city has numbered lanes of its surname: "ყაზბეგის მე-2 შესახვევი" is one of them. */
  ordinals?: boolean;
  /** It is one of those lanes: the notice must give its number after the surname. */
  number?: string;
}

interface Parts {
  /** The surname, in the genitive as the canonical name has it. */
  head?: string;
  first?: string;
  numbered: boolean;
  number?: string;
  kind?: Kind;
  /** The name without its kind, for a phrase key. */
  name: string[];
}

function partsOf(ka: string): Parts {
  const words = ka.split(/\s+/).filter(Boolean);
  const name = words.filter((w) => !kindOf(w));
  const named = name.filter((w) => !numberOf(w) && w !== "მე");
  const head = named[named.length - 1];
  const first = named.length > 1 ? norm(named[0]!) : undefined;
  const at = head ? name.indexOf(head) : -1;
  // "9 აპრილის ქუჩა" is named by its number; "ვაჟა-ფშაველას III შესახვევი" is
  // the avenue's third lane.
  const numbered = name.slice(0, at).some((w) => numberOf(w));
  const number = name.slice(at + 1).map(numberOf).find(Boolean);
  return { head, first, numbered, ...(number ? { number } : {}), kind: words.map(kindOf).find(Boolean), name };
}

/** "III", "მე-3", "3" → "3". */
function numberOf(word: string): string | undefined {
  return roman(word) ?? /^(?:მე-?)?(\d+)/.exec(word)?.[1];
}

/** "ყაზბეგის" → "kazbeg", "წერეთლის" → "ceretl": the genitive without its ending. */
function genitiveStem(word: string): string {
  const k = skel(word.replace(/ის$/, "").replace(/([აეოუ])ს$/, "$1"));
  return k.length > 3 && /[aeiou]$/.test(k) ? k.slice(0, -1) : k;
}

/** The keys a gazetteer street is matched by, and what guards them. */
const surnames = new Map<string, Map<string, [string, Parts][]>>();

/** The city's streets by surname, built once: "kazbeg" → the avenue, the street, the lanes. */
function namesakes(city: string): Map<string, [string, Parts][]> {
  let map = surnames.get(city);
  if (map) return map;
  map = new Map();
  for (const [ka] of STREETS[city] ?? []) {
    const p = partsOf(ka!);
    if (!p.head) continue;
    const key = genitiveStem(p.head);
    map.set(key, [...(map.get(key) ?? []), [ka!, p]]);
  }
  surnames.set(city, map);
  return map;
}

export function streetSpec(ka: string, city: string): { keys: string[]; guard?: Guard } {
  const p = partsOf(ka);
  const phrase = () => {
    const k = skel(p.name.join(" "));
    return k.length > 4 && /[aeiou]$/.test(k) ? k.slice(0, -1) : k;
  };
  if (!p.head || p.numbered) return { keys: [phrase()].filter((k) => k.length >= 4) };
  const keys = new Set<string>();
  // The genitive as written, and the nominative: "წერეთლის" and "წერეთელი".
  keys.add(genitiveStem(p.head));
  keys.add(norm(p.head));
  // "ვაჟა-ფშაველას" is often just "ფშაველას".
  const tail = p.head.split("-").pop()!;
  if (tail !== p.head && genitiveStem(tail).length >= 5) keys.add(genitiveStem(tail));
  if ([...keys].some((k) => k.length < 5)) return { keys: [phrase()].filter((k) => k.length >= 4) };

  const guard: Guard = {
    ...(p.kind ? { kind: p.kind } : {}),
    ...(p.first ? { first: p.first } : {}),
    ...(p.number ? { number: p.number } : {}),
  };
  for (const [otherKa, o] of namesakes(city).get(genitiveStem(p.head)) ?? []) {
    if (otherKa === ka || o.numbered) continue;
    if (o.number) {
      if (!p.number) guard.ordinals = true;
      continue;
    }
    if (o.kind && o.kind !== p.kind && !(guard.notKinds ??= []).includes(o.kind)) guard.notKinds.push(o.kind);
    if (o.first && o.first !== p.first && !(guard.notFirsts ??= []).includes(o.first)) guard.notFirsts.push(o.first);
  }
  // Only what tells it from a namesake is worth keeping.
  if (!guard.notKinds && !guard.notFirsts && !guard.ordinals && !guard.number) return { keys: [...keys] };
  return { keys: [...keys], guard };
}

/**
 * Whether the street named at [start, end) of a notice may be the guarded
 * one: not another's first name before it, nor another's kind after it.
 */
export function guardAllows(text: string, [start, end]: [number, number], g: Guard): boolean {
  const before = text.slice(0, start);
  const prev = /(?:^|[\s(])([\p{L}]+)(\.?)\s*$/u.exec(before);
  if (prev && g.notFirsts && !kindOf(prev[1]!)) {
    const w = norm(prev[1]!);
    const initial = w.length === 1 && prev[2] === ".";
    for (const f of g.notFirsts) {
      if (initial ? f[0] === w && g.first?.[0] !== w : w.length >= 3 && (f.startsWith(w) || w.startsWith(f))) {
        return false;
      }
    }
  }
  const words = text.slice(end).match(/[\p{L}\p{N}-]+/gu)?.slice(0, 3) ?? [];
  // "ყაზბეგის მე-2 შესახვევი", "ყაზბეგის II ჩიხი" are lanes, not the avenue;
  // "ყაზბეგის 12" is a house on it. The lane's own number may follow its
  // avenue's: "ვაჟა-ფშაველას გამზ. III შეს.".
  const skip = /^(avenue|street)$/.test(kindOf(words[0] ?? "") ?? "") && words[1] ? 1 : 0;
  const lane = (i: number) => /^(lane|deadend)$/.test(kindOf(words[i] ?? "") ?? "");
  const ordinal = (i: number): string | undefined => {
    const w = words[i] ?? "";
    return roman(w) ?? /^მე-?(\d+)/.exec(w)?.[1] ?? (/^\d+$/.test(w) && lane(i + 1) ? w : undefined);
  };
  if (g.number) {
    if (ordinal(skip) !== g.number) return false;
    const kind = kindOf(words[skip + 1] ?? "");
    return !kind || !g.kind || kind === g.kind;
  }
  if (g.ordinals && (ordinal(0) || (skip && ordinal(1)))) return false;
  const kind = kindOf(words[0] ?? "");
  return !(kind && kind !== g.kind && g.notKinds?.includes(kind));
}
