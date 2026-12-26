(() => {
const $ = s => document.querySelector(s), esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const time = t => new Date(t).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replace(/\./g, '');
const hour = t => new Date(t).toLocaleTimeString('en-CA', { hour: 'numeric' }).replace(/\./g, '');
const day = t => { const d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? 'Today' : d.toDateString() === new Date(+n + 864e5).toDateString() ? 'Tomorrow' : d.toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' }); };
const stamp = t => new Date(t).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/\./g, '');
const DIR = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], dir = d => DIR[Math.round(d / 45) % 8];
const SKY = c => c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Cloudy' : c <= 48 ? 'Fog' : c <= 57 ? 'Drizzle' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : c <= 86 ? 'Snow showers' : 'Thunderstorm';
// the arrow points the way the wind is blowing
const arrow = (d, s = 20, col = '#13272d') => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" style="transform:rotate(${d + 180}deg)" aria-hidden="true"><path d="M12 2 19 20l-7-4-7 4z" fill="${col}" stroke="#fff" stroke-width="1.200"/></svg>`;

const HOME = { lat: 49.42, lon: -124.6, src: 'sample' };
const S = { pos: store.get('pos', HOME), zone: null, wx: null, marine: null, tide: null, station: null, stations: [], rules: null, notices: null, insights: null, seg: 0, filter: 'mine', layers: store.get('layers', { zones: true, closures: true, wind: false, tides: false, depth: false }), err: {} };
if (S.pos.src === 'gps') S.pos.src = 'last';

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false, preferCanvas: true, minZoom: 5, maxZoom: 16 }).setView([S.pos.lat, S.pos.lon], 11);
map.attributionControl.setPrefix('');
const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/';
L.tileLayer(esri + 'World_Ocean_Base/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 13, maxZoom: 16, attribution: 'Esri, GEBCO, NOAA | DFO' }).addTo(map);
const names = L.tileLayer(esri + 'World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 13, maxZoom: 16 }).addTo(map);
const G = { zones: L.layerGroup(), closures: L.layerGroup(), wind: L.layerGroup(), tides: L.layerGroup(), depth: L.layerGroup() }, labels = L.layerGroup(), mine = L.layerGroup().addTo(map);
let depthOK = null;
const depth = L.tileLayer.wms('https://nonna-geoserver.data.chs-shc.ca/geoserver/wms', { layers: 'caris:NONNA 10', format: 'image/png', transparent: true, opacity: .8, maxZoom: 16, attribution: 'CHS NONNA, not for navigation' });
depth.on('tileload', () => { depthOK = true; }).on('tileerror', () => { if (!depthOK) { depthOK = false; drawZone(); } });
G.depth.addLayer(depth);
const me = L.marker([S.pos.lat, S.pos.lon], { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [22, 22] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
map.on('click', e => { stopGps(); move({ lat: e.latlng.lat, lon: e.latlng.lng, src: 'picked' }); });
map.on('moveend', () => { drawLabels(); clearTimeout(drawWind.t); drawWind.t = setTimeout(drawWind, 500); drawStations(); });

function buildShapes() {
  L.geoJSON({ type: 'FeatureCollection', features: Geo.zones().map(z => z.f) }, { interactive: false, style: { color: '#a3195b', weight: 1.3, dashArray: '6 4', fill: false } }).addTo(G.zones);
  L.geoJSON({ type: 'FeatureCollection', features: Geo.closures().map(z => z.f) }, { interactive: false, style: { color: '#a92318', weight: 1.5, fillColor: '#d6402f', fillOpacity: .22 } }).addTo(G.closures);
  G.zones.addLayer(labels);
}
function drawLabels() {
  labels.clearLayers(); if (!S.layers.zones || map.getZoom() < 9) return;
  const b = map.getBounds();
  for (const z of Geo.zones()) { z.c ??= Geo.centre(z) || 0; if (z.c && b.contains(z.c)) L.marker(z.c, { interactive: false, icon: L.divIcon({ className: '', html: `<div class="zlabel">${esc(z.p.LABEL)}</div>`, iconSize: [0, 0] }) }).addTo(labels); }
}
function drawStations() {
  G.tides.clearLayers(); if (!S.layers.tides || map.getZoom() < 8) return;
  const b = map.getBounds();
  for (const s of S.stations) if (b.contains([s[2], s[3]])) L.marker([s[2], s[3]], { icon: L.divIcon({ className: '', html: '<div class="tstn"></div>', iconSize: [16, 16] }), title: s[1] }).addTo(G.tides).on('click', async e => {
    const p = L.popup().setLatLng(e.latlng).setContent(`<b>${esc(s[1])}</b><br>Loading tides`).openOn(map);
    try { const t = await Feeds.tide(s[0]), n = t.hilo.filter(x => x.t > Date.now()).slice(0, 3); p.setContent(`<b>${esc(s[1])}</b><br>` + n.map(x => `${x.high ? 'High' : 'Low'} ${x.v.toFixed(1)} m, ${time(x.t)}`).join('<br>')); }
    catch { p.setContent(`<b>${esc(s[1])}</b><br>Tides could not be loaded.`); }
  });
}
let grid = null;
async function drawWind() {
  if (!S.layers.wind) return;
  const b = map.getBounds(), pts = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) { const la = b.getSouth() + (b.getNorth() - b.getSouth()) * (i + .5) / 6, lo = b.getWest() + (b.getEast() - b.getWest()) * (j + .5) / 4; if (Geo.inWater(la, lo)) pts.push([la, lo]); }
  if (!pts.length) { grid = null; return paintWind(); }
  try { const r = await Feeds.windGrid(pts); grid = { pts, d: Array.isArray(r.data) ? r.data : [r.data] }; paintWind(); } catch { grid = null; $('#t-label').textContent = 'Wind forecast could not be loaded'; }
}
function paintWind() {
  G.wind.clearLayers(); if (!grid) return;
  const h = +$('#t-hour').value; $('#t-label').textContent = 'Wind forecast: ' + (h ? day(grid.d[0].hourly.time[h] * 1000) + ' ' + hour(grid.d[0].hourly.time[h] * 1000) : 'now');
  grid.pts.forEach((p, i) => { const w = grid.d[i]?.hourly; if (!w) return; const s = Math.round(w.wind_speed_10m[h]); L.marker(p, { interactive: false, icon: L.divIcon({ className: '', iconSize: [40, 44], html: `<div class="arrow">${arrow(w.wind_direction_10m[h], 27, s >= 20 ? '#a92318' : s >= 12 ? '#c77700' : '#1d6f8f')}${s}</div>` }) }).addTo(G.wind); });
}
$('#t-hour').oninput = paintWind;
function applyLayers() {
  for (const k in G) S.layers[k] ? map.addLayer(G[k]) : map.removeLayer(G[k]);
  $('#timebar').hidden = !S.layers.wind; $('.phone').classList.toggle('windon', S.layers.wind); store.set('layers', S.layers);
  drawLabels(); drawStations(); drawWind(); names.bringToFront();
}

/* ---------- position ---------- */
let watch = null, last = null;
function stopGps() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; store.set('gps', false); $('#b-locate').classList.remove('live'); }
function startGps() {
  if (!navigator.geolocation) return tell('Location is not available', 'This browser cannot share a position. Tap the map to choose a spot instead.');
  if (watch !== null) { map.setView([S.pos.lat, S.pos.lon], Math.max(map.getZoom(), 12)); return; }
  let first = true;
  watch = navigator.geolocation.watchPosition(p => {
    S.err.gps = null; store.set('gps', true); $('#b-locate').classList.add('live');
    move({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, src: 'gps' }, first); first = false;
  }, e => { if (e.code === 1) { stopGps(); tell('Location is turned off', 'Allow location for this page in your browser or iPhone settings, or tap the map to choose a spot.'); } else { S.err.gps = 'GPS signal lost. Showing your last position.'; drawZone(); } }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}
function move(p, centre) {
  S.pos = p; store.set('pos', p); me.setLatLng([p.lat, p.lon]); me.getElement()?.firstChild?.classList.toggle('live', p.src === 'gps');
  if (centre) map.setView([p.lat, p.lon], 12);
  const was = S.zone?.label; S.zone = Geo.find(p.lat, p.lon);
  if (was !== S.zone.label) { mine.clearLayers(); if (S.zone.shape) L.geoJSON(S.zone.shape.f, { interactive: false, style: { color: '#a3195b', weight: 2.500, fillColor: '#a3195b', fillOpacity: .07 } }).addTo(mine); drawRules(); drawUpdates(); }
  drawZone();
  if (!last || Geo.km(last.lat, last.lon, p.lat, p.lon) > 2 || Date.now() - last.t > 6e5) { last = { ...p, t: Date.now() }; load(); }
}
let run = 0;
async function load() {
  const { lat, lon } = S.pos, id = ++run, ok = f => (...a) => { if (id === run) f(...a); };
  const near = S.stations.map(s => [...s, Geo.km(lat, lon, s[2], s[3])]).sort((a, b) => a[4] - b[4]).slice(0, 6);
  S.near = near; S.station = near[0]; S.wx = S.marine = S.tide = null; S.err.wx = S.err.marine = S.err.tide = null; drawWeather(); drawTides(); drawGlance();
  Feeds.weather(lat, lon).then(ok(r => { S.wx = r; })).catch(ok(() => { S.err.wx = 1; })).finally(ok(() => { drawWeather(); drawGlance(); }));
  Feeds.marine(lat, lon).then(ok(r => { S.marine = r || { none: true }; })).catch(ok(() => { S.err.marine = 1; })).finally(ok(() => { drawWeather(); drawZone(); }));
  loadTide(ok);
}
function loadTide(ok = f => f) { if (!S.station) return; const st = S.station; return Feeds.tide(st[0]).then(ok(r => { if (S.station === st) { S.tide = r; S.err.tide = null; } })).catch(ok(() => { S.err.tide = 1; })).finally(ok(() => { drawTides(); drawGlance(); })); }

/* ---------- screens ---------- */
const place = () => { const z = S.zone; return !z?.label ? 'Outside BC tidal fishing areas' : (z.off ? 'Nearest water: ' : '') + 'Subarea ' + z.label; };
const areaName = () => { const p = S.rules && S.zone?.area && S.rules.areas[Rules.page(S.zone.area)]; return p ? (p.title.split(/\d(?= ?-| [A-Z])/).pop() || '').replace(/^ ?-? ?/, '').replace(/:? Recreational.*/, '') : ''; };
const RCA = c => /Rockfish/.test(c.TypeEN);
function drawZone() {
  const z = S.zone; if (!z) return;
  const src = { gps: ['Live GPS', 1], picked: ['Chosen spot'], sample: ['Use my GPS'], last: ['Last position'] }[S.pos.src] || ['Use my GPS'];
  const n = [];
  for (const w of S.marine?.warns || []) n.push(['bad', `${w.name} in effect`, 'weather']);
  for (const c of z.shut) n.push(['bad', `You are inside a closure: ${c.NameEN.trim()} (${c.TypeEN})`, 'rules']);
  if (z.shutNear.length) n.push(['', `Within 500 m of a closure: ${z.shutNear.map(c => c.NameEN.trim()).join(', ')}`, 'rules']);
  if (z.near.length) n.push(['', `Close to the boundary with ${z.near.join(', ')}`, 'rules']);
  if (S.layers.depth && depthOK === false) n.push(['', 'The detailed depth server is not answering. Showing the basic depth map.', '']);
  if (S.err.gps) n.push(['', S.err.gps, '']);
  if (S.pos.acc > 200) n.push(['', `GPS is only accurate to ${Math.round(S.pos.acc)} m right now`, '']);
  $('#zonecard').innerHTML = `<div class="row"><div><h1>${z.label ? 'Subarea ' + esc(z.label) : 'Outside BC waters'}</h1><p>${z.off ? `On shore, ${z.off < 950 ? Math.round(z.off / 50) * 50 + ' m' : (z.off / 1000).toFixed(1) + ' km'} from this water` : esc(areaName())}</p></div><button class="src ${src[1] ? 'live' : ''}" id="b-src">${src[0]}</button></div>` + n.slice(0, 3).map(x => `<button class="note ${x[0]}" data-go="${x[2]}">${esc(x[1])}</button>`).join('');
  $('#b-src').onclick = startGps;
}
function tideNow() { const c = S.tide?.curve; if (!c?.length) return null; const n = Date.now(); let i = c.findIndex(p => p.t > n); if (i < 1) return null; const a = c[i - 1], b = c[i], v = a.v + (b.v - a.v) * (n - a.t) / (b.t - a.t); return { v, up: b.v > a.v, next: S.tide.hilo.find(p => p.t > n) }; }
function drawGlance() {
  const c = S.wx?.data.current, t = tideNow(), dash = e => e ? 'No data' : 'Loading';
  $('#glance').innerHTML = `<button data-go="weather"><small>Wind</small><b>${c ? `${Math.round(c.wind_speed_10m)} <i>kn ${dir(c.wind_direction_10m)}</i>` : '–'}</b><small>${c ? 'Gusts ' + Math.round(c.wind_gusts_10m) : dash(S.err.wx)}</small></button>
  <button data-go="tides"><small>Tide</small><b>${t ? `${t.v.toFixed(1)} <i>m ${t.up ? 'rising' : 'falling'}</i>` : '–'}</b><small>${t?.next ? `${t.next.high ? 'High' : 'Low'} ${time(t.next.t)}` : dash(S.err.tide)}</small></button>
  <button data-go="weather"><small>Weather</small><b>${c ? Math.round(c.temperature_2m) + '°' : '–'}</b><small>${c ? SKY(c.weather_code) : dash(S.err.wx)}</small></button>`;
}
const head = (t, extra = '') => `<h1>${t}</h1><p class="where">${esc(place())}${extra}</p>`;
function official() {
  const m = S.marine; let h = '<h2>Official marine forecast</h2>';
  if (m?.locs?.length) { h += m.locs.map(l => `<div class="card"><p><b>${esc(l.name)}</b></p><p>${esc(l.wind)}</p><p>${esc(l.sky)}</p></div>`).join(''); if (m.waves.length) h += `<div class="card"><p><b>Waves</b></p>${m.waves.map(x => `<p>${esc(x)}</p>`).join('')}</div>`; const later = m.later.filter(x => x.text); if (later.length) h += `<div class="list">${later.map(x => `<div class="li"><span><b>${esc(x.day)}</b><small>${esc(x.text)}</small></span></div>`).join('')}</div>`; h += `<p class="muted">Environment Canada, ${stamp(m.issued)}${m.stale ? '. No connection, so this is the last saved copy' : ''}</p>`; }
  else h += `<div class="card muted">${S.err.marine ? 'The marine forecast could not be loaded.' : m ? 'No marine forecast area covers this exact spot. Pick a point on the water.' : 'Loading the marine forecast'}</div>`;
  return h;
}
function drawWeather() {
  const m = S.marine, w = S.wx?.data; let h = head('Weather');
  for (const x of m?.warns || []) h += `<div class="alert"><b>${esc(x.name)} in effect</b>${esc(x.where)}. Issued by Environment Canada.</div>`;
  if (w) {
    const c = w.current, H = w.hourly, i0 = Math.max(0, H.time.findIndex(t => t * 1000 > Date.now()) - 1), top = Math.max(25, ...H.wind_gusts_10m.slice(i0, i0 + 36));
    h += `<div class="hero"><div class="split"><div class="big">${Math.round(c.wind_speed_10m)}<i>knots</i></div>${arrow(c.wind_direction_10m, 66, '#1d6f8f')}</div><p><b>From the ${dir(c.wind_direction_10m)}, gusting ${Math.round(c.wind_gusts_10m)}</b></p><p>${SKY(c.weather_code)}, ${Math.round(c.temperature_2m)}°. Pressure ${Math.round(c.pressure_msl)} hPa. Sunset ${time(w.daily.sunset[0] * 1000)}.</p></div>`;
    if (m?.warns?.length) h += '<div class="alert soft"><b>Go by the official forecast</b>This wind is a computer estimate for your exact spot. Open water nearby may be much windier.</div>';
    h += official();
    h += `<h2>Wind by the hour</h2><div class="card" style="padding-inline:0"><div class="hs" style="margin:0">` + H.time.slice(i0, i0 + 36).map((t, k) => { const i = i0 + k, s = H.wind_speed_10m[i], g = H.wind_gusts_10m[i]; return `<div class="hr"><b>${Math.round(s)}</b>gust ${Math.round(g)}<div class="col"><div class="bar ${s >= 20 ? 'strong' : ''}" style="height:${g / top * 100}%"><i style="height:${s / g * 100}%"></i></div></div>${arrow(H.wind_direction_10m[i], 18)}<br>${hour(t * 1000)}</div>`; }).join('') + `</div></div><p class="muted">Dark bars are steady wind and light bars are gusts, in knots. Red means 20 knots or more.</p>`;
  } else h += `<div class="card muted">${S.err.wx ? 'The wind forecast could not be loaded. Check your signal.' : 'Loading the wind forecast'}</div>`;
  if (!w) h += official();
  if (w) { const D = w.daily; h += '<h2>Next days</h2><div class="list">' + D.time.map((t, i) => D.wind_speed_10m_max[i] == null ? '' : `<div class="li"><span><b>${day(t * 1000 + 432e5)}</b><small>${SKY(D.weather_code[i])}${D.precipitation_sum[i] >= 1 ? `, ${Math.round(D.precipitation_sum[i])} mm` : ''}</small></span><span class="r"><b>${Math.round(D.wind_speed_10m_max[i])} kn</b><small>${Math.round(D.temperature_2m_min[i])}° to ${Math.round(D.temperature_2m_max[i])}°</small></span></div>`).join('') + `</div><p class="muted">Highest steady wind each day. Canadian weather model from Open-Meteo, ${S.wx.stale ? 'last saved ' : 'updated '}${stamp(S.wx.at)}.</p>`; }
  $('#s-weather').innerHTML = h;
}
function drawTides() {
  const t = tideNow(), st = S.station; let h = head('Tides');
  if (S.tide && t) {
    const c = S.tide.curve.filter(p => p.t < +new Date().setHours(24, 0, 0, 0) + 1), W = 361, H = 190, a = c[0].t, b = c[c.length - 1].t, hi = Math.max(...c.map(p => p.v)) + .5, lo = Math.min(0, ...c.map(p => p.v)) - 1;
    const x = q => (q - a) / (b - a) * W, y = v => 26 + (H - 50) * (1 - (v - lo) / (hi - lo)), line = c.map(p => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' '), nx = x(Date.now());
    h += `<div class="hero"><div class="big">${t.v.toFixed(1)}<i>m and ${t.up ? 'rising' : 'falling'}</i></div><p><b>${t.next ? `${t.next.high ? 'High' : 'Low'} of ${t.next.v.toFixed(1)} m at ${time(t.next.t)}` : ''}</b></p></div>
    <div class="card" style="padding:4px 0 6px;overflow:hidden"><svg class="tide" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tide height today"><polygon points="0,${H - 20} ${line} ${W},${H - 20}" fill="#cfe6ef"/><polyline points="${line}" fill="none" stroke="#1d6f8f" stroke-width="3"/>
    ${S.tide.hilo.filter(p => p.t >= a && p.t <= b).map(p => { const X = Math.max(32, Math.min(W - 32, x(p.t))); return `<circle cx="${x(p.t)}" cy="${y(p.v)}" r="4" fill="#1d6f8f"/><text x="${X}" y="${p.high ? y(p.v) - 10 : y(p.v) + 19}" text-anchor="middle" font-size="13" font-weight="600" fill="#13272d">${p.v.toFixed(1)} m</text>`; }).join('')}
    <line x1="${nx}" x2="${nx}" y1="8" y2="${H - 20}" stroke="#a3195b" stroke-width="2"/><circle cx="${nx}" cy="${y(t.v)}" r="6" fill="#a3195b" stroke="#fff" stroke-width="2"/>
    ${[6, 12, 18].map(k => `<text x="${x(+new Date().setHours(k, 0, 0, 0))}" y="${H - 4}" text-anchor="middle" font-size="13" fill="#566a70">${k === 12 ? 'Noon' : k === 6 ? '6 am' : '6 pm'}</text>`).join('')}</svg></div>`;
    const by = {}; for (const p of S.tide.hilo.filter(p => p.t > Date.now() - 36e5)) (by[new Date(p.t).toDateString()] ??= []).push(p);
    h += Object.values(by).slice(0, 5).map(d => `<h2>${day(d[0].t)}</h2><div class="list">${d.map(p => `<div class="li"><span><b>${p.high ? 'High' : 'Low'}</b></span><span class="r">${time(p.t)} &nbsp; <b>${p.v.toFixed(1)} m</b></span></div>`).join('')}</div>`).join('');
  } else h += `<div class="card muted">${S.err.tide ? 'Tides for this station could not be loaded. Try another station below.' : 'Loading tides'}</div>`;
  if (st) h += `<h2>Tide station</h2><div class="list"><button class="li" id="b-stn"><span><b>${esc(st[1])}</b><small>${st[4].toFixed(0)} km from your spot</small></span><span class="pill">Change</span></button></div><p class="muted">Predictions from the Canadian Hydrographic Service. Wind and pressure can move the real level.</p><p class="muted">This product is not to be used for navigation. It was made by or for the BC Fishing app and contains intellectual property (Data) of the Canadian Hydrographic Service of the Department of Fisheries and Oceans. The copyrights in the Data are and remain the property of His Majesty the King in Right of Canada and shall not be sold, licensed, leased, assigned or given to a third party. The incorporation of the Data in this product does not constitute an endorsement or an approval of this product by the Canadian Hydrographic Service, the Department of Fisheries and Oceans or His Majesty the King in Right of Canada.</p>`;
  $('#s-tides').innerHTML = h;
  if (st) $('#b-stn').onclick = () => sheet('<h2>Choose a tide station</h2><div class="list">' + S.near.map((s, i) => `<button class="li" data-stn="${i}"><span><b>${esc(s[1])}</b><small>${s[4].toFixed(0)} km away</small></span>${s[0] === st[0] ? '<span class="pill open">Showing</span>' : ''}</button>`).join('') + '</div>', b => b.querySelectorAll('[data-stn]').forEach(e => e.onclick = () => { S.station = S.near[+e.dataset.stn]; S.tide = null; S.err.tide = null; closeSheet(); drawTides(); loadTide(); }));
}
const pill = r => !r.status ? '<span class="pill chk">Check first</span>' : /^open/i.test(r.status) ? '<span class="pill open">Open</span>' : /^clos/i.test(r.status) ? '<span class="pill shut">Closed</span>' : /non/i.test(r.status) ? '<span class="pill shut">Release</span>' : `<span class="pill chk">${esc(r.status)}</span>`;
const lim = r => { const l = (r.limit || '').split('\n')[0].replace(/ ?Combined Total/i, ''); const wild = (r.limit || '').match(/(\d+) - Wild/); return /^0(kg)?$/.test(l) ? 'Keep none' : l ? `Keep ${esc(l)}` + (wild ? (+wild[1] ? `, only ${wild[1]} wild` : ', hatchery fish only') : '') : ''; };
const kind = t => t.replace(/ Pieces/, '').replace(/(?!^)\b[A-Z](?=[a-z])/g, m => m.toLowerCase());
const old = () => S.rules && Date.now() - new Date(S.rules.checked) > 2 * 864e5;
function drawRules() {
  if (!S.rules || !S.zone) return;
  const z = S.zone, R = z.label && Rules.forZone(S.rules, z.label, z.area); let h = head('Rules', areaName() ? ', ' + esc(areaName()) : '');
  if (!R) { $('#s-rules').innerHTML = h + '<div class="card">No DFO rules page matches this spot. Move the pin onto BC tidal water.</div>'; return; }
  if (old()) h += `<div class="alert soft"><b>These rules may be out of date</b>Last checked ${stamp(S.rules.checked)}. Check DFO's page before you fish.</div>`;
  for (const c of z.shut) h += `<div class="alert"><b>Inside ${esc(c.NameEN.trim())}</b>${esc(c.TypeEN)}. ${RCA(c) ? 'DFO closes these areas to all fin fishing, so the limits below do not apply here.' : 'Fishing may be closed or restricted here.'} <a href="${esc((c.UrlEN || '').trim())}" target="_blank" rel="noopener">DFO details</a></div>`;
  if (z.near.length) h += `<div class="alert soft"><b>Near ${esc(z.near.join(', '))}</b>You are within 500 m of the boundary. Check the rules on both sides.</div>`;
  const secs = R.sections.filter(s => s.limits.length); S.seg = Math.min(S.seg, secs.length); const nm = { Salmon: 'Salmon', Finfish: 'Other fish', Bivalve: 'Shellfish', Crab: 'Crab', Other: 'Prawns and more' };
  h += `<div class="seg">${secs.map((s, i) => `<button data-seg="${i}" class="${i === S.seg ? 'on' : ''}">${nm[s.name.split(' ')[0]] || esc(s.name)}</button>`).join('')}<button data-seg="${secs.length}" class="${S.seg === secs.length ? 'on' : ''}">Closed places</button></div>`;
  if (S.seg === secs.length) {
    const p = R.sections.find(s => /^Protected/.test(s.name))?.places || [];
    h += p.length ? `<div class="list">${p.map((x, i) => `<button class="li" data-x="p${i}"><span><b>${esc(x.name)}</b></span><span class="pill chk">Part of ${esc(z.label)}</span></button><div class="more" id="p${i}" hidden>${esc(x.d)}</div>`).join('')}</div>` : `<div class="card">DFO lists no protected areas that name Subarea ${esc(z.label)}. Red areas on the map are also closures.</div>`;
  } else {
    const s = secs[S.seg], shell = /^Bivalve/.test(s.name), gen = s.extra.filter(e => e.fit === 'yes' && !s.limits.some(r => r.species === e.species)), part = s.extra.filter(e => e.fit === 'part');
    if (shell) { const b = Rules.biotoxin(S.notices.notices, z.label, z.area); h += `<div class="alert"><b>Check before you dig</b>${b?.text ? `Latest toxin notice (${esc(b.n.no)}): “${esc(b.text)}”.` : 'I could not match the latest toxin notice to this subarea.'} Sewage closures are separate and can change daily. The limits below apply only where harvesting is open.<br><a href="https://www.dfo-mpo.gc.ca/shellfish-mollusques/cssp-map-eng.htm" target="_blank" rel="noopener">Open DFO's shellfish map</a></div>`; }
    h += '<div class="list">' + s.limits.map((r, i) => { const ex = s.extra.filter(e => e.species === r.species && e.fit === 'yes'); return `<button class="li" data-x="r${i}"><span><b>${esc(r.species.replace(/ \(hatchery and wild combined\)/, ''))}</b><small>${[lim(r), r.size && /[1-9]/.test(r.limit) ? 'min ' + esc(r.size.replace(/(\d)(cm|mm)/, '$1 $2')) : '', r.fit === 'part' ? 'part of this subarea' : ''].filter(Boolean).join(', ')}</small></span>${pill(r)}</button><div class="more" id="r${i}" hidden><dl>${r.limit ? `<dt>Daily limit</dt><dd>${esc(r.limit)}</dd>` : ''}${r.size ? `<dt>Min size</dt><dd>${esc(r.size)}</dd>` : ''}${r.gear ? `<dt>Gear</dt><dd>${esc(r.gear)}</dd>` : ''}<dt>Applies to</dt><dd>${esc(r.where)}</dd></dl>${ex.map(e => `<p style="margin:8px 0 0"><b>${esc(kind(e.type))}:</b> ${esc(e.text)}</p>`).join('')}</div>`; }).join('') + '</div>';
    if (gen.length) h += `<h2>Applies to all of these</h2><div class="list">${gen.map(e => `<div class="li"><span><b>${esc(kind(e.type))}</b> (${esc(e.species)})<small style="white-space:pre-line">${esc(e.text)}</small></span></div>`).join('')}</div>`;
    if (part.length) h += `<h2>Only in part of this subarea</h2><div class="list">${part.map((e, i) => `<button class="li" data-x="q${i}"><span><b>${esc(e.where)}</b><small>${esc(e.species)}: ${esc(e.type)}. ${esc(e.text)}</small></span></button><div class="more" id="q${i}" hidden>${esc(e.desc || 'DFO gives no further description.')}</div>`).join('')}</div>`;
    if (s.updated) h += `<p class="muted">DFO last changed this section ${esc(s.updated)}.</p>`;
  }
  h += `<a class="btn alt" href="${esc(R.url)}" target="_blank" rel="noopener">See DFO's page for this area</a><p class="muted" style="margin-top:12px">Copied from DFO ${stamp(S.rules.checked)}. DFO's own page and notices are the official rules.</p>`;
  $('#s-rules').innerHTML = h;
}
const N = no => S.notices.notices.find(n => n.no === no);
function drawUpdates() {
  if (!S.notices || !S.zone) return;
  const a = S.zone.area, all = S.notices.notices.map(n => ({ n, fit: Rules.noticeFit(n, a) })), seen = store.get('seen', firstSeen());
  const mineL = all.filter(x => x.fit === 'here' || x.fit === 'wide'), cur = mineL.filter(x => !x.n.replacedBy && !x.n.ended), oldL = mineL.filter(x => x.n.replacedBy || x.n.ended), un = all.filter(x => x.fit === 'unsure' && !x.n.ended && !x.n.replacedBy);
  const fresh = cur.filter(x => x.n.id > seen).length; $('#badge').hidden = !fresh; $('#badge').textContent = fresh;
  const item = ({ n }) => `<button class="li" data-n="${esc(n.no)}"><span><b>${esc(tidy(n.subject))}</b><small>${esc(n.no)}, ${esc(n.issued)}</small></span>${n.replacedBy ? `<span class="pill">Replaced</span>` : n.ended ? '<span class="pill">May have ended</span>' : n.id > seen ? '<span class="pill chk">New</span>' : ''}</button>`;
  const list = l => l.length ? `<div class="list">${l.map(item).join('')}</div>` : '<div class="card muted">Nothing here right now.</div>';
  const today = new Date(), ins = S.insights.items.filter(i => (i.areas === 'all' || i.areas.includes(a)) && new Date(i.until + 'T23:59') > today);
  let h = head('Updates') + (Date.now() - new Date(S.notices.checked) > 2 * 864e5 ? `<div class="alert soft"><b>Notices may be out of date</b>Last checked ${stamp(S.notices.checked)}.</div>` : '');
  h += `<div class="seg"><button data-f="mine" class="${S.filter === 'mine' ? 'on' : ''}">${a ? 'Area ' + a : 'My area'}</button><button data-f="all" class="${S.filter === 'all' ? 'on' : ''}">All of BC</button></div>`;
  if (S.filter === 'mine') {
    h += '<h2 style="margin-top:0">What the notices add up to</h2>' + ins.map(i => `<div class="card fit"><h3>${esc(i.topic)}</h3><p><b>${esc(i.now)}</b></p><p>${esc(i.detail)}</p><ol class="chain">${i.chain.map(c => `<li class="${c[2]}"><button data-n="${c[0]}">${c[0]}</button> ${esc(c[1])}</li>`).join('')}</ol></div>`).join('');
    h += `<p class="muted">Written by Claude on ${esc(S.insights.written)} from the notices listed. It can be wrong, so open the originals before relying on it.</p><button class="btn" id="b-ask">Ask Claude about the rules here</button>`;
    h += `<h2>Current notices</h2>${list(cur)}`; if (un.length) h += `<h2>Might affect you</h2><p class="muted">DFO's wording doesn't name an area.</p>${list(un)}`; if (oldL.length) h += `<h2>Replaced or ended</h2>${list(oldL.slice(0, 12))}`;
  } else h += list(all);
  h += `<p class="muted">Showing ${S.notices.notices.length} recent recreational notices for ${S.notices.year}. Checked ${stamp(S.notices.checked)}. <a href="https://notices.dfo-mpo.gc.ca/fns-sap/index-eng.cfm?pg=fishery_search" target="_blank" rel="noopener">Search all DFO notices</a></p>`;
  $('#s-updates').innerHTML = h; const b = $('#b-ask'); if (b) b.onclick = () => ask(cur.map(x => x.n));
}
// on first use, only notices from the last three days count as new
const firstSeen = () => Math.max(0, ...S.notices.notices.filter(n => Date.now() - new Date(n.issued) > 3 * 864e5).map(n => n.id));
const tidy = s => { s = s.replace(/^(recreational|sanitary)( fisheries)?\s*[-:]?\s*/i, '').replace(/\.$/, ''); return s === s.toUpperCase() ? s[0] + s.slice(1).toLowerCase() : s; };
function notice(no) {
  const n = N(no); if (!n) return tell(no, 'This notice is not in the saved list.');
  sheet(`<h2>${esc(tidy(n.subject))}</h2><p class="muted">${esc(n.no)}, sent ${esc(n.issued)}</p>${n.replacedBy ? `<div class="alert soft"><b>Replaced by ${esc(n.replacedBy)}</b></div>` : n.ended ? '<div class="alert soft"><b>May have ended</b>The last date in this notice has passed.</div>' : ''}<a class="btn" href="${esc(n.url)}" target="_blank" rel="noopener">Open the original at DFO</a><button class="btn alt" id="b-n">Ask Claude about this notice</button><div class="card text" style="margin-top:14px">${esc(n.text.split('\nReturn to Main Menu')[0].replace(/([a-z)]\.) (?=[A-Z][a-z]+ ?[a-z]*:|Effective|Area \d)/g, '$1\n\n'))}</div>`, () => { $('#b-n').onclick = () => ask([n]); });
}
function ask(ns) {
  const z = S.zone; sheet(`<h2>Ask Claude</h2><textarea id="q" aria-label="Your question">Can I keep a wild coho in Subarea ${esc(z.label || '')} this weekend?</textarea><p class="muted">This opens Claude with your subarea, today's date and links to ${ns.length === 1 ? 'this notice' : ns.length + ' current notices'}. The full rules and notice text are copied too, so you can paste them in.</p><button class="btn" id="b-go">Open Claude</button><p class="muted" id="askmsg" style="margin-top:10px" role="status"></p>`, () => {
    $('#b-go').onclick = async () => {
      const R = z.label && Rules.forZone(S.rules, z.label, z.area), q = $('#q').value.trim(), intro = `${q}\n\nI'm recreational fishing in DFO Subarea ${z.label}, BC. Today is ${new Date().toDateString()}. Say which notice replaces or changes which, quote notice numbers, and tell me if anything is unclear or conflicts.`;
      const links = `\n\nDFO rules page: ${R?.url || ''}\nNotices:\n` + ns.slice(0, 25).map(n => `${n.no} ${n.subject.slice(0, 90)} ${n.url}`).join('\n');
      const full = intro + links + '\n\nRULES FOR THIS SUBAREA\n' + (R ? R.sections.map(s => `## ${s.name}\n` + s.limits.map(r => [r.species, r.where, r.size, r.gear, r.limit, r.status].join(' | ')).join('\n') + '\n' + s.extra.map(e => [e.species, e.where, e.type, e.text].join(' | ')).join('\n')).join('\n') : '') + '\n\nNOTICE TEXT\n' + ns.map(n => `### ${n.no} ${n.subject}\n${n.text.slice(0, 2500)}`).join('\n\n');
      const copied = navigator.clipboard ? navigator.clipboard.writeText(full) : Promise.reject(); copied.catch(() => {}); // start copying before the new tab takes focus
      window.open('https://claude.ai/new?q=' + encodeURIComponent(intro + links), '_blank', 'noopener');
      try { await copied; $('#askmsg').textContent = 'Copied. Paste into Claude for the full text.'; } catch { $('#askmsg').textContent = 'The full text could not be copied, but the links are in your question.'; }
    };
  });
}

/* ---------- sheets, tabs, taps ---------- */
function sheet(html, after) { $('#sheetbody').innerHTML = html; $('#sheet').hidden = false; $('.sheet').scrollTop = 0; after?.($('#sheetbody')); }
function closeSheet() { $('#sheet').hidden = true; }
const tell = (t, m) => sheet(`<h2>${esc(t)}</h2><p>${esc(m)}</p><button class="btn" data-close>OK</button>`);
$('.shade').onclick = $('.grab').onclick = closeSheet; addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
function go(t) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === 's-' + t)); document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  if (go.at === 'updates' && t !== 'updates' && S.notices) { store.set('seen', Math.max(...S.notices.notices.map(n => n.id))); drawUpdates(); }
  go.at = t; if (t === 'map') map.invalidateSize();
}
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.t) go(d.t); else if (d.go) go(d.go); else if ('close' in d) closeSheet(); else if (d.n) notice(d.n);
  else if (d.seg) { S.seg = +d.seg; drawRules(); $('#s-rules').scrollTop = 0; } else if (d.f) { S.filter = d.f; drawUpdates(); }
  else if (d.x) { const m = document.getElementById(d.x); m.hidden = !m.hidden; b.setAttribute('aria-expanded', !m.hidden); }
});
$('#b-locate').onclick = startGps;
$('#b-layers').onclick = () => sheet('<h2>Show on the map</h2><div class="list">' + [['zones', 'Fishing subareas', 'DFO boundaries and numbers'], ['closures', 'Closures', 'Rockfish conservation and protected areas'], ['wind', 'Wind forecast', 'Arrows for the next 48 hours'], ['tides', 'Tide stations', 'Tap one for its next tides'], ['depth', 'Detailed depths', 'Canadian Hydrographic Service survey']].map(l => `<button class="li" role="switch" aria-checked="${!!S.layers[l[0]]}" data-layer="${l[0]}"><span><b>${l[1]}</b><small>${l[2]}</small></span><span class="sw"></span></button>`).join('') + '</div><p class="muted">Boundaries and depths are for information, not navigation.</p>', b => b.querySelectorAll('[data-layer]').forEach(e => e.onclick = () => { const k = e.dataset.layer; S.layers[k] = !S.layers[k]; e.setAttribute('aria-checked', S.layers[k]); if (k === 'depth') depthOK = null; applyLayers(); drawZone(); }));

/* ---------- start ---------- */
const fit = () => { document.documentElement.style.setProperty('--fit', (innerHeight - 40) / 878); }; fit(); addEventListener('resize', fit);
const tick = () => { $('#clock').textContent = new Date().toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replace(/ ?[ap]\.?m\.?/i, ''); drawGlance(); }; setInterval(tick, 30000);
(async () => {
  try {
    const [z, c, s, r, n, i] = await Promise.all(['zones', 'closures', 'stations', 'rules', 'notices', 'insights'].map(f => fetch(`data/${f}.json`).then(x => { if (!x.ok) throw new Error(f); return x.json(); })));
    Geo.load(z, c); Object.assign(S, { stations: s, rules: r, notices: n, insights: i }); Rules.linkSeries(n.notices);
  } catch (e) { $('#zonecard').innerHTML = `<h1>Could not start</h1><p>The saved fishing data did not load (${esc(e.message)}). Reload to try again.</p>`; return; }
  buildShapes(); move(S.pos); applyLayers(); tick(); if (store.get('gps', false)) startGps();
  window.__app = { S, Geo, Rules, map, move, go };
})();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
})();
