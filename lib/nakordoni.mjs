import stations from '../public/stations.json' with {type:'json'};

const endpoint = 'https://nakordoni.eu/api/v2/data/fuel-stations';
const normalize = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\bbenzina\b/g,'orlen').replace(/[^a-z0-9]+/g,' ').trim();
const catalog = stations.map(([id,name,address,lat,lon,regular,diesel,brand]) => ({
  id,lat,lon,regular,diesel, tags:' ' + normalize([name,address,brand].join(' ')) + ' '
}));
const km = (aLat,aLon,bLat,bLon) => Math.hypot((aLat-bLat)*111.195,(aLon-bLon)*111.195*Math.cos((aLat+bLat)*Math.PI/360));

export function match(station, nearby) {
  const names = [station.brand,station.name].map(normalize).filter((name) => name.length > 2);
  const candidates = nearby.map((saved) => ({
    saved,
    distance: km(station.lat,station.lng,saved.lat,saved.lon),
    matchingName: names.some((name) => saved.tags.includes(' ' + name + ' '))
  })).filter((entry) => entry.distance <= .12).sort((a,b) => a.distance-b.distance);
  const named = candidates.filter((entry) => entry.matchingName);
  if (named.length && (!named[1] || named[1].distance - named[0].distance > .012)) return named[0].saved;
  if (named.length) return null;
  if (candidates[0]?.distance <= .045 && (!candidates[1] || candidates[1].distance - candidates[0].distance > .025)) return candidates[0].saved;
  return null;
}

function timestamp(value) {
  if (typeof value !== 'string') return null;
  const iso = value.includes('T') ? value : value.replace(' ','T') + 'Z';
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function quote(details) {
  if (!details || details.currency !== 'CZK' || typeof details.price !== 'number' || details.price < 15 || details.price > 100) return null;
  const confirmed = timestamp(details.confirmed_at);
  const updated = timestamp(details.updated_at);
  if (!confirmed || !updated) return null;
  return {
    value:details.price, confirmed, updated, date:confirmed,
    stale:details.stale === true, delayed:true, grade:details.grade, source:'Nakordoni',
    url:'https://nakordoni.eu/', group:'nakordoni'
  };
}

export function mapPrices(stationRows, lat, lon, radius) {
  const nearby = catalog.filter((station) => km(lat,lon,station.lat,station.lon) <= radius+.2);
  const prices = {};
  for (const station of stationRows) {
    if (station?.country !== 'CZ' || typeof station.lat !== 'number' || typeof station.lng !== 'number') continue;
    const saved = match(station,nearby);
    if (!saved) continue;
    const regular = [quote(station.prices?.e5),quote(station.prices?.e10)].filter(Boolean).sort((a,b) => Number(a.stale)-Number(b.stale) || Date.parse(b.confirmed)-Date.parse(a.confirmed))[0];
    for (const [fuel, price] of [['regular',regular], ['diesel',quote(station.prices?.diesel)]]) {
      if (!price || saved[fuel] === false) continue;
      const entry = prices[saved.id] ||= {};
      const existing = entry[fuel]?.[0];
      if (!existing || price.confirmed > existing.confirmed) entry[fuel] = [price];
    }
  }
  return prices;
}

let blockedUntil = 0;
const pending = new Map();
export async function pricesInArea(lat,lon,radius,key) {
  if (Date.now() < blockedUntil) return {prices:{}, limited:true};
  const box = lat + ',' + lon + ',' + radius;
  if (pending.has(box)) return pending.get(box);
  const request = (async () => {
    const params = new URLSearchParams({lat,lon,radius_km:radius,country:'CZ',limit:'20',lang:'cs'});
    try {
      const result = await fetch(endpoint + '?' + params, {
        headers:{Authorization:'Bearer ' + key,Accept:'application/json'},
        redirect:'error', signal:AbortSignal.timeout(6500), cache:'no-store'
      });
      if (result.status === 429) {
        const seconds = Number(result.headers.get('Retry-After')) || 300;
        blockedUntil = Date.now() + Math.min(86400,seconds) * 1000;
        return {prices:{}, limited:true};
      }
      if (!result.ok) return {prices:{}, unavailable:true};
      const output = await result.json();
      if (!output.ok || !Array.isArray(output.data?.stations)) return {prices:{}, unavailable:true};
      return {prices:mapPrices(output.data.stations,lat,lon,radius), limitedArea: output.data.total_found > output.data.stations.length};
    } catch {
      return {prices:{}, unavailable:true};
    }
  })();
  pending.set(box,request);
  try { return await request; } finally { pending.delete(box); }
}
