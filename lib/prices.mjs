import publishedPrices from './published-prices.json' with { type: 'json' };
import stations from '../public/stations.json' with { type: 'json' };
import STATION_SOURCES from './station-sources.json' with { type: 'json' };

const ONO_URL = 'https://www.tank-ono.cz/cz/index.php?lang=cz&page=cenik';
const GLOBUS_ROOT = 'https://www.globus.cz/';
const GLOBUS_SERVICE = '/sluzby-a-produkty/cerpaci-stanice-a-myci-linka';
const ZDAR_ROOT = 'https://www.zdar.cz/';
const FIVE_MINUTES = 300000;
const SOURCE_HEADERS = {'User-Agent': 'Palivo/1.0 (ceny pohonnych hmot; contact: palivo-v-okoli.vercel.app)'};

const entities = {nbsp:' ',amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'};
const decode = (value = '') => value.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (entity, name) => {
  if (name[0] !== '#') return entities[name] || entity;
  const number = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2),16) : Number(name.slice(1));
  return number <= 0x10ffff ? String.fromCodePoint(number) : entity;
});
const content = (value) => decode(value.replace(/<[^>]*>/g, '')).trim();
const normalize = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const priceValue = (value) => {
  const price = Number(String(value).trim().replace(',', '.'));
  return price >= 15 && price <= 100 ? Math.round(price * 100) / 100 : null;
};
const byId = new Map(stations.map(([id, , , , , regular, diesel]) => [id, {regular, diesel}]));

const requests = new Map();
function cached(key, ttl, load) {
  const existing = requests.get(key);
  if (existing && existing.expires > Date.now()) return existing.promise;
  const promise = Promise.resolve().then(load).catch((error) => {
    if (requests.get(key)?.promise === promise) requests.delete(key);
    throw error;
  });
  if (requests.size > 160) requests.delete(requests.keys().next().value);
  requests.set(key, {promise, expires: Date.now() + ttl});
  return promise;
}

