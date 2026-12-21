const $ = (id) => document.getElementById(id);
const paths = {
  fuel: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M2 21h16M7 7h6v5H7zm9 6h2a2 2 0 0 1 2 2v3a1 1 0 0 0 2 0v-7l-3-3"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  pin: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  enter: '<path d="M20 6v5a4 4 0 0 1-4 4H5m5-5-5 5 5 5"/>',
  radius: '<circle cx="12" cy="12" r="8"/><path d="m12 12 5-5"/><circle cx="12" cy="12" r="1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>'
};
const icon = (name) => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
document.querySelectorAll('[data-icon]').forEach((element) => { element.innerHTML = icon(element.dataset.icon); });

const czechPrice = new Intl.NumberFormat('cs-CZ', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const czechDistance = new Intl.NumberFormat('cs-CZ', {maximumFractionDigits: 1});
const czechDate = new Intl.DateTimeFormat('cs-CZ', {day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Prague'});
const fuelLabels = {regular: 'Benzín 95', diesel: 'Nafta'};
const cityShortcuts = {
  praha: [50.087, 14.421, 'Praha'], brno: [49.195, 16.607, 'Brno'], ostrava: [49.835, 18.292, 'Ostrava'],
  plzen: [49.748, 13.378, 'Plzeň'], liberec: [50.769, 15.058, 'Liberec'], olomouc: [49.594, 17.251, 'Olomouc'],
  'ceske budejovice': [48.974, 14.475, 'České Budějovice'], 'hradec kralove': [50.211, 15.832, 'Hradec Králové'],
  pardubice: [50.037, 15.78, 'Pardubice'], zlin: [49.226, 17.667, 'Zlín'], jihlava: [49.396, 15.591, 'Jihlava']
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const normalize = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
let origin = cityShortcuts.praha.slice(0, 2);
let locationLabel = 'Praha';
let fuel = 'regular';
let radius = 10;
let limit = 15;
let catalog = null;
let prices = {};
let localPrices = {};
let localArea = '';
let localSequence = 0;
let localState = '';
let activeArea = false;
let priceState = 'loading';
let queryRequest = 0;
let filter = '';
let selected = null;
let gps = null;
let map;
let markerLayer;
let gpsMarker;
let markers = new Map();
let visibleStations = [];
const distance = (a, b) => {
  const radians = Math.PI / 180;
  const latitude = (b[0] - a[0]) * radians;
  const longitude = (b[1] - a[1]) * radians;
  const delta = Math.sin(latitude / 2) ** 2 + Math.cos(a[0] * radians) * Math.cos(b[0] * radians) * Math.sin(longitude / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, delta)));
};
const formatDistance = (km) => km < 1 ? Math.round(km * 1000) + ' m' : czechDistance.format(km) + ' km';
const stationCount = (n) => n + (n === 1 ? ' stanice' : n > 1 && n < 5 ? ' stanice' : ' stanic');
const matches = (station, terms) => terms.every((term) => station.search.includes(term));

function notice(text = '') {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function resultFor(id) {
  const candidates = [...(prices[id]?.[fuel] ?? []), ...(localPrices[id]?.[fuel] ?? [])];
  if (!candidates.length) return null;
  const freshCutoff = Date.now() - 7 * 86400000;
  const fresh = candidates.filter((entry) => !entry.snapshot && !entry.stale && Date.parse(entry.date === 'unknown' ? entry.checked : entry.date || entry.checked) >= freshCutoff);
  const entries = fresh.length ? fresh : candidates;
  const groups = new Map();
  for (const entry of entries) {
    const cents = Math.round(entry.value * 100);
    const group = groups.get(cents) || new Map();
    group.set(entry.group, entry);
    groups.set(cents, group);
  }
  const ranked = [...groups.entries()].map(([cents, records]) => ({
    value: cents / 100,
    count: records.size,
    official: [...records.values()].some((entry) => entry.official),
    snapshot: [...records.values()].every((entry) => entry.snapshot),
    provider: [...records.values()].find((entry) => ['nakordoni','petromap'].includes(entry.group)),
    newest: Math.max(...[...records.values()].map((entry) => Date.parse(entry.date === 'unknown' ? entry.checked : entry.date || entry.checked)))
  })).sort((a, b) => b.count - a.count || Number(b.official) - Number(a.official) || b.newest - a.newest);
  return {...ranked[0], candidates, stale: !fresh.length, differs: new Set(entries.map((entry) => entry.value)).size > 1};
}

const observedDate = new Intl.DateTimeFormat('cs-CZ',{day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Prague'});
function observedLabel(entry) {
  const hours = Math.max(0,Math.ceil((Date.now()-Date.parse(entry.confirmed))/3600000));
  return (entry.stale ? 'Starší · ' : '') + (hours < 24 ? hours + ' h' : Math.ceil(hours / 24) + ' d.') + ' od potvrzení';
}

function stationDetail(station, result) {
  const detail = element('div', 'station-detail');
  if (result) {
    const agreement = result.count > 1 ? 'Shoda ' + result.count + ' zdrojů.' : 'Cena z jednoho zdroje.';
    detail.append(element('p', '', [agreement, result.differs ? 'Další zdroj uvádí jinou cenu.' : '', result.snapshot ? 'Poslední dohledaný údaj.' : result.stale ? 'Cena je starší než týden.' : ''].filter(Boolean).join(' ')));
    const list = element('ul');
    for (const entry of result.candidates) {
      const item = element('li');
      const link = element('a', '', entry.source);
      link.href = entry.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const published = entry.date && entry.date !== 'unknown';
      const dateLabel = published ? (entry.snapshot ? 'záznam z ' : entry.approximate ? 'hlášeno přibližně ' : 'platí od ') : entry.date === 'unknown' ? 'datum ceny neznámé, načteno ' : 'načteno ';
      if (['nakordoni','petromap'].includes(entry.group)) {
        item.append(link, ' · ' + czechPrice.format(entry.value) + ' Kč/l · potvrzeno ' + observedDate.format(new Date(entry.confirmed)) + (entry.delayed ? ' · zpožděný zdroj' : '') + (entry.stale ? ' · starší cena' : ''));
      } else {
        item.append(link, ' · ' + czechPrice.format(entry.value) + ' Kč/l · ' + dateLabel + czechDate.format(new Date(published ? entry.date : entry.checked)));
      }
      list.append(item);
    }
    detail.append(list);
  } else {
    detail.append(element('p', '', priceState === 'loading' ? 'Načítám ceny…' : 'Pro tuto stanici nemáme cenu vybraného paliva.'));
  }
  const mapLinks = element('div','station-map-links');
  const coordinates = station.lat + ',' + station.lon;
  const search = [station.name,station.address].filter(Boolean).join(', ');
  const mapy = new URL('https://mapy.com/fnc/v1/search');
  mapy.search = new URLSearchParams({query:search,center:station.lon + ',' + station.lat,zoom:'17'});
  const google = new URL('https://www.google.com/maps/search/');
  google.search = new URLSearchParams({api:'1',query:station.address ? search : coordinates});
  for (const [title,url] of [['Mapy.com',mapy],['Google Maps',google]]) {
    const link = element('a','popup-link',title);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    mapLinks.append(link);
  }
  const directions = element('a', 'popup-link', 'Trasa v Apple Mapách');
  directions.href = 'https://maps.apple.com/?daddr=' + station.lat + ',' + station.lon + '&dirflg=d';
  directions.target = '_blank';
  directions.rel = 'noopener noreferrer';
  mapLinks.append(directions);
  detail.append(mapLinks);
  return detail;
}

function rowFor(station, result) {
  const isSelected = selected === station.id;
  const row = element('li', 'station' + (isSelected ? ' active' : ''));
  row.id = 'station-' + station.id;
  const main = element('button', 'station-main');
  main.type = 'button';
  main.setAttribute('aria-expanded', String(isSelected));
  const symbol = element('span', 'station-icon');
  symbol.innerHTML = icon('fuel');
  const information = element('span');
  information.append(element('span', 'station-name', station.name));
  if (station.address) information.append(element('span', 'station-address', station.address));
  const numbers = element('span');
  const price = result ? element('span', 'station-price' + (result.stale ? ' stale' : ''), czechPrice.format(result.value) + ' ') :
    element('span', 'station-price missing', priceState === 'loading' ? '…' : 'Cena chybí');
  if (result) price.append(element('small', '', 'Kč/l'));
  numbers.append(price);
  if (result?.count > 1) numbers.append(element('span', 'quote-age', 'Shoda ' + result.count + ' zdrojů'));
  if (result?.snapshot) numbers.append(element('span', 'distance', 'Poslední známá'));
  if (result?.provider) numbers.append(element('span', 'quote-age', observedLabel(result.provider)));
  numbers.append(element('span', 'distance', formatDistance(station.distance)));
  main.append(symbol, information, numbers);
  main.addEventListener('click', () => selectStation(station, 'list', main));
  row.append(main);
  if (isSelected) row.append(stationDetail(station, result));
  return row;
}

function selectStation(station, from, focus) {
  selected = selected === station.id ? null : station.id;
  render();
  if (from === 'list' && focus) $('station-' + station.id)?.querySelector('button')?.focus({preventScroll:true});
  if (!selected || !map) return;
  map.panTo([station.lat, station.lon], {animate: !reduceMotion});
  markers.get(station.id)?.openPopup();
}

function renderMap(stations) {
  if (!map) return;
  visibleStations = stations;
  markerLayer.clearLayers();
  markers = new Map();
  const withPrice = stations.filter((station) => resultFor(station.id));
  const chosenStation = stations.find((station) => station.id === selected);
  const prioritized = [...new Map([...(chosenStation ? [chosenStation] : []), ...withPrice, ...stations].map((station) => [station.id, station])).values()];
  const occupied = [];
  const bounds = map.getBounds().pad(.06);
  for (const station of prioritized) {
    const result = resultFor(station.id);
    const price = result && czechPrice.format(result.value);
    const chosen = selected === station.id;
    const size = price ? (result.provider ? [57, 42] : [52, 31]) : [24, 24];
    if (!chosen && !bounds.contains([station.lat,station.lon])) continue;
    const pixel = map.latLngToContainerPoint([station.lat,station.lon]);
    const box = {x:pixel.x, y:pixel.y, w:size[0], h:size[1]};
    if (!chosen && occupied.some((other) => Math.abs(box.x-other.x) < (box.w+other.w)/2+4 && Math.abs(box.y-other.y) < (box.h+other.h)/2+4)) continue;
    occupied.push(box);
    const marker = L.marker([station.lat, station.lon], {
      icon: L.divIcon({className: 'map-pin', html: '<span class="pin-label' + (price ? (result.stale ? ' stale' : '') : ' unknown') + (chosen ? ' chosen' : '') + (result?.provider ? ' dated-pin' : '') + '">' + (price || icon('fuel')) + (result?.provider ? '<small>' + observedLabel(result.provider).replace(' od potvrzení','') + '</small>' : '') + '</span>', iconSize: size}),
      title: station.name + (price ? ' · ' + price + ' Kč/l' : ''),
      alt: station.name,
      zIndexOffset: chosen ? 3000 : price ? 1000 : 0
    }).addTo(markerLayer);
    const popup = element('div');
    popup.append(element('strong', 'popup-title', station.name));
    if (station.address) popup.append(element('span', '', station.address));
    popup.append(element('strong', 'popup-price', price ? price + ' Kč/l' : 'Cena chybí'));
    if (result?.snapshot) popup.append(element('span', 'distance', 'Poslední známá cena'));
    if (result?.provider) {
      popup.append(element('p', 'quote-annotation', observedLabel(result.provider) + ' · zpožděný zdroj'));
      const attribution = element('a','popup-link','Data by nakordoni.eu');
      attribution.href = 'https://nakordoni.eu/';
      popup.append(attribution, document.createElement('br'));
    }
    const details = element('a', 'popup-link', 'Detail stanice');
    details.href = '#station-' + station.id;
    details.addEventListener('click', (event) => {
      event.preventDefault();
      const index = stations.findIndex((entry) => entry.id === station.id);
      limit = Math.max(limit, index + 1);
      selected = station.id;
      render();
      $('station-' + station.id)?.scrollIntoView({behavior: reduceMotion ? 'auto' : 'smooth', block: 'center'});
    });
    popup.append(details);
    marker.bindPopup(popup, {autoPan: false});
    markers.set(station.id, marker);
  }
  if (gps) {
    if (gpsMarker) gpsMarker.setLatLng(gps);
    else gpsMarker = L.marker(gps, {icon: L.divIcon({className: 'my-dot', iconSize:[17,17]}), title: 'Moje poloha', alt: 'Moje poloha', zIndexOffset: 5000}).addTo(map);
  }
}

function render() {
  if (!catalog) return;
  const terms = normalize(filter).split(' ').filter(Boolean);
  const stations = catalog
    .filter((station) => station[fuel] !== false && matches(station, terms))
    .map((station) => ({...station, distance: distance(origin, [station.lat, station.lon])}))
    .filter((station) => station.distance <= radius)
    .sort((a, b) => a.distance - b.distance);
  $('location').textContent = locationLabel;
  $('map-fuel').textContent = fuelLabels[fuel];
  const withPrice = stations.filter((station) => resultFor(station.id)).length;
  const hasLocal = stations.some((station) => localPrices[station.id]?.[fuel]?.length);
  $('map-credit').hidden = !hasLocal;
  $('local-credit').hidden = !hasLocal;
  $('local-status').hidden = !localState;
  $('local-status').textContent = localState;
  $('count').textContent = stationCount(stations.length) + ' · ' + withPrice + ' s cenou';
  $('stations').replaceChildren(...stations.slice(0, limit).map((station) => rowFor(station, resultFor(station.id))));
  if (!stations.length) $('stations').append(element('li', 'empty', filter ? 'V tomto okruhu jsme nenašli pumpu odpovídající hledání.' : 'V tomto okruhu nejsou v mapě žádné pumpy. Zkus zvětšit okruh.'));
  $('more').hidden = stations.length <= limit;
  $('coverage').hidden = priceState === 'loading' || !!withPrice;
  if (localState === 'Načítám ceny v okolí…') $('coverage').hidden = true;
  if (!$('coverage').hidden) $('coverage').textContent = priceState === 'error' ? 'Ceny se nepodařilo načíst. Zkus stránku obnovit.' : 'Pro vybrané palivo tu zatím nemáme cenu. Zkus větší okruh.';
  renderMap(stations);
}

function viewOrigin() {
  if (!map) return;
  const zoom = radius >= 50 ? 9 : radius >= 25 ? 10 : radius >= 10 ? 12 : 13;
  map.setView(origin, zoom, {animate: !reduceMotion});
  $('map-area').hidden = true;
}

async function loadLocalPrices() {
  const round = (value) => Math.round(value * 20) / 20;
  const area = {lat:round(origin[0]),lon:round(origin[1]),radius:radius <= 5 ? 9 : radius <= 10 ? 14 : 25};
  const areaKey = JSON.stringify(area);
  if (localArea === areaKey) { render(); return; }
  localArea = areaKey;
  const sequence = ++localSequence;
  localPrices = {};
  if (area.lat < 48.5 || area.lat > 51.1 || area.lon < 12 || area.lon > 19) { localState = ''; render(); return; }
  localState = 'Načítám ceny v okolí…';
  render();
  try {
    const response = await fetch('/api/local-prices',{method:'POST',headers:{'Content-Type':'application/json'},body:areaKey});
    if (!response.ok) throw new Error('Local prices unavailable');
    const data = await response.json();
    if (sequence !== localSequence) return;
    localPrices = data.prices;
    localState = data.limited ? 'Regionální zdroj dosáhl limitu. Zobrazuji dostupné ceny z ostatních zdrojů.' : data.unavailable ? 'Regionální zdroj je právě nedostupný.' : radius === 50 || data.limitedArea ? 'Regionální zdroj pokrývá část vybraného okruhu.' : '';
    if (data.unavailable || data.limited) localArea = '';
  } catch {
    if (sequence !== localSequence) return;
    localState = 'Regionální zdroj je právě nedostupný.';
    localArea = '';
  }
  render();
}

function changeOrigin(point, label, move = true) {
  origin = point;
  locationLabel = label;
  selected = null;
  limit = 15;
  filter = '';
  $('query').value = '';
  closePlaceChoices();
  notice();
  if (move) viewOrigin();
  else $('map-area').hidden = true;
  activeArea = true;
  loadLocalPrices();
}

if (window.L) {
  map = L.map('map', {zoomControl:false, scrollWheelZoom:false, minZoom:6, maxZoom:19, zoomAnimation:!reduceMotion, attributionControl:true});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxNativeZoom:19, maxZoom:19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  L.control.zoom({position:'bottomright', zoomInTitle:'Přiblížit', zoomOutTitle:'Oddálit'}).addTo(map);
  map.attributionControl.setPrefix(false);
  markerLayer = L.layerGroup().addTo(map);
  viewOrigin();
  map.on('dragend', () => { $('map-area').hidden = false; });
  map.on('moveend resize', () => {
    renderMap(visibleStations);
    if (selected) markers.get(selected)?.openPopup();
  });
} else {
  $('map').append(element('p', 'empty', 'Mapu se nepodařilo načíst.'));
}

$('map-area').addEventListener('click', () => {
  const center = map.getCenter();
  changeOrigin([center.lat, center.lng], 'Vybraná oblast', false);
});

function locate() {
  if (!navigator.geolocation) {
    notice('Poloha není dostupná. Okolí můžeš vybrat zadáním města.');
    return;
  }
  const button = $('locate');
  const buttonLabel = button.lastElementChild;
  button.disabled = true;
  buttonLabel.textContent = 'Zjišťuji polohu…';
  navigator.geolocation.getCurrentPosition(({coords}) => {
    gps = [coords.latitude, coords.longitude];
    changeOrigin(gps, 'Moje poloha');
    button.disabled = false;
    buttonLabel.textContent = 'Moje poloha';
  }, () => {
    button.disabled = false;
    buttonLabel.textContent = 'Moje poloha';
    notice('Polohu se nepodařilo získat. Zkus ji povolit v Safari nebo zadej město.');
  }, {timeout:10000, maximumAge:60000});
}
$('locate').addEventListener('click', locate);
navigator.permissions?.query({name:'geolocation'}).then((permission) => {
  if (permission.state === 'granted' && !$('locate').disabled) locate();
}).catch(() => {});

$('radius').addEventListener('change', (event) => {
  radius = Number(event.target.value);
  limit = 15;
  viewOrigin();
  activeArea = true;
  loadLocalPrices();
});
document.querySelectorAll('[data-fuel]').forEach((button) => {
  button.addEventListener('click', () => {
    fuel = button.dataset.fuel;
    document.querySelectorAll('[data-fuel]').forEach((option) => option.setAttribute('aria-pressed', String(option === button)));
    render();
  });
});
$('more').addEventListener('click', () => { limit += 15; render(); });

function closePlaceChoices() {
  $('place-choices').hidden = true;
  $('place-choices').replaceChildren();
}
$('query').addEventListener('input', () => { queryRequest++; closePlaceChoices(); });
$('query').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closePlaceChoices();
});
function showPlaceChoices(places) {
  const choices = $('place-choices');
  choices.append(element('p', '', 'Vyber obec'));
  for (const place of places) {
    const button = element('button', '', place.label);
    button.type = 'button';
    button.addEventListener('click', () => {
      changeOrigin([place.lat, place.lon], place.name);
      $('query').blur();
      $('location').focus({preventScroll:true});
    });
    choices.append(button);
  }
  choices.hidden = false;
  choices.querySelector('button')?.focus();
}

$('search').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = ++queryRequest;
  closePlaceChoices();
  const search = $('query').value.trim();
  const key = normalize(search);
  if (!key) {
    filter = '';
    selected = null;
    notice();
    render();
    return;
  }
  const shortcut = Object.hasOwn(cityShortcuts,key) ? cityShortcuts[key] : null;
  if (shortcut) {
    changeOrigin(shortcut.slice(0,2), shortcut[2]);
    $('query').blur();
    return;
  }
  const terms = key.split(' ');
  if (catalog?.some((station) => matches(station, terms) && distance(origin,[station.lat, station.lon]) <= radius)) {
    filter = search;
    selected = null;
    limit = 15;
    notice();
    if (activeArea) render();
    else { activeArea = true; loadLocalPrices(); }
    $('query').blur();
    return;
  }
  try {
    const response = await fetch('/api/search?q=' + encodeURIComponent(search));
    if (!response.ok) throw new Error('Geocoding unavailable');
    const data = await response.json();
    if (id !== queryRequest) return;
    if (data.places?.length > 1) {
      notice();
      showPlaceChoices(data.places);
      return;
    }
    if (data.place) {
      changeOrigin([data.place.lat, data.place.lon], data.place.name);
      $('query').blur();
      return;
    }
  } catch {
    if (id !== queryRequest) return;
  }
  const nearest = catalog?.filter((station) => matches(station, terms)).sort((a,b) => distance(origin,[a.lat,a.lon]) - distance(origin,[b.lat,b.lon]))[0];
  if (nearest) {
    changeOrigin([nearest.lat,nearest.lon], nearest.name);
    $('query').value = search;
    filter = search;
    render();
    $('query').blur();
    return;
  }
  notice('Město ani pumpu se nepodařilo najít. Zkus upřesnit název.');
});

fetch('/stations.json')
  .then((response) => { if (!response.ok) throw new Error('Catalog not available'); return response.json(); })
  .then((data) => {
    catalog = data.map(([id, name, address, lat, lon, regular, diesel]) => ({
      id, name, address, lat, lon, regular, diesel, search:normalize(name + ' ' + address)
    }));
    render();
  })
  .catch(() => {
    $('count').textContent = 'Stanice se nepodařilo načíst.';
    notice('Obnov stránku a zkus to znovu.');
  });

async function loadPrices() {
  try {
    const response = await fetch('/api/prices');
    if (!response.ok) throw new Error('Price sources unavailable');
    const data = await response.json();
    prices = data.prices;
    priceState = 'ready';
  } catch {
    priceState = 'error';
  }
  render();
}
loadPrices();
setInterval(() => { if (!document.hidden) loadPrices(); }, 10 * 60 * 1000);
