import {petromapPrices} from '../lib/petromap.mjs';
import {pricesInArea} from '../lib/nakordoni.mjs';

function json(data, status=200) {
  return Response.json(data,{status, headers:{'Cache-Control':'private, no-store'}});
}

export async function POST(request) {
  if (request.headers.get('origin') !== new URL(request.url).origin || request.headers.get('sec-fetch-site') === 'cross-site') {
    return json({error:'Invalid origin'},403);
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({error:'Invalid format'},415);
  if (Number(request.headers.get('content-length')) > 200) return json({error:'Invalid area'},400);
  let area;
  try { area = await request.json(); } catch { return json({error:'Invalid area'},400); }
  const {lat,lon,radius} = area ?? {};
  if (![lat,lon].every((value) => typeof value === 'number' && Number.isFinite(value)) ||
      lat < 48.5 || lat > 51.1 || lon < 12 || lon > 19 || ![9,14,25].includes(radius) ||
      Math.abs(lat*20-Math.round(lat*20)) > .00001 || Math.abs(lon*20-Math.round(lon*20)) > .00001) {
    return json({error:'Invalid area'},400);
  }
  const key = process.env.NAKORDONI_API_KEY;
  const results=await Promise.allSettled([
    key ? pricesInArea(lat,lon,radius,key) : Promise.resolve({prices:{},unavailable:true}),
    process.env.PETROMAP_API_KEY ? petromapPrices(lat,lon,radius,process.env.PETROMAP_API_KEY) : Promise.resolve({prices:{},unavailable:true})
  ]);
  const prices={};
  for(const result of results){
    if(result.status!=='fulfilled') continue;
    for(const [id,fuels] of Object.entries(result.value.prices)) for(const [fuel,entries] of Object.entries(fuels)) ((prices[id]||={})[fuel]||=[]).push(...entries);
  }
  return json({prices,unavailable:results.every(r=>r.status==='rejected'||r.value.unavailable),limitedArea:results.some(r=>r.status==='fulfilled'&&r.value.limitedArea)});

}
