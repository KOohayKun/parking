// Place search over the bundled data: streets with house numbers, named places, districts, pasted coordinates.

import { norm, editDistance, typoBudget } from './text.js';
import { toXY } from './geo.js';

const KIND_RU = {
  cafe: 'кафе', restaurant: 'ресторан', fast_food: 'фастфуд', bar: 'бар', pub: 'паб', nightclub: 'клуб',
  ice_cream: 'мороженое', pharmacy: 'аптека', bank: 'банк', atm: 'банкомат', bureau_de_change: 'обменник',
  fuel: 'АЗС', car_wash: 'автомойка', car_rental: 'прокат авто', hospital: 'больница', clinic: 'клиника',
  doctors: 'врач', dentist: 'стоматология', veterinary: 'ветклиника', school: 'школа', kindergarten: 'детский сад',
  university: 'университет', college: 'колледж', library: 'библиотека', theatre: 'театр', cinema: 'кино',
  arts_centre: 'арт-центр', community_centre: 'дом культуры', police: 'полиция', post_office: 'почта',
  townhall: 'мэрия', courthouse: 'суд', place_of_worship: 'храм', marketplace: 'рынок', bus_station: 'автовокзал',
  events_venue: 'площадка для событий', supermarket: 'супермаркет', convenience: 'магазин', mall: 'торговый центр',
  department_store: 'универмаг', bakery: 'пекарня', butcher: 'мясная лавка', greengrocer: 'овощи и фрукты',
  hairdresser: 'парикмахерская', beauty: 'салон красоты', clothes: 'одежда', shoes: 'обувь',
  electronics: 'электроника', mobile_phone: 'телефоны', computer: 'компьютеры', furniture: 'мебель',
  hardware: 'хозтовары', doityourself: 'стройматериалы', florist: 'цветы', books: 'книги', optician: 'оптика',
  chemist: 'дрогери', pet: 'зоомагазин', car_repair: 'автосервис', car_parts: 'автозапчасти', car: 'автосалон',
  tyres: 'шиномонтаж', bicycle: 'велосипеды', sports: 'спорттовары', toys: 'игрушки', jewelry: 'ювелирный',
  travel_agency: 'турагентство', laundry: 'прачечная', dry_cleaning: 'химчистка', kiosk: 'киоск',
  hotel: 'отель', hostel: 'хостел', apartment: 'апартаменты', guest_house: 'гостевой дом', motel: 'мотель',
  museum: 'музей', attraction: 'достопримечательность', viewpoint: 'смотровая', artwork: 'арт-объект',
  information: 'инфоцентр', park: 'парк', garden: 'сад', playground: 'детская площадка',
  fitness_centre: 'фитнес', sports_centre: 'спорткомплекс', stadium: 'стадион', pitch: 'спортплощадка',
  marina: 'марина', beach_resort: 'пляж', monument: 'памятник', memorial: 'мемориал', castle: 'крепость',
  company: 'офис', government: 'госучреждение', it: 'IT-компания', lawyer: 'юрист', notary: 'нотариус',
  insurance: 'страховая', estate_agent: 'агентство недвижимости', laboratory: 'лаборатория',
};
const BIG = new Set(['mall', 'hospital', 'university', 'bus_station', 'stadium', 'theatre', 'marketplace', 'museum',
  'attraction', 'castle', 'townhall', 'supermarket', 'cinema', 'sports_centre', 'beach_resort', 'park', 'hotel']);
const SETTLE_RU = { city: 'город', town: 'город', village: 'село', suburb: 'пригород', quarter: 'район',
  neighbourhood: 'район', hamlet: 'посёлок' };
const NOISE = new Set(['ulica', 'ul', 'ulitsa', 'grad', 'srbija', 'serbia', 'serbija']);

export function kindLabel(kind) {
  return KIND_RU[kind] || (kind || '').replace(/_/g, ' ');
}

function houseParts(h) {
  const m = /^(\d+)(.*)$/.exec(h);
  return m ? [parseInt(m[1], 10), m[2]] : [NaN, h];
}
// "5đ", "5dj" and "12/a", "12a" are the same house
const houseKey = (h) => norm(String(h)).replace(/ /g, '');