async function get(url) {
  const response = await fetch(url, {headers:SOURCE_HEADERS, signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error(new URL(url).hostname + ' HTTP ' + response.status);
  return response;
}

function withPrice(record, id, fuel, details) {
  if (details.value === null || !byId.has(id) || byId.get(id)[fuel] === false) return;
  ((record[id] ||= {})[fuel] ||= []).push(details);
}

function parseOno(html, checked) {
  const table = [...html.matchAll(/<table\b[^>]*class=["']cenik["'][^>]*>([\s\S]*?)<\/table>/gi)]
    .map((match) => match[1].replace(/<!--[\s\S]*?-->/g, ''))
    .find((value) => value.includes('(CZK)'));
  if (!table) throw new Error('Tank ONO table missing');
  const headers = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((match) => match[1]);
  const gasoline = headers.findIndex((item) => item.includes('/n95_c.gif'));
  const diesel = headers.findIndex((item) => item.includes('/d_c.gif'));
  if (gasoline < 1 || diesel < 1) throw new Error('Tank ONO fuel columns missing');
  const match = html.match(/platnost od:\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/i);
  const date = match ? match[3] + '-' + match[2].padStart(2,'0') + '-' + match[1].padStart(2,'0') : 'unknown';
  const prices = {};
  for (const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const fields = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((field) => content(field[1]));
    if (!fields.length) continue;
    const station = STATION_SOURCES.ono[normalize(fields[0]).replace(/^cs /,'')];
    for (const [fuel,column] of [['regular',gasoline],['diesel',diesel]]) {
      withPrice(prices,station,fuel,{value:priceValue(fields[column]), source:'Tank ONO', group:'tank-ono', official:true, url:ONO_URL, date, checked});
    }
  }
  if (!Object.keys(prices).length) throw new Error('Tank ONO station matching failed');
  return prices;
}

function parseGlobus(html, slug, url, checked) {
  const prices = {};
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const label = row[1].match(/<th\b[^>]*>([\s\S]*?)<\/th>/i);
    const cell = row[1].match(/<td\b[^>]*>([\s\S]*?)<\/td>/i);
    if (!label || !cell) continue;
    const fuel = {'natural 95':'regular', diesel:'diesel',nafta:'diesel'}[normalize(content(label[1]))];
    if (!fuel) continue;
    withPrice(prices,STATION_SOURCES.globus[slug],fuel,{value:priceValue(content(cell[1])), source:'Globus', group:'globus', official:true, url, date:'unknown', checked});
  }
  if (!Object.keys(prices).length) throw new Error('Globus prices missing');
  return prices;
}

function parseZdar(html, slug, url, checked) {
  const section = html.match(/<div\b[^>]*id="nav_aktualni-ceny-phm"[^>]*>([\s\S]*?<\/table>)/i)?.[1];
  if (!section) throw new Error('ZDAR price section missing');
  const effective = content(section).match(/Platné od\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/i);
  const date = effective ? effective[3] + '-' + effective[2].padStart(2,'0') + '-' + effective[1].padStart(2,'0') : 'unknown';
  const prices = {};
  for (const row of section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const [label,value] = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => content(cell[1]));
    if (!label || !value) continue;
    const fuel = {'natural 95 ba 95':'regular','nafta motorova':'diesel'}[normalize(label)];
    if (!fuel) continue;
    withPrice(prices, STATION_SOURCES.zdar[slug], fuel, {
      value:priceValue(value.replace(/\s*Kč$/i,'')), source:'ZDAR', group:'zdar', official:true, url, date, checked
    });
  }
  if (!Object.keys(prices).length) throw new Error('ZDAR fuel prices missing');
  return prices;
}

function merge(results) {
  const merged = {};
  const unavailable = [];
  for (const result of results) {
    if (result.status !== 'fulfilled') {
      unavailable.push(result.reason?.message || 'Source unavailable');
      continue;
    }
    for (const [id, fuels] of Object.entries(result.value)) {
      for (const [fuel, entries] of Object.entries(fuels)) {
        const list = (merged[id] ||= {})[fuel] ||= [];
        for (const entry of entries) {
          const index = list.findIndex((other) => other.group === entry.group);
          if (index < 0) list.push(entry);
          else if ((entry.date || entry.checked) > (list[index].date || list[index].checked)) list[index] = entry;
        }
      }
    }
  }
  if (unavailable.length) console.warn('Fuel prices: ' + unavailable.join(', '));
  return {prices:merged, unavailable:unavailable.length};
}

function json(data, status = 200, seconds = 0) {
  return Response.json(data, {status, headers:{'Cache-Control':seconds ? 'public, max-age=' + seconds : 'no-store'}});
}

async function officialPrices() {
  const tasks = [];
  tasks.push(cached('ono', FIVE_MINUTES, async () => {
    const response = await get(ONO_URL);
    const bytes = await response.arrayBuffer();
    let html = new TextDecoder().decode(bytes);
    if (html.includes('\ufffd')) {
      try { html = new TextDecoder('windows-1250').decode(bytes); } catch { /* The authoritative page usually uses UTF-8. */ }
    }
    return parseOno(html, new Date().toISOString());
  }));
  for (const slug of Object.keys(STATION_SOURCES.globus)) {
    tasks.push(cached('globus:' + slug, FIVE_MINUTES, async () => {
      const url = GLOBUS_ROOT + slug + GLOBUS_SERVICE;
      return parseGlobus(await (await get(url)).text(), slug, url, new Date().toISOString());
    }));
  }
  for (const slug of Object.keys(STATION_SOURCES.zdar)) {
    tasks.push(cached('zdar:' + slug, FIVE_MINUTES, async () => {
      const url = ZDAR_ROOT + slug;
      return parseZdar(await (await get(url)).text(), slug, url, new Date().toISOString());
    }));
  }
  const observed = {};
  for (const [id, source, group, url, fuels] of publishedPrices) {
    for (const [fuel, [value, date]] of Object.entries(fuels)) {
      withPrice(observed, id, fuel, {value, source, group, url, date, snapshot:true});
    }
  }
  const live = await Promise.allSettled(tasks);
  const results = merge([...live, {status:'fulfilled', value:observed}]);
  return json(results, 200, results.unavailable ? 15 : 120);
}

async function search(query) {
  const term = query?.trim();
  if (!term || term.length > 80) return json({place:null},400);
  try {
    const places = await cached('search:' + normalize(term), 3600000, async () => {
      const url = new URL('https://photon.komoot.io/api/');
      url.search = new URLSearchParams({q:term,limit:18,countrycode:'CZ',lang:'default'});
      const data = await (await get(url)).json();
      const features = (data.features ?? []).filter((entry) => entry.properties.countrycode === 'CZ' && entry.properties.name);
      const key = normalize(term);
      const named = features.filter(({properties}) => {
        const name = normalize(properties.name);
        return properties.osm_key === 'place' &&
          ['city','town','village','hamlet','municipality','suburb'].includes(properties.osm_value) &&
          (name === key || name.startsWith(key + ' '));
      });
      const exactCity = named.find(({properties}) => properties.type === 'city' && normalize(properties.name) === key);
      const hits = exactCity ? [exactCity] : named.length ? named : features.slice(0,1);
      const unique = new Map();
      for (const {properties,geometry} of hits) {
        const [lon,lat] = geometry.coordinates;
        const area = properties.type === 'district' ? properties.city || properties.county : properties.county || properties.state;
        const label = properties.name + (area && area !== properties.name ? ' · ' + area : '');
        if (!unique.has(label)) unique.set(label,{lat,lon,name:properties.name,label});
      }
      return [...unique.values()].slice(0,6);
    });
    return json({place:places.length === 1 ? places[0] : null, places});
  } catch { return json({place:null},503); }
}

export { officialPrices, search };
