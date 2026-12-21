import stations from '../public/stations.json' with {type:'json'};
import {match} from './nakordoni.mjs';
const catalog=stations.map(([id,name,address,lat,lon,regular,diesel,brand])=>({id,lat,lon,regular,diesel,tags:' '+[name,address,brand].join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/benzina/g,'orlen').replace(/[^a-z0-9]+/g,' ')+' '}));
export async function petromapPrices(lat,lon,radius,key) {
 const prices={};
 const results=await Promise.allSettled(['petrol','diesel'].map(async family=>{
  let cursor;
  do {
   const url=new URL('https://api.petromap.eu/v2/places');
   url.search=new URLSearchParams({fuelFamily:family,country:'CZ',filter:'circle:'+lon+','+lat+','+radius*1000,...(cursor?{cursor}:{})});
   const response=await fetch(url,{headers:{'x-api-key':key,'User-Agent':'Palivo/1.0'},redirect:'error',signal:AbortSignal.timeout(6500)});
   if(!response.ok) throw Error('Petromap unavailable');
   const data=await response.json();
   for(const place of data.places||[]){
    const fuel=place.fuel,price=fuel?.price;
    if(!price||price.currency!=='CZK'||fuel.unit!=='L'||(family==='petrol'&&fuel.octane!==95)||price.amount<15||price.amount>100) continue;
    const saved=match({name:place.name,brand:place.network?.name,lat:place.location.lat,lng:place.location.lon},catalog);
    if(!saved) continue;
    const type=family==='petrol'?'regular':'diesel';
    const date=price.updatedAt;
    if(!Number.isFinite(Date.parse(date))) continue;
    ((prices[saved.id]||={})[type]||=[]).push({value:price.amount,source:'Petromap',group:'petromap',url:'https://petromap.eu/',confirmed:date,date,updated:price.changedAt||date,stale:Date.now()-Date.parse(date)>7*86400000,delayed:false});
   }
   cursor=data.nextCursor;
  }while(cursor);
 }));
 return {prices,unavailable:results.every(x=>x.status==='rejected')};
}