export function buildSearch(places) {
  const entries = [];
  for (const r of places) {
    if (r[0] === 's') {
      const tokens = norm(r[1]).split(' ').filter(Boolean);
      entries.push({ type: 'street', name: r[1], settle: r[2], lat5: r[3], lon5: r[4], len: r[5], h: r[6],
        key: tokens.join(' '), tokens, alt: [] });
    } else if (r[0] === 'p') {
      const tokens = norm(r[1]).split(' ').filter(Boolean);
      const alt = norm(r[6] || '').split(' ').filter(Boolean);
      entries.push({ type: 'poi', name: r[1], kind: r[2], lat5: r[3], lon5: r[4], addr: r[5] || '',
        key: tokens.join(' '), tokens, alt });
    } else if (r[0] === 'c') {
      const tokens = norm(r[1]).split(' ').filter(Boolean);
      entries.push({ type: 'area', name: r[1], kind: r[2], lat5: r[3], lon5: r[4], key: tokens.join(' '), tokens, alt: [] });
    }
  }

  /** Score of one query word against an entry: 3 exact, 2 prefix, 1.2 typo, 0 no match. `last` = still being typed. */
  function wordScore(q, e, last, fuzzy) {
    let best = 0;
    for (let i = 0; i < e.tokens.length; i++) {
      const t = e.tokens[i];
      if (t === q) return 3;
      if (t.startsWith(q) && (last || q.length >= 3)) best = Math.max(best, 2);
    }
    if (best) return best;
    for (const t of e.alt) {
      if (t === q) return 2.2;
      if (last && t.startsWith(q) && q.length >= 3) best = Math.max(best, 1.6);
    }
    if (best || !fuzzy) return best;
    const budget = typoBudget(q.length);
    if (!budget) return 0;
    for (const t of e.tokens) {
      // compare with the word itself, or with its beginning while the user is still typing
      const target = last && t.length > q.length + 1 ? t.slice(0, q.length) : t;
      if (editDistance(q, target, budget) <= budget) return 1.2;
    }
    return 0;
  }

  function scoreEntry(qs, e, fuzzy) {
    let s = 0;
    for (let i = 0; i < qs.length; i++) {
      const w = wordScore(qs[i], e, i === qs.length - 1, fuzzy);
      if (!w) return 0;
      s += w;
    }
    s /= qs.length; // 0..3
    if (e.key === qs.join(' ')) s += 1.0;
    else if (e.tokens[0] === qs[0] || (e.tokens[0] || '').startsWith(qs[0])) s += 0.3;
    s -= 0.12 * Math.max(0, e.tokens.length - qs.length);
    if (e.type === 'street') s += 0.35 + Math.min(0.5, e.len / 4000) + Math.min(0.3, e.h.length / 900);
    else if (e.type === 'area') s += e.kind === 'city' ? 0.1 : 0.45;
    else if (BIG.has(e.kind)) s += 0.9;
    return s;
  }

  function findHouse(e, hn) {
    const h = e.h;
    if (!h || !h.length) return null;
    const want = houseKey(hn);
    const [num, suffix] = houseParts(want);
    let exact = null;
    let sameNum = null;
    let nearest = null;
    let nd = Infinity;
    for (let i = 0; i < h.length; i += 3) {
      const cur = typeof h[i] === 'number' ? String(h[i]) : houseKey(h[i]);
      if (cur === want) {
        exact = i;
        break;
      }
      const [n2, s2] = houseParts(cur);
      if (n2 === num && sameNum === null && (!suffix || !s2)) sameNum = i;
      if (!Number.isNaN(num) && !Number.isNaN(n2)) {
        // prefer the same side of the street (odd / even)
        const d = Math.abs(n2 - num) + (n2 % 2 === num % 2 ? 0 : 0.5);
        if (d < nd) {
          nd = d;
          nearest = i;
        }
      }
    }
    const pick = exact ?? sameNum ?? nearest;
    if (pick === null || pick === undefined) return null;
    return { hn: String(h[pick]), lat5: e.lat5 + h[pick + 1], lon5: e.lon5 + h[pick + 2], exact: exact !== null, sameNum: sameNum !== null,
      close: exact !== null || sameNum !== null || nd <= 6 };
  }

  /** A street that really has the typed house number should beat a namesake in another village. */
  function houseBonus(e, hn) {
    const h = findHouse(e, hn);
    if (!h) return -0.4;
    return h.exact ? 1.6 : h.sameNum ? 0.6 : h.close ? 0.1 : -0.4;
  }

  function coords(text) {
    // "45.2551, 19.8452", a Google Maps link with @45.25,19.84 or !3d45.25!4d19.84, or q=45.25,19.84
    const m =
      /!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/.exec(text) ||
      /[@=/](-?\d{1,2}\.\d{3,}),\s?(-?\d{1,3}\.\d{3,})/.exec(text) ||
      /^\s*(-?\d{1,2}[.,]\d{3,})\s*[,;\s]\s*(-?\d{1,3}[.,]\d{3,})\s*$/.exec(text);
    if (!m) return null;
    const lat = parseFloat(m[1].replace(',', '.'));
    const lon = parseFloat(m[2].replace(',', '.'));
    if (!(lat > 45.1 && lat < 45.4 && lon > 19.6 && lon < 20.05)) return { outside: true };
    return { lat, lon };
  }

  /**
   * Suggestions for a typed query.
   * near: optional { x, y } in metres (the map centre) – closer places win ties.
   */
  function query(text, near, limit = 8) {
    const c = coords(text);
    if (!c && /goo\.gl|maps\.app/i.test(text)) {
      return [{ type: 'note', title: 'В короткой ссылке Google нет координат', sub: 'В Google Картах зажми точку на карте, скопируй координаты и вставь их сюда' }];
    }
    if (c) {
      if (c.outside) return [{ type: 'note', title: 'Эти координаты за пределами Нови-Сада', sub: 'Пока есть данные только по Нови-Саду и окрестностям' }];
      return [{ type: 'coord', title: c.lat.toFixed(5) + ', ' + c.lon.toFixed(5), sub: 'Координаты', lat: c.lat, lon: c.lon }];
    }
    // "oslobodjenja100" -> "oslobodjenja 100"
    const spaced = String(text).replace(/([^\d\s.,/-]{4,})(\d)/g, '$1 $2');
    let qs = norm(spaced).split(' ').filter((t) => t && !NOISE.has(t));
    if (!qs.length) return [];

    const run = (words, fuzzy) => {
      const res = [];
      for (const e of entries) {
        const s = scoreEntry(words, e, fuzzy);
        if (s > 0) res.push([s, e]);
      }
      return res;
    };

    // 1) the whole text as a name, 2) the same without a trailing house number
    let hn = null;
    let res = run(qs, false);
    const nameHasNumber = new Set(res.map(([, e]) => e)); // "Nova 14", "Trg 27. marta": the number is part of the name
    const lastTok = qs[qs.length - 1];
    const looksLikeHouse = qs.length > 1 && /^\d+[a-z]{0,2}$/.test(lastTok);
    if (looksLikeHouse) {
      const withoutHn = run(qs.slice(0, -1), false).filter(([, e]) => e.type === 'street');
      if (withoutHn.length) {
        hn = lastTok;
        // names that really contain the number ("Nova 14", "Trg 27. marta") stay ahead
        res = res.map(([s, e]) => [s + 2.6, e]).concat(withoutHn.map(([s, e]) => [s + 0.6 + houseBonus(e, hn), e]));
        qs = qs.slice(0, -1);
      }
    }
    if (res.length < 4) {
      const fz = run(qs, true).map(([s, e]) => [s - 0.4, e]);
      const seen = new Set(res.map(([, e]) => e));
      for (const r of fz) if (!seen.has(r[1])) res.push(r);
      if (looksLikeHouse && !hn) {
        const fz2 = run(qs.slice(0, -1), true).filter(([, e]) => e.type === 'street');
        if (fz2.length) {
          hn = lastTok;
          for (const [s, e] of fz2) if (!seen.has(e)) res.push([s + houseBonus(e, hn), e]);
        }
      }
    }
    if (!res.length && qs.length >= 2) {
      // nothing matches every word: forgive one of them ("dom zdravlja liman" still finds the clinics)
      const seen = new Set();
      for (let i = 0; i < qs.length; i++) {
        const rest = qs.filter((_, k) => k !== i);
        for (const [s, e] of run(rest, true)) {
          if (seen.has(e)) continue;
          seen.add(e);
          res.push([s - 1, e]);
        }
      }
    }
    if (near) {
      for (const r of res) {
        const [x, y] = toXY(r[1].lat5 / 1e5, r[1].lon5 / 1e5);
        r[0] -= Math.min(0.6, Math.hypot(x - near.x, y - near.y) / 12000);
      }
    }
    res.sort((a, b) => b[0] - a[0]);

    const out = [];
    const seenTitle = new Set();
    for (const [, e] of res) {
      let item;
      if (e.type === 'street') {
        const house = hn && !nameHasNumber.has(e) ? findHouse(e, hn) : null;
        if (hn && house) {
          item = {
            type: 'address',
            title: e.name + ' ' + house.hn,
            sub: e.settle + (house.exact ? '' : house.close ? ' · ближайший дом к № ' + hn : ' · дома № ' + hn + ' нет в данных, показан ближайший'),
            lat: house.lat5 / 1e5,
            lon: house.lon5 / 1e5,
          };
        } else {
          item = { type: 'street', title: e.name, sub: e.settle + ' · улица' + (hn && !nameHasNumber.has(e) ? ' (номера домов не размечены)' : ''), lat: e.lat5 / 1e5, lon: e.lon5 / 1e5 };
        }
      } else if (e.type === 'poi') {
        item = { type: 'poi', title: e.name, sub: [kindLabel(e.kind), e.addr].filter(Boolean).join(' · '), lat: e.lat5 / 1e5, lon: e.lon5 / 1e5 };
      } else {
        item = { type: 'area', title: e.name, sub: SETTLE_RU[e.kind] || 'район', lat: e.lat5 / 1e5, lon: e.lon5 / 1e5 };
      }
      const k = item.title + '|' + item.sub;
      if (seenTitle.has(k)) continue;
      seenTitle.add(k);
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  }

  return { size: entries.length, query };
}
