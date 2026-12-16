/* Verificador de Direcciones — Montgomery County MD y vecinos.
   Todo corre en el navegador contra fuentes públicas; no hay servidor propio. */
'use strict';

// ---------- Utilidades ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const titleCase = s => String(s || '').toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()).replace(/\bC\/o\b/i, 'c/o').replace(/\b(Md|Dc|Va|Nw|Ne|Sw|Se|Llc|Lp|Ii|Iii)\b/g, m => m.toUpperCase());

async function fetchJSON(url, opts = {}, timeout = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function retry(fn, tries = 3, wait = 700) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; await sleep(wait * (i + 1)); }
  }
  throw last;
}

let jsonpN = 0;
function jsonp(url, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const cb = '__jp' + (++jsonpN) + '_' + Date.now();
    const s = document.createElement('script');
    const done = () => { delete window[cb]; s.remove(); clearTimeout(t); };
    const t = setTimeout(() => { done(); reject(new Error('timeout')); }, timeout);
    window[cb] = d => { done(); resolve(d); };
    s.onerror = () => { done(); reject(new Error('jsonp error')); };
    s.src = url + (url.includes('?') ? '&' : '?') + 'format=jsonp&callback=' + cb;
    document.head.appendChild(s);
  });
}

const qs = o => Object.entries(o).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
const sqlStr = s => "'" + String(s).replace(/'/g, "''") + "'";

function distM(a, b) { // metros entre {lat,lon}
  const R = 6371000, toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLon = toR(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- Análisis de la dirección escrita ----------
const SUFIJOS = new Set('ST STREET RD ROAD AVE AV AVENUE BLVD BOULEVARD DR DRIVE LN LANE CT COURT PL PLACE TER TERRACE WAY CIR CIRCLE PKWY PARKWAY HWY HIGHWAY PIKE SQ SQUARE TRL TRAIL LOOP RUN XING ALY ROW GRN WALK PATH'.split(' '));
const DIRS = new Set('N S E W NE NW SE SW'.split(' '));

function parseInput(raw) {
  let s = raw.trim().replace(/\s+/g, ' ');
  let unit = null;
  const um = s.match(/(?:,\s*|\s+)(?:(?:apt|apartment|apto|apartamento|depto|unit|ste|suite)(?=[\s.#\d-]|$)\.?|#)\s*#?\s*(?:(?:unit|apt|no)\.?\s+)?([a-z0-9][a-z0-9-]*)/i);
  if (um) { unit = um[1].toUpperCase(); s = (s.slice(0, um.index) + s.slice(um.index + um[0].length)).replace(/\s+,/g, ',').trim(); }
  let first = s.split(',')[0].trim();
  // Unidad sin palabra clave al final de la calle: "7165 Cross St T4", "100 Main St 2B"
  if (!unit) {
    const w = first.split(' ');
    if (w.length >= 4 && SUFIJOS.has(w[w.length - 2].toUpperCase().replace('.', '')) && /^[A-Z]{0,2}-?\d+[A-Z]?$|^\d+-?[A-Z]$/i.test(w[w.length - 1])) {
      unit = w.pop().toUpperCase();
      const nf = w.join(' ');
      s = s.replace(first, nf); first = nf;
    }
  }
  const nm = first.match(/^(\d+)[A-Za-z]?\s+(.+)$/);
  const house = nm ? parseInt(nm[1], 10) : null;
  const street = nm ? nm[2] : first;
  const rest = s.includes(',') ? s.slice(first.length) : s.replace(/^\s*\d+\S*/, '');
  const zm = rest.match(/\b(2\d{4})(?:-\d{4})?\b(?!.*\b2\d{4}\b)/);
  return { raw, clean: s, unit, house, street, streetKey: streetKey(street), streetType: streetType(street), zip: zm ? zm[1] : null };
}

function streetKey(st) {
  return String(st || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/)
    .filter(w => w && !SUFIJOS.has(w) && !DIRS.has(w)).join(' ');
}
// Tipo de calle normalizado (ST, AVE, PL, TER…): 54th Pl y 54th Ave son calles distintas
const TYPE_NORM = { STREET: 'ST', ROAD: 'RD', AVENUE: 'AVE', AV: 'AVE', BOULEVARD: 'BLVD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', PLACE: 'PL', TERRACE: 'TER', CIRCLE: 'CIR', PARKWAY: 'PKWY', HIGHWAY: 'HWY', SQUARE: 'SQ', TRAIL: 'TRL', CROSSING: 'XING', ALLEY: 'ALY', GREEN: 'GRN' };
const normType = t => { t = String(t || '').toUpperCase().replace(/\./g, '').trim(); return TYPE_NORM[t] || t || null; };
function streetType(st) {
  const w = String(st || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 1; i < w.length; i++) if (SUFIJOS.has(w[i])) return normType(w[i]);
  return null;
}
// ¿Es el mismo nombre de calle? Por palabras completas (OAK ≠ OAKVIEW)
function sameName(key, name) {
  const a = streetKey(name).split(' ').filter(Boolean), b = String(key || '').split(' ').filter(Boolean);
  if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 2;
  return a.every(x => b.includes(x)) || b.every(x => a.includes(x)) ? 1 : 0;
}
// Subunidades que no son viviendas (estacionamiento, bodegas, garajes)
const NOT_DWELLING = /PARK|PKG|GARAGE|GAR\b|STOR|SPC|SPACE|CABANA|SLIP|LOCKER|^P-?\d+$|^P$|^PS-?\d+$|^GS-?\d+$|^(G|T|B|S|ST|PK|GA)-\d*$|-$/i;
const isDwelling = id => !!id && !NOT_DWELLING.test(id);
function normUnit(u) { return String(u || '').toUpperCase().replace(/^(UNIT|APT|APARTMENT|STE|SUITE|#|NO\.?)\s*/, '').replace(/^#/, '').trim(); }

// ---------- Geocodificación ----------
const CENSUS = 'https://geocoding.geo.census.gov/geocoder/geographies/';

async function censusGeocode(addr) {
  const d = await jsonp(CENSUS + 'onelineaddress?' + qs({ address: addr, benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: '10' }));
  const m = d?.result?.addressMatches?.[0];
  if (!m) return null;
  const bg = m.geographies?.['Census Block Groups']?.[0];
  return { lat: m.coordinates.y, lon: m.coordinates.x, matched: m.matchedAddress, bg: bg?.GEOID, fips: bg ? bg.STATE + bg.COUNTY : null, via: 'Censo' };
}

async function censusGeographies(lat, lon) {
  const d = await jsonp(CENSUS + 'coordinates?' + qs({ x: lon, y: lat, benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: '10' }));
  const bg = d?.result?.geographies?.['Census Block Groups']?.[0];
  return bg ? { bg: bg.GEOID, fips: bg.STATE + bg.COUNTY } : {};
}

async function mdLocator(addr) {
  const d = await fetchJSON('https://mdgeodata.md.gov/imap/rest/services/GeocodeServices/MD_MultiroleLocator/GeocodeServer/findAddressCandidates?' +
    qs({ SingleLine: addr, outSR: 4326, maxLocations: 3, f: 'json' }));
  const c = (d.candidates || []).find(c => c.score >= 88);
  return c ? { lat: c.location.y, lon: c.location.x, matched: c.address.replace(/^\d{12},\s*/, ''), via: 'MD iMAP' } : null;
}

async function nominatim(addr) {
  const d = await fetchJSON('https://nominatim.openstreetmap.org/search?' +
    qs({ q: addr, format: 'jsonv2', countrycodes: 'us', limit: 1, addressdetails: 1, viewbox: '-78.2,39.8,-76.4,38.5', bounded: 0 }),
    { headers: { 'Accept-Language': 'es,en' } });
  const r = d[0];
  if (!r || !/house|building|residential|apartments|address|place/.test(r.type + r.category + r.addresstype)) return null;
  return { lat: +r.lat, lon: +r.lon, matched: r.display_name, via: 'OpenStreetMap' };
}

async function esriGeocode(addr) {
  const d = await fetchJSON(ESRI_GC + '?' + qs({ SingleLine: addr, outFields: 'Addr_type', location: '-77.1,39.05', maxLocations: 3, countryCode: 'USA', f: 'json' }), {}, 15000);
  const c = (d.candidates || []).find(c => c.score >= 90 && /PointAddress|Subaddress|StreetAddress/.test(c.attributes?.Addr_type || ''));
  return c ? { lat: c.location.y, lon: c.location.x, matched: c.address, via: 'Esri' } : null;
}
// El resultado debe ser la misma casa y la misma calle que se escribió (evita caer en otra calle)
function sameStreet(g, p) {
  if (!g || !p.house) return !!g;
  const m = ' ' + String(g.matched || '').toUpperCase().replace(/[.,]/g, ' ') + ' ';
  if (!new RegExp('(^|\\D)' + p.house + '(\\D|$)').test(m)) return false;
  const w = streetKey(p.street || '').split(' ').filter(x => x.length > 1);
  return !w.length || m.includes(' ' + w[0] + ' ') || m.includes(' ' + w[0]);
}
async function geocode(p, hint) {
  const q = p.clean;
  // Dirección elegida desde "Donde estoy": ya tenemos el punto exacto del edificio
  if (hint?.lat) return { lat: hint.lat, lon: hint.lon, matched: hint.label || q, via: 'GPS + direcciones 911', ...(await censusGeographies(hint.lat, hint.lon).catch(() => ({}))) };
  const tries = [
    () => retry(() => censusGeocode(q), 2),
    () => retry(() => mdLocator(q), 2),
    () => retry(() => esriGeocode(q), 2),
    () => retry(() => nominatim(q), 1),
  ];
  for (const t of tries) {
    let g = null;
    try { g = await t(); } catch (e) { /* siguiente fuente */ }
    if (g && !sameStreet(g, p)) g = null;
    if (g) {
      if (!g.bg) Object.assign(g, await censusGeographies(g.lat, g.lon).catch(() => ({})));
      return g;
    }
  }
  return null;
}

// ---------- Direcciones cerca de un punto (botón "Donde estoy") ----------
async function nearbyAddresses(lat, lon) {
  const g = await censusGeographies(lat, lon).catch(() => ({}));
  const jur = FIPS_JUR[g.fips];
  const here = { lat, lon };
  const by = new Map();
  const add = (label, pt, units) => {
    const k = label.toUpperCase(); const d = distM(here, pt);
    const cur = by.get(k);
    if (!cur) by.set(k, { label, lat: pt.lat, lon: pt.lon, d, units: units || 0 });
    else { cur.units += units || 0; if (d < cur.d) Object.assign(cur, { lat: pt.lat, lon: pt.lon, d }); }
  };
  if (jur && MDA_LAYER[jur] != null) {
    const L = MDA_LAYER[jur], sc = mdaSchema(L);
    const f = await arcQuery(MDA + L + '/query', { geometry: envelope(lat, lon, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: `${sc.addr},${sc.unit},${sc.num}`, returnGeometry: 'true', outSR: 4326, resultRecordCount: 1000 }).catch(() => []);
    f.forEach(x => {
      const a = x.attributes, u = normUnit(a[sc.unit]);
      let label = String(a[sc.addr] || '').toUpperCase().trim();
      if (u) label = label.replace(new RegExp('\\s+(APT|UNIT|STE|#)?\\s*#?' + u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), '').trim();
      if (label && x.geometry) add(label, { lat: x.geometry.y, lon: x.geometry.x }, u ? 1 : 0);
    });
  }
  if (!by.size && String(g.fips || '').startsWith('24')) {
    const f = await arcQuery(MD_PTS, { geometry: envelope(lat, lon, 100), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ADDRESS,CITY,STRTUNT', returnGeometry: 'true', outSR: 4326, resultRecordCount: 500 }).catch(() => []);
    f.forEach(x => { const a = x.attributes; if (a.ADDRESS && x.geometry) add(a.ADDRESS.replace(/\s+(UNIT|APT)\s+\S+$/i, ''), { lat: x.geometry.y, lon: x.geometry.x }, a.STRTUNT ? 1 : 0); });
  }
  if (!by.size) {
    const d = await fetchJSON('https://nominatim.openstreetmap.org/reverse?' + qs({ lat, lon, format: 'jsonv2', zoom: 18, addressdetails: 1 })).catch(() => null);
    const a = d?.address;
    if (a?.house_number && a?.road) add(`${a.house_number} ${a.road}, ${a.city || a.town || a.village || ''}, ${a.state || ''}`, { lat: +d.lat, lon: +d.lon }, 0);
  }
  return [...by.values()].sort((a, b) => a.d - b.d).slice(0, 8);
}

// ---------- Regiones ----------
const CONDADOS = {
  '24031': 'Montgomery County, MD', '24033': "Prince George's County, MD", '24021': 'Frederick County, MD',
  '24027': 'Howard County, MD', '24005': 'Baltimore County, MD', '24510': 'Baltimore City, MD', '24003': 'Anne Arundel County, MD',
  '24013': 'Carroll County, MD', '24017': 'Charles County, MD',
  '11001': 'Washington, DC',
  '51059': 'Fairfax County, VA', '51107': 'Loudoun County, VA', '51013': 'Arlington County, VA', '51510': 'Alexandria, VA',
  '51600': 'Fairfax City, VA', '51610': 'Falls Church, VA', '51153': 'Prince William County, VA',
};

// ---------- Maryland: MD iMAP (SDAT) ----------
const MD_PTS = 'https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_PropertyData/MapServer/0/query';
const MD_FIELDS = 'ACCTID,JURSCODE,ADDRESS,STRTNUM,STRTDIR,STRTNAM,STRTTYP,STRTUNT,CITY,ZIPCODE,OOI,RESITYP,DESCLU,BLDG_UNITS,BLDG_STORY,YEARBLT,OWNADD1,OWNADD2,OWNCITY,OWNSTATE,OWNERZIP,SDATWEBADR,DESCSTYL,DESCBLDG,TRADATE,CONSIDR1';
const RESITYP = { SF: 'Casa (unifamiliar)', TH: 'Townhouse', CN: 'Condominio (unidades con dueños individuales)', AP: 'Edificio de apartamentos (renta)', MH: 'Casa móvil', CA: 'Cooperativa' };

function envelope(lat, lon, m) {
  const dLat = m / 111320, dLon = m / (111320 * Math.cos(lat * Math.PI / 180));
  return JSON.stringify({ xmin: lon - dLon, ymin: lat - dLat, xmax: lon + dLon, ymax: lat + dLat, spatialReference: { wkid: 4326 } });
}

async function arcQuery(url, params) {
  const d = await retry(() => fetchJSON(url + '?' + qs({ f: 'json', returnGeometry: 'false', ...params }), {}, 25000), 3);
  if (d.error) throw new Error(d.error.message || 'ArcGIS error');
  return d.features || [];
}

// Qué tan bien coincide una cuenta con la dirección escrita (0 = otra calle)
function addrRank(a, p, g) {
  const gp = g?.matched ? parseInput(String(g.matched)) : {};
  const n = sameName(p.streetKey || gp.streetKey, a.STRTNAM ?? a.STREET_NAME);
  if (!n) return 0;
  let s = n * 10;
  const want = p.streetType || gp.streetType, typ = normType(a.STRTTYP ?? a.STREET_TYPE);
  if (want && typ) s += want === typ ? 5 : -4;
  const zip = p.zip || gp.zip, z = String(a.ZIPCODE ?? a.ZIP5 ?? '').slice(0, 5);
  if (zip && z) s += zip === z ? 2 : -1;
  return Math.max(s, 1);
}

async function mdProperty(g, p) {
  const geo = { geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outSR: 4326 };
  let feats = [];
  if (p.house) {
    feats = await arcQuery(MD_PTS, { ...geo, geometry: envelope(g.lat, g.lon, 450), where: `STRTNUM = ${p.house}`, outFields: MD_FIELDS, returnGeometry: 'true' });
    feats = feats.filter(f => f._rank = addrRank(f.attributes, p, g));
  }
  let viaParcel = false;
  if (!feats.length) {
    // El edificio puede estar dentro de un complejo cuya cuenta tiene otra dirección: buscamos la parcela que lo contiene
    const poly = await arcQuery(MD_POLY, { geometry: `${g.lon},${g.lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'ACCTID' }).catch(() => []);
    const accts = [...new Set(poly.map(f => f.attributes.ACCTID).filter(Boolean))].slice(0, 50);
    if (accts.length) {
      feats = await arcQuery(MD_PTS, { where: `ACCTID IN (${accts.map(sqlStr).join(',')})`, outFields: MD_FIELDS, returnGeometry: 'true', outSR: 4326 }).catch(() => []);
      viaParcel = feats.length > 0;
    }
  }
  let nearest = false;
  if (!feats.length) {
    feats = await arcQuery(MD_PTS, { ...geo, geometry: envelope(g.lat, g.lon, 60), where: '1=1', outFields: MD_FIELDS, returnGeometry: 'true' });
    nearest = true;
  }
  if (!feats.length) return null;
  // Una parcela vecina con otro número no es esta dirección
  if (nearest && p.house && !feats.some(f => f.attributes.STRTNUM === p.house)) return null;
  feats.forEach(f => f._d = f.geometry ? distM(g, { lat: f.geometry.y, lon: f.geometry.x }) : 9e9);
  // Primero la que coincide en nombre, tipo de calle y código postal; luego la más cercana
  // A igual dirección, la cuenta con vivienda gana a una franja de terreno sin casa (misma dirección, otra cuenta)
  const bld = a => (a.RESITYP || +a.YEARBLT > 0) ? 1 : 0;
  feats.sort((a, b) => (b._rank || 0) - (a._rank || 0) || bld(b.attributes) - bld(a.attributes) || a._d - b._d);
  const main = feats[0].attributes;
  const sameSt = a => a.STRTNUM === main.STRTNUM && a.STRTNAM === main.STRTNAM && (a.STRTTYP || '') === (main.STRTTYP || '') && (a.STRTDIR || '') === (main.STRTDIR || '');

  // Todas las cuentas con el mismo número y calle (condominios = una cuenta por unidad)
  let siblings = feats.map(f => f.attributes).filter(sameSt);
  if (main.STRTNUM && main.STRTNAM) {
    const all = await arcQuery(MD_PTS, {
      where: `STRTNUM = ${main.STRTNUM} AND STRTNAM = ${sqlStr(main.STRTNAM)} AND JURSCODE = ${sqlStr(main.JURSCODE)}` + (main.ZIPCODE ? ` AND ZIPCODE = ${sqlStr(main.ZIPCODE)}` : '')
        + (main.STRTTYP ? ` AND STRTTYP = ${sqlStr(main.STRTTYP)}` : '') + (main.STRTDIR ? ` AND STRTDIR = ${sqlStr(main.STRTDIR)}` : ''),
      outFields: MD_FIELDS, resultRecordCount: 2000,
    }).catch(() => []);
    if (all.length) siblings = all.map(f => f.attributes);
  }
  return { main, siblings, viaParcel };
}

const MD_POLY = 'https://mdgeodata.md.gov/imap/rest/services/PlanningCadastre/MD_ParcelBoundaries/MapServer/0/query';

// ---------- Maryland: numeración de unidades (puntos de dirección del 911, MD_Addressing) ----------
const MDA = 'https://mdgeodata.md.gov/appdata/rest/services/Addressing/MD_Addressing/MapServer/';
const MDA_LAYER = { ALLE: 0, ANNE: 2, BACO: 3, BACI: 4, CALV: 5, CARO: 6, CARR: 7, CECI: 8, CHAR: 9, DORC: 10, FRED: 11, GARR: 12, HARF: 13, HOWA: 14, KENT: 15, MONT: 18, PRIN: 19, QUEE: 20, STMA: 21, SOME: 22, TALB: 23, WASH: 24, WICO: 25, WORC: 26 };
const FIPS_JUR = { '24031': 'MONT', '24033': 'PRIN', '24021': 'FRED', '24027': 'HOWA', '24005': 'BACO', '24510': 'BACI', '24003': 'ANNE', '24013': 'CARR', '24017': 'CHAR' };
const mdaSchema = L => L === 18 ? { num: 'ADDNUM', name: 'NAME', unit: 'SUBADDID', addr: 'ADDRESS' } : { num: 'Add_Number', name: 'St_Name', unit: 'Unit', addr: 'Address' };

async function arcPost(url, params) {
  const d = await retry(() => fetchJSON(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: qs({ f: 'json', returnGeometry: 'false', ...params }) }, 30000), 3);
  if (d.error) throw new Error(d.error.message || 'ArcGIS error');
  return d.features || [];
}

// Unidades de una dirección de edificio concreta (p. ej. 2322 Blueridge Ave)
// near = punto del geocodificador; want = { streetType, zip } de lo que escribió el usuario.
// La búsqueda es por condado: "13100 Piscataway Rd" y "13100 Piscataway Dr" existen a 2.4 km. Se agrupa por calle
// exacta (tipo + código postal) y se queda la que coincide con lo escrito y está cerca del punto.
async function mdAddressPoint(jur, num, street, near, want) {
  const L = MDA_LAYER[jur]; if (L == null || !num || !street) return null;
  const s = mdaSchema(L);
  const typF = L === 18 ? 'STTYPUSPS' : 'St_PosTyp', zipF = L === 18 ? 'ZIPCODE' : 'Post_Code';
  const name = streetKey(street) || String(street).toUpperCase();
  const q = nm => arcQuery(MDA + L + '/query', { where: `${s.num} = ${num} AND UPPER(${s.name}) = ${sqlStr(nm)}`, outFields: `${s.addr},${s.unit},${typF},${zipF}`, resultRecordCount: 2000, returnGeometry: 'true', outSR: 4326 });
  let f = await q(name);
  // Escrita sin comas ("5021 54th Pl Hyattsville MD"): probar con la calle que normalizó el geocodificador
  const alt = near?.matched ? parseInput(String(near.matched)).streetKey : '';
  if (!f.length && alt && alt !== name) f = await q(alt);
  if (!f.length) return null;
  const groups = new Map();
  f.forEach(x => { const a = x.attributes; const k = normType(a[typF]) + '|' + String(a[zipF] || '').trim().slice(0, 5); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
  want = want || {};
  const cands = [...groups.values()].map(g => {
    const a = g[0].attributes, pt = (g.find(x => !normUnit(x.attributes[s.unit])) || g[0]).geometry;
    const d = near?.lat && pt ? distM(near, { lat: pt.y, lon: pt.x }) : 0;
    const typ = normType(a[typF]), zip = String(a[zipF] || '').trim().slice(0, 5);
    let sc = 0;
    if (want.streetType && typ) sc += want.streetType === typ ? 5 : -5;
    if (want.zip && zip) sc += want.zip === zip ? 2 : -2;
    return { g, pt, d, sc };
  }).filter(c => !near?.lat || c.d < 1500).sort((a, b) => b.sc - a.sc || a.d - b.d);
  const best = cands[0]; if (!best) return null;
  const pt = best.pt;
  return { units: [...new Set(best.g.map(x => normUnit(x.attributes[s.unit])).filter(isDwelling))].sort(sortUnits), lat: pt?.y, lon: pt?.x };
}
async function mdAddressUnits(jur, num, street, near, want) { return (await mdAddressPoint(jur, num, street, near, want))?.units || []; }

// Todas las direcciones con unidades dentro de la parcela (complejos de apartamentos con varios edificios)
async function mdComplexUnits(jur, acct) {
  const L = MDA_LAYER[jur]; if (L == null || !acct) return [];
  const poly = await arcQuery(MD_POLY, { where: `ACCTID = ${sqlStr(acct)}`, outFields: 'ACCTID', returnGeometry: 'true', outSR: 4326, geometryPrecision: 6 });
  const geom = poly[0]?.geometry; if (!geom) return [];
  const s = mdaSchema(L);
  const f = await arcPost(MDA + L + '/query', { geometry: JSON.stringify({ ...geom, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPolygon', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: `${s.addr},${s.num},${s.name},${s.unit}`, resultRecordCount: 2000, returnGeometry: 'true', outSR: 4326 });
  const by = new Map();
  f.forEach(x => { const a = x.attributes; const k = String(a[s.addr] || '').toUpperCase().trim(); if (!k) return; if (!by.has(k)) by.set(k, { set: new Set(), pt: null, num: a[s.num], name: a[s.name] }); const b = by.get(k); const u = normUnit(a[s.unit]); if (isDwelling(u)) b.set.add(u); if (x.geometry && (!b.pt || !u)) b.pt = { lat: x.geometry.y, lon: x.geometry.x }; });
  return [...by.entries()].map(([addr, b]) => ({ addr, units: [...b.set].sort(sortUnits), pt: b.pt, num: b.num, key: streetKey(b.name || ''), raw: b.name })).sort((a, b) => sortUnits(a.addr, b.addr));
}

// ---------- Montgomery: dueño (MC Atlas, Montgomery Planning) y rentas con licencia (DHCA) ----------
const MCA = 'https://mcmaps.org/server11/rest/services/Overlays/MCAtlas_Property_Points/MapServer/0/query';
const MCA_FIELDS = 'TAX_NO,PREMISE_ADDR_HOUSENO,PREMISE_ADDR_STREET,CONDO_UNIT_NO,OWNERS_NAME,OWNERS_NAME2,OWNERS_OCCUPANCY,NO_DWELLINGS,NO_STORIES,OWNERS_ADDR1,OWNERS_ADDR2,OWNERS_CITY,OWNERS_STATE,OWNERS_ZIP,TRANSFER_DATE,SALES_PRICE,LOAD_DATE';
const DHCA = 'https://mcmaps.org/server11/rest/services/Overlays/DHCA_Licensed_Rentals/MapServer/0/query';

async function mcOwners(md) {
  const m = md.main, tax = String(m.ACCTID || '').slice(4);
  const out = { main: null, units: [] };
  const byTax = tax ? await arcQuery(MCA, { where: `TAX_NO = ${sqlStr(tax)}`, outFields: MCA_FIELDS }).catch(() => []) : [];
  out.main = byTax[0]?.attributes || null;
  const withUnit = md.siblings.filter(a => a.STRTUNT);
  if (withUnit.length > 1 && m.STRTNUM) {
    const f = await arcQuery(MCA, { where: `PREMISE_ADDR_HOUSENO = ${sqlStr(String(m.STRTNUM))} AND PREMISE_ADDR_STREET = ${sqlStr(m.STRTNAM)}`, outFields: MCA_FIELDS, resultRecordCount: 2000 }).catch(() => []);
    out.units = f.map(x => x.attributes);
  }
  return out;
}

async function dhcaRental(md, p, g) {
  const tax = String(md?.main?.ACCTID || '').slice(4);
  const F = 'STREETADDRESS,UNITSCOUNT,COMMUNITYNAME,STRUCTURETYPE,RENTALOFFICEPHONENUMBER,COMMUNITYWEBSITEURL,LICENSETYPE,LICENSESTATUS';
  let f = tax ? await arcQuery(DHCA, { where: `TAXID = ${sqlStr(tax)}`, outFields: F }).catch(() => []) : [];
  if (!f.length && p.house && p.streetKey) f = await arcQuery(DHCA, { where: `UPPER(STREETADDRESS) LIKE ${sqlStr('%' + p.house + ' ' + p.streetKey.split(' ')[0] + '%')}`, outFields: F + ',TAXID,LATITUDE,LONGITUDE' }).catch(() => []);
  // Complejos con varias cuentas: licencia de renta multifamiliar más cercana (≤ 150 m)
  if (!f.length && g && (md?.main?.RESITYP === 'AP' || (md?.main?.BLDG_UNITS || 0) > 4)) {
    const near = await arcQuery(DHCA, { geometry: envelope(g.lat, g.lon, 150), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', where: "LICENSETYPE LIKE 'Multi%'", outFields: F + ',LATITUDE,LONGITUDE' }).catch(() => []);
    near.forEach(x => x._d = distM(g, { lat: +x.attributes.LATITUDE, lon: +x.attributes.LONGITUDE }));
    f = near.sort((a, b) => a._d - b._d).slice(0, 1);
    if (f[0]) f[0].attributes._near = true;
  }
  const multi = f.map(x => x.attributes).filter(a => /multi|apart/i.test((a.LICENSETYPE || '') + (a.STRUCTURETYPE || '')));
  return (multi[0] || f[0]?.attributes) || null;
}

// ---------- Montgomery: unidades vistas en inspecciones de vivienda (datos abiertos DHCA) ----------
const INSP = 'https://data.montgomerycountymd.gov/resource/k9nj-z35d.json';
const BAD_UNIT = /^(NOT APPLICABLE|N\/?A|NONE|TBD|ENTIRE.*|COMMON.*|OFFICE|LAUNDRY|BSMT|BASEMENT|HALL.*|\d+(ST|ND|RD|TH)|.*FLOOR.*|0+)$/;
function cleanInspUnit(u, house) {
  let x = normUnit(String(u || '').replace(/^.*UNIT:\s*/i, '')).replace(/^#\s*/, '').trim();
  if (!x || BAD_UNIT.test(x) || !isDwelling(x)) return null;
  if (/^\d+$/.test(x)) { x = String(+x); if (x.length >= 5 || x === String(house)) return null; }
  if (x.length > 6) return null;
  return x;
}
// Devuelve Map("NUM CALLE" -> Map(unidad -> veces)) para las direcciones pedidas
async function mcInspections(addrs) {
  const list = addrs.filter(a => a.num && a.key).slice(0, 40);
  if (!list.length) return new Map();
  const where = list.map(a => `upper(street_address) like ${sqlStr(a.num + ' ' + String(a.raw || a.key).toUpperCase().trim().split(/\s+/)[0] + '%')}`).join(' OR ');
  const d = await retry(() => fetchJSON(INSP + '?' + qs({ $select: 'street_address,unit_number,count(*) as n', $where: where, $group: 'street_address,unit_number', $limit: 5000 }), {}, 20000), 2);
  const out = new Map();
  for (const row of d) {
    const sa = String(row.street_address || '').toUpperCase();
    const m = sa.match(/^(\d+)\s+(.*?)(,\s*UNIT:\s*(\S+))?$/); if (!m) continue;
    const a = list.find(x => String(x.num) === m[1] && streetKey(m[2]) === x.key); if (!a) continue;
    const id = cleanInspUnit(m[4] || row.unit_number, a.num); if (!id) continue;
    const k = a.num + ' ' + a.key; if (!out.has(k)) out.set(k, new Map());
    out.get(k).set(id, (out.get(k).get(id) || 0) + (+row.n || 1));
  }
  return out;
}

// ---------- Verificación de cada apartamento con Esri World Geocoder (direcciones de entrega) ----------
const ESRI_GC = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';
const esriCache = new Map();
function esriHasUnit(addrLine, cityZip, unit) {
  const k = (addrLine + '|' + cityZip + '|' + unit).toUpperCase();
  if (esriCache.has(k)) return esriCache.get(k);
  const pr = (async () => {
    for (let i = 0; i < 3; i++) {
      try {
        const d = await fetchJSON(ESRI_GC + '?' + qs({ SingleLine: `${addrLine} Apt ${unit}, ${cityZip}`, outFields: 'Addr_type,Match_addr', maxLocations: 1, f: 'json' }), {}, 15000);
        const a = d.candidates?.[0]?.attributes;
        if (!a) return false;
        const re = new RegExp('\\b(Apartment|Apt|Unit|Suite|Ste|#)\\s*' + unit.replace(/[^A-Z0-9]/gi, '') + ',', 'i');
        return a.Addr_type === 'Subaddress' && re.test(a.Match_addr);
      } catch (e) { await sleep(400 * (i + 1)); }
    }
    return null; // sin respuesta
  })();
  esriCache.set(k, pr);
  return pr;
}
// Cola global: máximo 6 consultas a la vez
// Cola con prioridad: el edificio buscado va primero; los demás edificios del complejo, después
let esriActive = 0; const esriWait = [], esriWaitLow = [];
async function esriLimited(fn, low = false) {
  if (esriActive >= 10) await new Promise(r => (low ? esriWaitLow : esriWait).push(r));
  esriActive++;
  try { return await fn(); } finally { esriActive--; (esriWait.shift() || esriWaitLow.shift())?.(); }
}
const fcode = id => /^\d{3,4}$/.test(id) ? { f: Math.floor(+id / 100), q: +id % 100 } : null;
// Candidatos a probar: lo que traen las fuentes + los huecos del patrón de pisos (o una lista general si no hay nada)
function unitCandidates(known) {
  const set = new Set(known);
  const fc = known.map(fcode).filter(Boolean);
  if (fc.length >= 2) {
    const fl = fc.map(x => x.f), P = [...new Set(fc.map(x => x.q))];
    const lo = Math.min(...fl), hi = Math.max(...fl);
    if (hi - lo <= 30 && P.length <= 40) for (let f = lo; f <= hi; f++) P.forEach(q => set.add(String(f * 100 + q)));
  }
  const small = known.filter(id => /^\d{1,2}$/.test(id)).map(Number);
  if (small.length >= 2) { const lo = Math.min(...small), hi = Math.max(...small); if (hi - lo <= 40) for (let i = lo; i <= hi; i++) set.add(String(i)); }
  // Letras + número (A1, B2…): completar dentro de cada letra
  const lettered = known.map(id => id.match(/^([A-Z])(\d{1,2})$/)).filter(Boolean);
  const byL = {}; lettered.forEach(m => (byL[m[1]] = byL[m[1]] || []).push(+m[2]));
  Object.entries(byL).forEach(([L, ns]) => { if (ns.length >= 2) { const lo = Math.min(...ns), hi = Math.max(...ns); if (hi - lo <= 20) for (let i = lo; i <= hi; i++) set.add(L + i); } });
  return [...set].slice(0, 700);
}
// Sin fuentes con numeración: sondeo por rondas que crece mientras siga encontrando
async function esriDiscover(addrLine, cityZip, low = false) {
  const tested = new Set(), found = new Set(); let failed = 0;
  const round = async list => { list = list.filter(u => !tested.has(u)); if (!list.length) return 0; list.forEach(u => tested.add(u)); const before = found.size; const e = await esriUnits(addrLine, cityZip, list, low); e.found.forEach(u => found.add(u)); failed += e.failed; return found.size - before; };
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const F3 = [1, 2, 3];
  // 1) Sondeo inicial pequeño
  await round([...F3.flatMap(f => range(0, 4).map(q => String(f * 100 + q))), '1', '2', '3', 'A', 'B']);
  if (found.size) {
    const fc = () => [...found].map(fcode).filter(Boolean);
    if (fc().length) {
      // 2) Más posiciones por piso, en bloques, mientras sigan apareciendo
      for (let q0 = 5; q0 <= 60; q0 += 6) if (!(await round(F3.flatMap(f => range(q0, q0 + 5).map(q => String(f * 100 + q)))))) break;
      // 3) Más pisos, mientras el piso tenga apartamentos (para al segundo piso vacío)
      const Q = [...new Set(fc().map(x => x.q))];
      for (let f = 4, empty = 0; f <= 40 && empty < 2; f++) empty = (await round(Q.map(q => String(f * 100 + q)))) ? 0 : empty + 1;
    } else {
      for (let i = 4; i <= 60; i += 6) if (!(await round(range(i, i + 5).map(String)))) break;
    }
    // 4) Huecos del patrón
    await round(unitCandidates([...found]));
  }
  return { found, failed, n: tested.size };
}
async function esriUnits(addrLine, cityZip, cands, low = false) {
  const res = await Promise.all(cands.map(u => esriLimited(() => esriHasUnit(addrLine, cityZip, u), low).then(v => [u, v])));
  return { found: new Set(res.filter(x => x[1] === true).map(x => x[0])), failed: res.filter(x => x[1] == null).length, n: res.length };
}
// Decide qué apartamentos existen cruzando las fuentes
function reconcileUnits({ s911 = [], insp = [], esri = new Set(), esriFailed = 0, inspComplex = null, ctx = null }) {
  const all = new Map();
  const add = (id, src) => { if (!id || !isDwelling(id)) return; if (!all.has(id)) all.set(id, new Set()); all.get(id).add(src); };
  s911.forEach(id => add(id, '911')); insp.forEach(id => add(id, 'insp')); esri.forEach(id => add(id, 'esri'));
  const esriKnows = esri.size > 0;
  const units = [...all].map(([id, src]) => ({ id, src: [...src] }));
  const conf = units.filter(u => u.src.length >= 2);
  const F = conf.map(u => fcode(u.id)).filter(Boolean);
  const P = new Set(F.map(x => x.q)), fMin = Math.min(...F.map(x => x.f)), fMax = Math.max(...F.map(x => x.f));
  const SRC = { '911': 'base 911 de Maryland', insp: 'inspecciones del condado', esri: 'Esri' };
  const esriOnlyN = units.filter(u => u.src.length === 1 && u.src[0] === 'esri').length;
  const ints = new Set(units.filter(u => /^\d{1,2}$/.test(u.id)).map(u => +u.id)); let seqN = 0; while (ints.has(seqN + 1)) seqN++;
  units.forEach(u => {
    if (u.src.length >= 2) { u.status = 'conf'; u.why = 'confirmado por ' + u.src.map(x => SRC[x]).join(' + '); return; }
    const s0 = u.src[0], c = fcode(u.id);
    if (c && F.length >= 2 && P.has(c.q) && c.f >= fMin && c.f <= fMax) { u.status = 'prob'; u.why = `solo ${SRC[s0]}, pero sigue el patrón del edificio`; return; }
    if (!c && s0 === '911' && ctx?.confirmedElsewhere?.has(u.id)) { u.status = 'dud'; u.why = 'solo en la base 911 y esa unidad ya está confirmada en otro edificio del complejo'; return; }
    if (!c && s0 === '911' && (inspComplex?.has(u.id) || ctx?.inspComplex?.has(u.id))) { u.status = 'prob'; u.why = 'base 911 y aparece en inspecciones del complejo'; return; }
    if (s0 !== 'esri' && (!esriKnows || esriFailed > 0)) { u.status = 'prob'; u.why = `solo ${SRC[s0]} (Esri no tiene los apartamentos de este edificio)`; return; }
    // Registro oficial (911 o inspección real) que Esri no tiene: se muestra como "una fuente", no se esconde
    if (s0 === '911') { u.status = 'prob'; u.why = 'solo en la base 911 oficial de Maryland (Esri no la tiene); no sigue el patrón del edificio, revísala'; u.odd = true; return; }
    if (s0 === 'insp') { u.status = 'prob'; u.why = 'vista en una inspección del condado (Esri no la tiene); no sigue el patrón del edificio, revísala'; u.odd = true; return; }
    if (!conf.length && s0 === 'esri' && c && units.filter(v => v.src.length === 1 && v.src[0] === 'esri' && fcode(v.id)?.q === c.q).length >= 2) { u.status = 'prob'; u.why = 'solo en la base de direcciones de Esri (forma un patrón de pisos)'; return; }
    if (!conf.length && s0 !== 'esri' && !esriKnows) { u.status = 'prob'; u.why = 'una sola fuente'; return; }
    if (!conf.length && s0 === 'esri' && ctx?.expected && esriOnlyN === ctx.expected) { u.status = 'prob'; u.why = `solo en Esri, pero el total (${ctx.expected}) coincide con el registro de impuestos`; return; }
    if (!conf.length && s0 === 'esri' && /^\d{1,2}$/.test(u.id) && seqN >= 3 && +u.id <= seqN) { u.status = 'prob'; u.why = `solo en Esri; forma una secuencia continua 1–${seqN}`; return; }
    u.status = 'dud';
    u.why = s0 === 'esri' ? 'solo aparece en Esri y no sigue el patrón del edificio' : s0 === '911' ? 'solo en la base 911; Esri no la tiene y no sigue el patrón del edificio' : 'solo en inspecciones; no la confirma otra fuente';
  });
  // Muchas unidades "fuera del patrón" que solo salen en inspecciones = inspecciones de otros edificios del complejo
  const oddIns = units.filter(u => u.odd && u.src[0] === 'insp');
  if (oddIns.length > Math.max(2, conf.length * 0.15)) oddIns.forEach(u => { u.status = 'dud'; u.odd = false; u.why = 'solo en inspecciones y hay muchas fuera del patrón: probablemente son de otro edificio del complejo'; });
  return units.sort((a, b) => sortUnits(a.id, b.id));
}
async function verifyBuilding({ addrLine, cityZip, s911 = [], insp = [], ctx = null, cands = null, low = false, discover = false }) {
  const rawIns = (insp || []).filter(isDwelling);
  let ins = cleanInspList(rawIns), inspComplex = null;
  // Unidades apartadas (posible error de captura) o de inspecciones de todo el complejo: no se tiran,
  // se preguntan a Esri en ESTA dirección; si Esri las tiene aquí, cuentan como confirmadas.
  const extra = rawIns.filter(id => !ins.includes(id));
  if (s911.length && ins.length > s911.length * 1.5 + 3) { inspComplex = new Set(ins); extra.push(...ins.filter(id => !s911.includes(id))); ins = ins.filter(id => s911.includes(id)); }
  const known = [...new Set([...s911, ...ins])];
  const extraC = [...new Set(extra)].filter(id => !known.includes(id)).slice(0, 200);
  const e = (known.length >= 2 || (low && !discover)) ? await esriUnits(addrLine, cityZip, [...new Set([...(cands || unitCandidates(known)), ...extraC])], low) : await esriDiscover(addrLine, cityZip, low);
  if (!(known.length >= 2 || (low && !discover)) && extraC.length) { const x = await esriUnits(addrLine, cityZip, extraC, low); x.found.forEach(u => e.found.add(u)); e.n += x.n; }
  const insOk = [...ins, ...extraC.filter(id => e.found.has(id))];
  const units = reconcileUnits({ s911, insp: insOk, esri: e.found, esriFailed: e.failed, inspComplex, ctx });
  return { units, recovered: extraC.filter(id => e.found.has(id)), esriN: e.n, esriFound: e.found.size, inspComplex, onlyEsri: !known.length, coverage: gridCoverage(units.filter(u => u.status !== 'dud').map(u => u.id)), raw: { s911, ins, esri: e.found, failed: e.failed } };
}
// Qué tan completa se ve una lista por pisos (1 = todas las posiciones en todos los pisos)
function gridCoverage(ids) {
  const fc = ids.map(fcode).filter(Boolean); if (fc.length < 4) return null;
  const F = new Set(fc.map(x => x.f)), Q = new Set(fc.map(x => x.q));
  const lo = Math.min(...F), hi = Math.max(...F);
  return { have: fc.length, grid: (hi - lo + 1) * Q.size, ratio: fc.length / ((hi - lo + 1) * Q.size) };
}
function cityZipOf(r) {
  const m = r.md?.main;
  if (m?.CITY) return `${m.CITY}, MD ${m.ZIPCODE || ''}`.trim();
  const parts = String(r.geo?.matched || '').split(',').map(x => x.trim()).filter(Boolean);
  return parts.slice(1).join(', ') || (r.county || '');
}
// Cuentas vecinas del mismo dueño (mismo domicilio postal): forman la comunidad completa
async function mdCommunity(md, g) {
  const m = md?.main; if (!m?.OWNADD1 || !g) return [];
  const f = await arcQuery(MD_PTS, { geometry: envelope(g.lat, g.lon, 500), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', where: `OWNADD1 = ${sqlStr(m.OWNADD1)} AND JURSCODE = ${sqlStr(m.JURSCODE)}`, outFields: 'ACCTID,BLDG_UNITS,RESITYP' }).catch(() => []);
  return [...new Set(f.map(x => x.attributes.ACCTID).filter(a => a && a !== m.ACCTID))].slice(0, 6);
}

// ---------- Censo 2020 por manzana (población hispana alrededor del edificio) ----------
const BLOCKS = 'https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/USA_Census_2020_Redistricting_Blocks/FeatureServer/0/query';
async function blockHispanic(g) {
  // 1) La manzana donde está el edificio
  const own = await arcQuery(BLOCKS, { geometry: `${g.lon},${g.lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'GEOID,P0010001,P0020002,H0010002' }).catch(() => []);
  const a = own[0]?.attributes;
  if (a && a.P0010001 >= 25) return { pop: a.P0010001, his: a.P0020002, pct: a.P0020002 / a.P0010001, blocks: 1, radius: 0, geoid: a.GEOID, own: true };
  // 2) Si la manzana casi no tiene gente (o no se encontró), las manzanas vecinas
  for (const m of [60, 180]) {
    const f = await arcQuery(BLOCKS, { geometry: envelope(g.lat, g.lon, m), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'GEOID,P0010001,P0020002,H0010002' });
    const pop = f.reduce((a, x) => a + (x.attributes.P0010001 || 0), 0);
    const his = f.reduce((a, x) => a + (x.attributes.P0020002 || 0), 0);
    if (pop >= 25) return { pop, his, pct: his / pop, blocks: f.length, radius: m };
  }
  return null;
}

// Población hispana 2020 de todo el grupo de bloques (para medir el cambio 2020 → ACS reciente)
async function bgHispanic2020(bg) {
  if (!bg) return null;
  const f = await arcQuery(BLOCKS, { where: `GEOID LIKE ${sqlStr(bg + '%')}`, outFields: 'P0010001,P0020002', resultRecordCount: 400 });
  const pop = f.reduce((a, x) => a + (x.attributes.P0010001 || 0), 0), his = f.reduce((a, x) => a + (x.attributes.P0020002 || 0), 0);
  return pop ? { pop, his, pct: his / pop } : null;
}

// ---------- Forma de la parcela (para el mapa) ----------
const ringsToLatLng = g => (g?.rings || []).map(r => r.map(([x, y]) => [y, x]));
async function mdParcelShape(acct) {
  const f = await arcQuery(MD_POLY, { where: `ACCTID = ${sqlStr(acct)}`, outFields: 'ACCTID', returnGeometry: 'true', outSR: 4326, geometryPrecision: 6 });
  return ringsToLatLng(f[0]?.geometry);
}
async function dcParcelShape(ssl) {
  const f = await arcQuery(DC_URL, { where: `SSL = ${sqlStr(ssl)}`, outFields: 'SSL', returnGeometry: 'true', outSR: 4326, geometryPrecision: 6 });
  return ringsToLatLng(f[0]?.geometry);
}

// ---------- Apellido hispano (lista pública del Censo 2010) ----------
let SURN = null;
async function loadSurnames() { if (!SURN) SURN = await fetchJSON('apellidos.json').catch(() => ({})); return SURN; }
const COMPANY = /\b(LLC|L L C|INC|CORP|CORPORATION|CO|COMPANY|TRUST|TRUSTEE|TRUSTEES|TR|ASSOC|ASSN|ASSOCIATION|CONDO|CONDOMINIUM|COUNCIL|COUNTY|BANK|PROPERTIES|PROPERTY|HOLDINGS|LP|L P|LTD|PARTNERS|PARTNERSHIP|FUND|HOUSING|APARTMENTS|APTS|REALTY|MGMT|MANAGEMENT|CHURCH|STATE|FEDERAL|COMMISSION|AUTHORITY|INVESTMENT|INVESTMENTS|GROUP|ESTATE|LIVING|HOMES|DEVELOPMENT|VENTURES|ENTERPRISES|SOCIETY|FOUNDATION|UNIVERSITY|SCHOOL|BOARD|SECRETARY|USA|AMERICA|NATIONAL|CITY|TOWN|HOA)\b/;
function hispanicScore(...names) {
  if (!SURN) return null;
  let best = null;
  for (const raw of names) {
    const n = String(raw || '').toUpperCase().trim();
    if (!n || COMPANY.test(n)) continue;
    // "APELLIDO, NOMBRE" (DC) o "APELLIDO NOMBRE ..." (Maryland); "&" separa copropietarios
    n.split('&').forEach(part => {
      const pre = part.includes(',') ? part.split(',')[0] : part;
      const toks = pre.replace(/[^A-Z\s-]/g, ' ').split(/[\s-]+/).filter(t => t.length > 1).slice(0, part.includes(',') ? 3 : 2);
      toks.forEach(t => { const v = SURN[t]; if (v != null && (best == null || v > best)) best = v; });
    });
  }
  return best;
}
function spanishLabel(score, livesThere) {
  if (livesThere === false) return { txt: 'Inquilino: sin dato', cls: '' };
  if (score == null) return { txt: '—', cls: '' };
  if (score >= 75) return { txt: 'Español muy probable', cls: 'es' };
  if (score >= 50) return { txt: 'Español probable', cls: 'es' };
  if (score >= 25) return { txt: 'Posible español', cls: 'posible' };
  return { txt: 'No indica español', cls: 'en' };
}

function sdatInfo(a) {
  const m = /County=(\d+).*District=(\d+).*AccountNumber=(\d+)/.exec(a.SDATWEBADR || '');
  return m ? { county: m[1], district: m[2], account: m[3] } : { county: a.ACCTID?.slice(0, 2), district: a.ACCTID?.slice(2, 4), account: a.ACCTID?.slice(4) };
}
const SDAT_COUNTY = { '16': 'MONTGOMERY COUNTY', '17': "PRINCE GEORGE'S COUNTY", '11': 'FREDERICK COUNTY', '14': 'HOWARD COUNTY', '03': 'BALTIMORE COUNTY', '02': 'ANNE ARUNDEL COUNTY', '06': 'CARROLL COUNTY', '08': 'CHARLES COUNTY', '01': 'ALLEGANY COUNTY' };

// ---------- Prince George's: nombre del dueño ----------
const PG_URL = 'https://gis.princegeorgescountymd.gov/arcgis/rest/services/DPIE/SERVICES4PLS/MapServer/19/query';
const PG_FIELDS = 'ACCOUNT,OWNER_NAME,ICO_NAME,MAIL_STREET,MAIL_CITY,MAIL_STATE,MAIL_ZIP5,HOUSE_NUMBER,UNIT,STREET_NAME,STREET_TYPE,CITY,DWELLING_TYPE,DWELLING_UNITS,CONDO_UNIT_NUMBER,RESIDENTIAL_IND,TENANCY_CODE,ZIP5,TRANSFER_DATE,SALES_PRICE';

async function pgOwners(g, p, md) {
  const num = md?.main?.STRTNUM || p.house;
  const geo = { geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' };
  let feats = [];
  const out = [];
  // Cuenta de impuestos: ACCTID de MD = "17" + distrito(2) + cuenta(7)
  const acct = md?.main?.ACCTID ? String(md.main.ACCTID).slice(4) : null;
  if (acct) out.push(...(await arcQuery(PG_URL, { where: `ACCOUNT = ${sqlStr(acct)}`, outFields: PG_FIELDS }).catch(() => [])));
  if (num) {
    // HOUSE_NUMBER viene con ceros a la izquierda ("005501")
    const padded = String(num).padStart(6, '0');
    feats = await arcQuery(PG_URL, { ...geo, geometry: envelope(g.lat, g.lon, 500), where: `HOUSE_NUMBER = ${sqlStr(padded)} OR HOUSE_NUMBER = ${sqlStr(String(num))}`, outFields: PG_FIELDS, resultRecordCount: 2000 }).catch(() => []);
    // Misma calle Y mismo tipo (54TH PL ≠ 54TH AVE); si la cuenta de SDAT ya la tenemos, solo esa calle exacta
    const m = md?.main;
    const want = m?.STRTNAM ? { streetKey: streetKey(m.STRTNAM), streetType: normType(m.STRTTYP), zip: m.ZIPCODE ? String(m.ZIPCODE).slice(0, 5) : null } : p;
    feats.forEach(f => f._rank = addrRank(f.attributes, want, null));
    const best = Math.max(0, ...feats.map(f => f._rank));
    feats = feats.filter(f => f._rank && f._rank === best);
  }
  const seen = new Set(out.map(f => f.attributes.ACCOUNT));
  feats = [...out, ...feats.filter(f => !seen.has(f.attributes.ACCOUNT))];
  // Parcela que contiene el punto: solo si es la misma casa o un complejo de apartamentos (no la casa del vecino)
  if (!feats.length) feats = (await arcQuery(PG_URL, { geometry: `${g.lon},${g.lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: PG_FIELDS }))
    .filter(f => !num || +f.attributes.HOUSE_NUMBER === +num || (f.attributes.DWELLING_UNITS || 0) > 4);
  return feats.map(f => f.attributes);
}

// ---------- Washington DC ----------
const DC_URL = 'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Property_and_Land_WebMercator/MapServer/40/query';
const DC_FIELDS = 'SSL,OWNERNAME,CAREOFNAME,ADDRESS1,CITYSTZIP,PREMISEADD,UNITNUMBER,USECODE,PROPTYPE,HSTDCODE,COOPUNITS,LOWNUMBER,STREETNAME';

const SUF_ABBR = { STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', PLACE: 'PL', COURT: 'CT', TERRACE: 'TER', BOULEVARD: 'BLVD', LANE: 'LN', CIRCLE: 'CIR', PARKWAY: 'PKWY', NORTHWEST: 'NW', NORTHEAST: 'NE', SOUTHWEST: 'SW', SOUTHEAST: 'SE' };
const uspsStreet = st => String(st || '').toUpperCase().replace(/[.,]/g, '').split(/\s+/).map(w => SUF_ABBR[w] || w).join(' ');

async function dcProperty(g, p) {
  let at = [];
  // 1) Por dirección exacta (el punto del Censo cae sobre la calle, no dentro del lote)
  if (p.house) at = await arcQuery(DC_URL, { where: `PREMISEADD LIKE ${sqlStr(p.house + ' ' + uspsStreet(p.street) + '%')}`, outFields: DC_FIELDS, resultRecordCount: 2000 }).catch(() => []);
  // 2) Lotes cercanos con el mismo número
  if (!at.length) {
    at = await arcQuery(DC_URL, { geometry: envelope(g.lat, g.lon, 45), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: DC_FIELDS, resultRecordCount: 200 }).catch(() => []);
    if (p.house) { const same = at.filter(f => String(f.attributes.PREMISEADD || '').startsWith(p.house + ' ')); at = same.length ? same : at.slice(0, 1); }
  }
  let recs = at.map(f => f.attributes);
  const base = recs[0]?.PREMISEADD?.replace(/\s+WASHINGTON\s+DC\b.*$/i, '').replace(/\s+(UNIT|APT|#)\s*\S+$/i, '').trim();
  if (base) {
    const more = await arcQuery(DC_URL, { where: `PREMISEADD LIKE ${sqlStr(base + '%')}`, outFields: DC_FIELDS, resultRecordCount: 2000 }).catch(() => []);
    if (more.length > recs.length) recs = more.map(f => f.attributes);
  }
  return recs;
}

// Unidades residenciales del MAR de DC (condominios y apartamentos de renta)
const DC_UNITS = 'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Property_and_Land_WebMercator/MapServer/68/query';
async function dcUnits(p) {
  if (!p.house || !p.street) return null;
  const words = String(p.street).toUpperCase().replace(/[.,]/g, '').split(/\s+/).filter(Boolean);
  const quad = words.find(w => /^(NW|NE|SW|SE|NORTHWEST|NORTHEAST|SOUTHWEST|SOUTHEAST)$/.test(w));
  const q = quad ? ({ NORTHWEST: 'NW', NORTHEAST: 'NE', SOUTHWEST: 'SW', SOUTHEAST: 'SE' })[quad] || quad : null;
  const name = words[0];
  const f = await arcQuery(DC_UNITS, { where: `PRIMARY_ADDRESS LIKE ${sqlStr(p.house + ' ' + name + ' %')} AND STATUS = 'ACTIVE'`, outFields: 'PRIMARY_ADDRESS,UNIT_NUMBER,UNIT_TYPE', resultRecordCount: 3000 });
  const by = new Map();
  f.forEach(x => { const a = x.attributes; if (q && !String(a.PRIMARY_ADDRESS).endsWith(' ' + q)) return; if (!by.has(a.PRIMARY_ADDRESS)) by.set(a.PRIMARY_ADDRESS, []); by.get(a.PRIMARY_ADDRESS).push(a); });
  if (by.size !== 1) return null; // ambiguo (misma calle en dos cuadrantes sin cuadrante escrito)
  const [addr, recs] = [...by][0];
  const units = [...new Set(recs.map(a => normUnit(a.UNIT_NUMBER)).filter(isDwelling))].sort(sortUnits);
  return { addr, units, condo: recs.some(a => /^CONDO/.test(a.UNIT_TYPE || '')) };
}

// ---------- Virginia (Fairfax) ----------
async function fairfaxParcel(g) {
  const f = await arcQuery('https://www.fairfaxcounty.gov/gisint2/rest/services/DTA/ParcelsWGS84/MapServer/0/query',
    { geometry: `${g.lon},${g.lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'PIN,PARCEL_TYPE' });
  return f[0]?.attributes || null;
}

// ---------- OpenStreetMap: edificio, pisos, entradas, rejas ----------
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

// Overpass permite pocas consultas simultáneas por IP: las ponemos en fila y reintentamos en otros servidores.
let osmQueue = Promise.resolve();
function overpass(q) {
  const run = async () => {
    let last;
    for (let round = 0; round < 2; round++) {
      for (const u of OVERPASS) {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
        try {
          const r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
          const txt = await r.text();
          if (r.ok && txt.trim().startsWith('{')) return JSON.parse(txt);
          last = new Error(r.status === 429 || /rate_limited|too many/i.test(txt) ? 'servidor ocupado' : 'respuesta inválida (' + r.status + ')');
        } catch (e) { last = e.name === 'AbortError' ? new Error('tiempo agotado') : e; }
        finally { clearTimeout(t); }
        await sleep(800);
      }
      await sleep(2000);
    }
    throw last;
  };
  const p = osmQueue.then(run, run);
  osmQueue = p.catch(() => {});
  return p;
}

function pointInPoly(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lon, yi = ring[i].lat, xj = ring[j].lon, yj = ring[j].lat;
    if (((yi > pt.lat) !== (yj > pt.lat)) && (pt.lon < (xj - xi) * (pt.lat - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

async function osmInfo(g) {
  const { lat, lon } = g;
  const q = `[out:json][timeout:20];
way(around:45,${lat},${lon})[building];out tags geom;
node(around:90,${lat},${lon})[entrance];out tags;
node(around:90,${lat},${lon})["addr:unit"];out tags;
(node(around:200,${lat},${lon})[barrier~"gate|lift_gate"];way(around:200,${lat},${lon})[barrier~"gate|fence"][access];);out tags center;`;
  const d = await overpass(q);
  const els = d.elements || [];
  const blds = els.filter(e => e.type === 'way' && e.tags?.building && e.geometry);
  let b = blds.find(w => pointInPoly(g, w.geometry));
  if (!b && blds.length) {
    blds.forEach(w => { const c = w.geometry.reduce((s, p) => ({ lat: s.lat + p.lat / w.geometry.length, lon: s.lon + p.lon / w.geometry.length }), { lat: 0, lon: 0 }); w._d = distM(g, c); });
    b = blds.sort((x, y) => x._d - y._d)[0];
  }
  const ent = els.filter(e => e.type === 'node' && e.tags?.entrance);
  const units = els.filter(e => e.type === 'node' && e.tags?.['addr:unit']).map(e => e.tags['addr:unit']);
  const gates = els.filter(e => e.tags?.barrier && /private|no|residents|permit/.test(e.tags.access || ''));
  return {
    building: b ? b.tags : null,
    levels: b?.tags?.['building:levels'] ? +b.tags['building:levels'] : null,
    flats: b?.tags?.['building:flats'] ? +b.tags['building:flats'] : null,
    entrances: ent.map(e => e.tags),
    units,
    gated: gates.length > 0,
  };
}

// ---------- Idioma: Censo ACS (Census Reporter), por vecindario ----------
const langCache = new Map();
async function language(bg) {
  if (!bg) return null;
  if (langCache.has(bg)) return langCache.get(bg);
  const tract = bg.slice(0, 11);
  const ids = `15000US${bg},14000US${tract}`;
  const d = await retry(() => fetchJSON('https://api.censusreporter.org/1.0/data/show/latest?' + qs({ table_ids: 'C16002,B03003', geo_ids: ids }), {}, 20000), 3);
  const pick = id => {
    const t = d.data?.[id]?.C16002; if (!t) return null;
    const e = t.estimate, m = t.error;
    const tot = e.C16002001; if (!tot) return null;
    const h = d.data?.[id]?.B03003?.estimate, he = d.data?.[id]?.B03003?.error;
    return { total: tot, es: e.C16002003, esLim: e.C16002004, pct: e.C16002003 / tot, pctLim: e.C16002004 / tot, moe: m.C16002003, name: d.geography?.[id]?.name, hispPop: h && h.B03003001 ? h.B03003003 / h.B03003001 : null, hispMoe: h && he && h.B03003001 ? he.B03003003 / h.B03003001 : null };
  };
  const out = { bg: pick('15000US' + bg), tract: pick('14000US' + tract), release: d.release?.name };
  // El grupo de bloques es más local pero con más error; si es muy chico usamos el sector censal
  const b = out.bg;
  out.best = (b && b.total >= 80 && (b.moe ?? 0) <= Math.max(60, b.es)) ? { ...b, level: 'grupo de bloques' } : (out.tract ? { ...out.tract, level: 'sector censal' } : (b ? { ...b, level: 'grupo de bloques' } : null));
  langCache.set(bg, out);
  return out;
}

// ---------- Notas del usuario (guardadas en este dispositivo) ----------
const NOTE_PREFIX = 'nota:';
const loadNote = k => { try { return JSON.parse(localStorage.getItem(NOTE_PREFIX + k)) || null; } catch { return null; } };
const saveNote = (k, n) => { n.updated = new Date().toISOString(); localStorage.setItem(NOTE_PREFIX + k, JSON.stringify(n)); };
const allNotes = () => Object.keys(localStorage).filter(k => k.startsWith(NOTE_PREFIX)).map(k => ({ key: k.slice(NOTE_PREFIX.length), ...JSON.parse(localStorage.getItem(k)) }));
const LANG_CYCLE = ['', 'es', 'en', 'otro', 'nc'];
const LANG_LABEL = { '': '—', es: 'Español', en: 'Inglés', otro: 'Otro', nc: 'No contesta' };

// ---------- Búsqueda completa ----------
async function lookup(raw, hint) {
  const p = parseInput(raw);
  const r = { input: raw, parsed: p, errors: [], sources: [] };
  r.geo = await geocode(p, hint);
  if (!r.geo) { r.status = 'fallo'; r.errors.push('No se encontró la dirección (Censo, MD iMAP y OpenStreetMap).'); return r; }
  r.sources.push('Ubicación: ' + r.geo.via);
  r.fips = r.geo.fips;
  r.county = CONDADOS[r.fips] || (r.fips ? 'Condado FIPS ' + r.fips : 'Desconocido');
  const st = r.fips?.slice(0, 2);

  const tasks = {
    // OpenStreetMap es complementario: si tarda más de 9 s seguimos sin él
    osm: Promise.race([osmInfo(r.geo), sleep(6000).then(() => { throw new Error("tardó demasiado"); })]).catch(e => { r.errors.push('OpenStreetMap: ' + e.message); return null; }),
    lang: language(r.geo.bg).catch(e => { r.errors.push('Idioma (Censo): ' + e.message); return null; }),
    bg20: bgHispanic2020(r.geo.bg).catch(() => null),
    surn: loadSurnames(),
  };
  if (st === '24') {
    // Punto del edificio en la base del 911 (más preciso que el del Censo, que cae sobre la calle)
    const ap = p.house ? await mdAddressPoint(FIPS_JUR[r.fips], p.house, p.street, r.geo, p).catch(() => null) : null;
    if (ap) { r.addrUnits = ap.units; if (ap.units.length) r.sources.push('Numeración: direcciones 911 de Maryland (MD_Addressing)'); }
    const gProp = ap?.lat ? { lat: ap.lat, lon: ap.lon } : r.geo;
    r.pt = gProp;
    tasks.blk = blockHispanic(gProp).catch(() => null);
    try {
      r.md = await mdProperty(gProp, p);
      if (r.md) r.sources.push('Catastro: MD iMAP / SDAT');
    } catch (e) { r.errors.push('Catastro MD: ' + e.message); }
    // Sin parcela en el punto (el Censo cae sobre la calle): usar la licencia de renta del condado
    if (!r.md && FIPS_JUR[r.fips] === 'MONT' && p.house) {
      const d = await dhcaRental(null, p, null).catch(() => null);
      if (d?.TAXID) {
        const f = await arcQuery(MD_PTS, { where: `ACCTID LIKE ${sqlStr('16__' + d.TAXID)}`, outFields: MD_FIELDS, returnGeometry: 'true', outSR: 4326 }).catch(() => []);
        if (f[0]) { r.md = { main: f[0].attributes, siblings: [f[0].attributes], viaParcel: true }; r.sources.push('Catastro: MD iMAP / SDAT (vía licencia de renta)'); }
        if (d.LATITUDE && !ap) { r.pt = { lat: +d.LATITUDE, lon: +d.LONGITUDE }; }
      }
    }
    const jur = r.md?.main?.JURSCODE || FIPS_JUR[r.fips];
    // Número y calle del edificio buscado (puede ser distinto a la dirección de la cuenta del complejo)
    const bNum = p.house || r.md?.main?.STRTNUM;
    const bStreet = p.house ? p.street : r.md?.main?.STRTNAM;
    const sub = [];
    if (!ap || jur !== FIPS_JUR[r.fips]) sub.push(mdAddressUnits(jur, bNum, bStreet, gProp, { streetType: r.md?.main?.STRTTYP ? normType(r.md.main.STRTTYP) : streetType(bStreet), zip: r.md?.main?.ZIPCODE ? String(r.md.main.ZIPCODE).slice(0, 5) : null }).then(u => { r.addrUnits = u; if (u.length) r.sources.push('Numeración: direcciones 911 de Maryland (MD_Addressing)'); }).catch(e => r.errors.push('Numeración: ' + e.message)));
    if (r.md && (r.md.main.RESITYP === 'AP' || (r.md.main.BLDG_UNITS || 0) > 4)) {
      sub.push(Promise.all([mdComplexUnits(jur, r.md.main.ACCTID), mdCommunity(r.md, gProp).then(accts => Promise.all(accts.map(a => mdComplexUnits(jur, a).catch(() => []))))]).then(async ([c0, more]) => {
        const seen = new Set(c0.map(b => b.addr)); const c = [...c0];
        more.flat().forEach(b => { if (!seen.has(b.addr)) { seen.add(b.addr); b.otherAcct = true; c.push(b); } });
        r.communityAccts = more.length;
        // Edificios del complejo sin numeración en el 911: completar con inspecciones del condado
        const need = jur === 'MONT' ? c.filter(b => !b.units.length && b.num).slice(0, 40) : [];
        if (need.length) {
          const m = await mcInspections(need.map(b => ({ num: b.num, key: b.key, raw: b.raw }))).catch(() => new Map());
          need.forEach(b => { const u = m.get(b.num + ' ' + b.key); if (u && u.size >= 2) { b.units = cleanInspList([...u.keys()]).sort(sortUnits); b.fromInsp = true; } });
        }
        r.complex = c.filter(b => b.units.length);
        r.complexEmpty = c.length <= 80 ? c.filter(b => !b.units.length && b.num).slice(0, 30) : [];
      }).catch(e => r.errors.push('Complejo: ' + e.message)));
    }
    if (r.md) sub.push(mdParcelShape(r.md.main.ACCTID).then(x => { r.parcel = x; }).catch(() => {}));
    if (jur === 'MONT' && bNum) sub.push(mcInspections([{ num: bNum, key: streetKey(bStreet), raw: bStreet }]).then(m => { r.insp = m.get(bNum + ' ' + streetKey(bStreet)) || null; if (r.insp?.size) r.sources.push('Unidades inspeccionadas: DHCA Montgomery (datos abiertos)'); }).catch(e => r.errors.push('Inspecciones: ' + e.message)));
    if (jur === 'MONT' && r.md) {
      sub.push(mcOwners(r.md).then(o => { r.mc = o; if (o.main || o.units.length) r.sources.push('Dueño: MC Atlas (Montgomery Planning)'); }).catch(e => r.errors.push('Dueño MC Atlas: ' + e.message)));
      sub.push(dhcaRental(r.md, p, gProp).then(d => { r.dhca = d; if (d) r.sources.push('Renta con licencia: DHCA Montgomery'); }).catch(() => {}));
    }
    if (r.fips === '24033' || jur === 'PRIN') {
      sub.push(pgOwners(gProp, p, r.md).then(x => { r.pg = x; if (x?.length) r.sources.push("Dueño: Prince George's County GIS"); }).catch(e => r.errors.push('Dueño PG: ' + e.message)));
    }
    await Promise.all(sub);
    // Verificación cruzada de cada apartamento (911 + inspecciones + Esri). Los condominios ya traen su lista oficial con dueños.
    const condoish = (r.md?.siblings || []).filter(a => a.STRTUNT).length > 1 || (r.mc?.units?.length || 0) > 1 || (r.pg || []).filter(a => a.UNIT || a.CONDO_UNIT_NUMBER).length > 1;
    const multi = r.addrUnits?.length > 1 || r.insp?.size > 1 || r.md?.main?.RESITYP === 'AP' || (r.md?.main?.BLDG_UNITS || 0) > 1;
    if (!condoish && multi && bNum && bStreet) {
      r.bAddr = `${bNum} ${String(bStreet).toUpperCase()}`;
      const mm = r.md?.main; const expected = mm && String(mm.ADDRESS || '').startsWith(bNum + ' ') && mm.BLDG_UNITS > 1 ? mm.BLDG_UNITS : null;
      r.recon = await verifyBuilding({ addrLine: r.bAddr, cityZip: cityZipOf(r), s911: r.addrUnits || [], insp: r.insp ? [...r.insp.keys()] : [], ctx: { expected } }).catch(e => { r.errors.push('Verificación por apartamento: ' + e.message); return null; });
      if (r.recon?.esriFound) r.sources.push('Verificación por apartamento: Esri World Geocoder');
    }
    // Cada edificio del complejo pasa por la misma verificación
    if ((r.complex?.length || r.complexEmpty?.length) && !condoish && !window.__noCx) {
      const cz = cityZipOf(r);
      const self = bNum + ' ' + streetKey(bStreet);
      r.complexFound = [];
      const disc = (r.complexEmpty || []).filter(b => (b.num + ' ' + b.key) !== self).map(async b => {
        const v = await verifyBuilding({ addrLine: b.addr, cityZip: cz, low: true, discover: true }).catch(() => null);
        const keep = v?.units.filter(u => u.status !== 'dud') || [];
        if (keep.length >= 2) { b.recon = v.units; b.units = keep.map(u => u.id); b.doubtful = v.units.filter(u => u.status === 'dud'); b.fromEsri = true; r.complexFound.push(b); }
      });
      r.complexVerify = Promise.all([...disc, ...(r.complex || []).map(async b => {
        const v = await verifyBuilding({ addrLine: b.addr, cityZip: cz, s911: b.fromInsp ? [] : b.units, insp: b.fromInsp ? b.units : [], low: true }).catch(() => null);
        if (!v) return;
        b.recon = v.units; b.units = v.units.filter(u => u.status !== 'dud').map(u => u.id); b.doubtful = v.units.filter(u => u.status === 'dud');
        b.confN = v.units.filter(u => u.status === 'conf').length;
      })]).then(() => { r.complexDone = true; });
    }
  } else if (st === '11') {
    tasks.blk = blockHispanic(r.geo).catch(() => null);
    try { r.dc = await dcProperty(r.geo, p); if (r.dc?.length) r.sources.push('Catastro y dueño: DC Office of Tax and Revenue'); }
    catch (e) { r.errors.push('Catastro DC: ' + e.message); }
    r.dcU = await dcUnits(p).catch(e => { r.errors.push('Unidades DC: ' + e.message); return null; });
    if (r.dcU?.units.length) r.sources.push('Numeración: Master Address Repository de DC (unidades residenciales)');
    const ssl = r.dc?.find(a => !a.UNITNUMBER)?.SSL || r.dc?.[0]?.SSL;
    if (ssl) r.parcel = await dcParcelShape(ssl).catch(() => null);
  } else if (r.fips === '51059') {
    try { r.ffx = await fairfaxParcel(r.geo); if (r.ffx) r.sources.push('Parcela: Fairfax County GIS'); }
    catch (e) { r.errors.push('Fairfax: ' + e.message); }
  }
  if (!tasks.blk) tasks.blk = blockHispanic(r.geo).catch(() => null);
  r.osm = await tasks.osm; r.lang = await tasks.lang; r.bg20 = await tasks.bg20; await tasks.surn; r.blk = await tasks.blk;
  // El idioma se mide en el grupo de bloques donde está el edificio (puede no ser el del punto del geocodificador)
  const bgB = r.blk?.own && r.blk.geoid ? r.blk.geoid.slice(0, 12) : null;
  if (bgB && bgB !== r.geo.bg) { r.lang = await language(bgB).catch(() => r.lang); r.bg20 = await bgHispanic2020(bgB).catch(() => r.bg20); }
  if (r.blk) r.sources.push('Población hispana por manzana: Censo 2020');
  if (r.osm?.building) r.sources.push('Edificio: OpenStreetMap');
  if (r.lang) r.sources.push('Idioma: Censo ACS ' + (r.lang.release || ''));
  summarize(r);
  return r;
}

function summarize(r) {
  const s = { type: null, owner: null, ownerMail: null, ownerLives: null, unitCount: null, units: [], stories: null, access: null, accessWhy: '', key: null, address: r.geo.matched };
  const p = r.parsed;
  if (r.md) {
    const m = r.md.main;
    s.address = [m.ADDRESS, m.CITY, 'MD', m.ZIPCODE].filter(Boolean).join(', ');
    s.type = RESITYP[m.RESITYP] || m.DESCLU || '—';
    const sib = r.md.siblings;
    const withUnit = sib.filter(a => a.STRTUNT);
    if (withUnit.length > 1 || m.RESITYP === 'CN') {
      s.units = withUnit.filter(a => isDwelling(normUnit(a.STRTUNT))).map(a => ({ id: normUnit(a.STRTUNT), ownerLives: a.OOI === 'H', mail: [a.OWNADD1, a.OWNCITY].filter(Boolean).join(', '), acct: a.ACCTID }));
      s.unitCount = s.units.length || null;
      s.type = RESITYP.CN;
    } else {
      s.unitCount = m.BLDG_UNITS || null;
    }
    s.stories = m.BLDG_STORY || null;
    s.ownerMail = [m.OWNADD1, m.OWNADD2, [m.OWNCITY, m.OWNSTATE, m.OWNERZIP].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    s.ownerLives = m.OOI === 'H' ? true : (m.OOI === 'N' ? false : null);
    s.sdat = sdatInfo(m);
    if (m.TRADATE && /^\d{8}$/.test(String(m.TRADATE))) s.saleDate = String(m.TRADATE);
    if (m.CONSIDR1 > 0) s.salePrice = m.CONSIDR1;
    s.key = 'MD' + m.ACCTID;
    if (s.units.length) s.key = 'MDB' + m.JURSCODE + m.STRTNUM + m.STRTNAM;

    // El edificio buscado está dentro de un complejo con otra dirección de cuenta
    if (p.house && m.STRTNUM !== p.house) {
      s.parcelAddress = [m.ADDRESS, m.CITY].filter(Boolean).join(', ');
      s.address = r.geo.matched;
      if (!/,/.test(s.address || '') && m.CITY) s.address += ', ' + m.CITY + ', MD';
      s.key = 'MDA' + (m.JURSCODE || '') + p.house + p.streetKey;
    }
    // Dueño en Montgomery (MC Atlas)
    if (r.mc?.main) {
      const o = r.mc.main;
      s.owner = [o.OWNERS_NAME, o.OWNERS_NAME2].filter(Boolean).join(' / ');
      if (o.OWNERS_OCCUPANCY === 'H') s.ownerLives = true; else if (o.OWNERS_OCCUPANCY === 'N') s.ownerLives = false;
      if (!s.stories && o.NO_STORIES) s.stories = o.NO_STORIES;
      // Dirección postal y venta del mismo registro del condado (se actualiza a diario), no de la copia estatal
      const mail = [o.OWNERS_ADDR1, o.OWNERS_ADDR2, [o.OWNERS_CITY, o.OWNERS_STATE, o.OWNERS_ZIP].filter(Boolean).join(' ')].filter(x => x && x.trim()).join(', ');
      if (mail) s.ownerMail = mail;
      if (o.TRANSFER_DATE) s.saleDate = new Date(o.TRANSFER_DATE).toISOString().slice(0, 10).replace(/-/g, '');
      if (o.SALES_PRICE > 0) s.salePrice = o.SALES_PRICE;
      if (o.LOAD_DATE) s.ownerAsOf = o.LOAD_DATE;
      s.ownerSrc = 'Montgomery County (MC Atlas, datos SDAT)';
    }
    if (r.mc?.units?.length) {
      const map = new Map(s.units.map(u => [u.id, u]));
      // Misma unidad = misma cuenta de impuestos (el condado escribe "21-101" y el estado "UNIT 101")
      const byAcct = new Map(s.units.filter(u => u.acct).map(u => [String(u.acct).slice(4), u]));
      r.mc.units.forEach(a => {
        let u = byAcct.get(String(a.TAX_NO));
        let id = u?.id || normUnit(a.CONDO_UNIT_NO).replace(new RegExp('^' + m.STRTNUM + '-(?=.)'), '');
        if (!isDwelling(id)) return;
        u = u || map.get(id) || { id };
        u.owner = [a.OWNERS_NAME, a.OWNERS_NAME2].filter(Boolean).join(' / ');
        if (a.OWNERS_OCCUPANCY === 'H') u.ownerLives = true; else if (a.OWNERS_OCCUPANCY === 'N') u.ownerLives = false;
        map.set(id, u);
      });
      s.units = [...map.values()];
    }
    // Numeración de la dirección del edificio (base de direcciones del 911)
    if (r.addrUnits?.length && s.units.length < 2) {
      s.units = r.addrUnits.map(id => ({ id }));
      s.unitsFrom911 = true;
      s.unitCount = s.units.length;
    }
    // Inspecciones de vivienda: confirman unidades; solo agregan si no hay lista oficial
    if (r.insp?.size) {
      const ins = [...r.insp.keys()];
      if (s.units.length >= 2) {
        const have = new Set(s.units.map(u => u.id));
        s.units.forEach(u => { if (r.insp.has(u.id)) u.insp = true; });
        const extra = ins.filter(id => !have.has(id));
        // Muchas unidades extra = la inspección registró todo el complejo bajo esta dirección: no se agregan
        if (extra.length) s.inspIgnored = extra.length;
      } else if (ins.length >= 2) {
        const keep = cleanInspList(ins);
        s.inspDropped = ins.filter(id => !keep.includes(id));
        s.units = keep.map(id => ({ id, insp: true }));
        s.unitsFromInsp = true;
        // Si es más grande que la licencia de renta de toda la comunidad, no es fiable
        if (r.dhca?.UNITSCOUNT && ins.length > r.dhca.UNITSCOUNT * 1.05) { s.units = []; s.unitsFromInsp = false; s.inspIgnored = ins.length; }
      }
    }
    if (r.recon?.units.length && !s.units.some(u => u.owner)) {
      const keep = r.recon.units.filter(u => u.status !== 'dud');
      if (keep.length >= 2 || !s.units.length) {
        s.units = keep.map(u => ({ id: u.id, status: u.status, src: u.src, why: u.why, odd: u.odd, insp: u.src.includes('insp') }));
        s.doubtful = r.recon.units.filter(u => u.status === 'dud');
        s.unitsVerified = true; s.unitsFrom911 = false; s.unitsFromInsp = false; s.inspDropped = null; s.inspIgnored = null;
        s.unitCount = s.units.length;
        s.confN = s.units.filter(u => u.status === 'conf').length; s.probN = s.units.length - s.confN;
        s.onlyEsri = r.recon.onlyEsri; s.coverage = r.recon.coverage;
        const tot = r.dhca?.STREETADDRESS && streetKey(r.dhca.STREETADDRESS).startsWith(String(r.parsed.house)) ? +r.dhca.UNITSCOUNT : null;
        const taxN = r.md?.main && String(r.md.main.ADDRESS || '').startsWith(String(r.parsed.house) + ' ') ? r.md.main.BLDG_UNITS : null;
        s.taxMatch = taxN > 1 && s.units.length === taxN ? taxN : null;
        // (El total de la licencia de renta suele ser de toda la comunidad, por eso no se usa aquí)
        s.partial = !s.taxMatch && s.onlyEsri && (!s.coverage || s.coverage.ratio < 0.8) ? true : false;
      }
    }
    if (s.unitsFromInsp) fillFloorGaps(s, r);
    if (s.units.length > 1 && (!s.unitCount || s.parcelAddress || s.units.some(u => u.owner) || s.unitsFromInsp)) s.unitCount = s.units.filter(u => !u.inferred).length + s.units.filter(u => u.inferred).length;
    if (s.parcelAddress && !s.units.length) s.unitCount = null; // el total de la cuenta es del complejo entero
    if (r.complex?.length) {
      const self = String(p.house || m.STRTNUM) + ' ' + (p.streetKey || m.STRTNAM);
      s.complex = r.complex.filter(b => !streetKey(b.addr).includes(streetKey(self)) && !b.addr.startsWith(String(p.house || m.STRTNUM) + ' '));
      s.complexUnits = m.BLDG_UNITS || null;
    }
    if (r.dhca) s.rental = r.dhca;
  }
  if (r.pg?.length) {
    const num = r.md?.main?.STRTNUM || p.house;
    const byUnit = r.pg.filter(a => a.UNIT || a.CONDO_UNIT_NUMBER);
    const acct = r.md?.main?.ACCTID ? String(r.md.main.ACCTID).slice(4) : null;
    const first = (acct && r.pg.find(a => a.ACCOUNT === acct)) || r.pg.find(a => !(a.UNIT || a.CONDO_UNIT_NUMBER)) || r.pg[0];
    if (first.TRANSFER_DATE && /^\d{8}$/.test(first.TRANSFER_DATE)) s.saleDate = first.TRANSFER_DATE;
    if (first.SALES_PRICE > 0) s.salePrice = first.SALES_PRICE;
    s.ownerSrc = "Prince George's County (datos SDAT)";
    s.owner = [first.OWNER_NAME, first.ICO_NAME ? 'c/o ' + first.ICO_NAME : ''].filter(Boolean).join(' ');
    if (s.ownerLives == null && first.MAIL_STREET) s.ownerLives = String(first.MAIL_STREET).toUpperCase().startsWith(String(+first.HOUSE_NUMBER) + ' ');
    // El registro del condado es más reciente que la copia estatal (MD iMAP): su dirección postal manda
    const pgMail = [first.MAIL_STREET, first.MAIL_CITY, first.MAIL_STATE, first.MAIL_ZIP5].filter(Boolean).join(', ');
    if (pgMail) s.ownerMail = pgMail;
    if (s.saleDate && r.md?.main?.TRADATE && s.saleDate !== String(r.md.main.TRADATE) && first.MAIL_STREET)
      s.ownerLives = String(first.MAIL_STREET).toUpperCase().startsWith(String(+first.HOUSE_NUMBER) + ' ');
    if (!s.unitCount && first.DWELLING_UNITS) s.unitCount = first.DWELLING_UNITS;
    if (byUnit.length > 1) {
      const map = new Map(s.units.map(u => [u.id, u]));
      byUnit.forEach(a => {
        const byA = s.units.find(x => x.acct && String(x.acct).slice(4) === a.ACCOUNT);
        const id = byA?.id || normUnit(a.UNIT || a.CONDO_UNIT_NUMBER); if (!isDwelling(id)) return;
        // PG a veces trae el número cortado ("2-B 20" para 201…204): si el mismo número sale en varias cuentas, no es una unidad real
        if (!byA && byUnit.filter(b => normUnit(b.UNIT || b.CONDO_UNIT_NUMBER) === id).length > 1) return;
        const u = byA || map.get(id) || { id }; u.owner = a.OWNER_NAME;
        if (u.ownerLives == null && a.MAIL_STREET) u.ownerLives = String(a.MAIL_STREET).toUpperCase().startsWith(String(+a.HOUSE_NUMBER) + ' ');
        map.set(id, u);
      });
      s.units = [...map.values()];
      s.unitCount = s.units.length;
    }
    if (p.unit) { const u = s.units.find(x => x.id === normUnit(p.unit)); if (u?.owner) s.owner = u.owner; }
  }
  if (r.dc?.length) {
    const recs = r.dc;
    const first = recs.find(a => !a.UNITNUMBER) || recs[0];
    { const pa = String(first.PREMISEADD || r.geo.matched || ''); const zip = (pa.match(/\b(\d{5})\b\s*$/) || [])[1];
      s.address = pa.replace(/\s+WASHINGTON\s+DC\b.*$/i, '').replace(/,\s*WASHINGTON.*$/i, '') + ', Washington, DC' + (zip ? ' ' + zip : ''); }
    s.type = first.PROPTYPE || first.USECODE || '—';
    s.owner = [first.OWNERNAME, first.CAREOFNAME ? 'c/o ' + first.CAREOFNAME : ''].filter(Boolean).join(' ');
    s.ownerMail = [first.ADDRESS1, first.CITYSTZIP].filter(Boolean).join(', ');
    s.ownerLives = first.HSTDCODE ? first.HSTDCODE !== '0' && first.HSTDCODE !== 'N' : null;
    const units = recs.filter(a => a.UNITNUMBER && isDwelling(normUnit(a.UNITNUMBER)));
    if (units.length) { s.units = units.map(a => ({ id: normUnit(a.UNITNUMBER), owner: a.OWNERNAME, ownerLives: a.HSTDCODE && a.HSTDCODE !== '0' })); s.unitCount = s.units.length; }
    else if (first.COOPUNITS) s.unitCount = first.COOPUNITS;
    if (r.dcU?.units.length > 1) {
      const map = new Map(s.units.map(u => [u.id, u]));
      r.dcU.units.forEach(id => { if (!map.has(id)) map.set(id, { id }); });
      s.units = [...map.values()]; s.unitCount = s.units.length; s.unitsFromDC = true;
    }
    s.key = 'DC' + first.SSL;
    if (p.unit) { const u = s.units.find(x => x.id === normUnit(p.unit)); if (u?.owner) s.owner = u.owner; }
  }
  if (!r.dc?.length && r.dcU?.units.length > 1) { s.units = r.dcU.units.map(id => ({ id })); s.unitCount = s.units.length; s.unitsFromDC = true; s.address = titleCase(r.dcU.addr) + ', Washington, DC'; }
  if (!r.md && r.addrUnits?.length > 1 && s.units.length < 2) { s.units = r.addrUnits.map(id => ({ id })); s.unitsFrom911 = true; s.unitCount = s.units.length; }
  if (r.ffx) { s.key = 'FFX' + r.ffx.PIN; s.type = s.type || (r.ffx.PARCEL_TYPE === 'C' || /condo/i.test(r.ffx.PARCEL_TYPE || '') ? 'Condominio' : null); s.ffxPin = r.ffx.PIN; }

  // OSM complementa
  const o = r.osm;
  if (o) {
    if (!s.stories && o.levels) s.stories = o.levels;
    if (!s.unitCount && o.flats) s.unitCount = o.flats;
    if (!s.units.length && o.units.length > 1) { s.units = [...new Set(o.units)].sort(sortUnits).map(id => ({ id: normUnit(id) })); }
    if (!s.type && o.building?.building) s.type = ({ house: 'Casa', detached: 'Casa', apartments: 'Edificio de apartamentos', residential: 'Residencial', terrace: 'Townhouses', semidetached_house: 'Casa dúplex' })[o.building.building] || 'Edificio (' + o.building.building + ')';
  }
  s.units.sort((a, b) => sortUnits(a.id, b.id));
  // Pisos deducidos de la numeración (101–304 → 3 pisos) cuando no hay dato
  if (!s.stories && s.units.length > 2) {
    const fl = s.units.map(u => /^\d{3,4}$/.test(u.id) ? Math.floor(+u.id / 100) : null).filter(x => x != null && x > 0 && x < 60);
    if (fl.length >= s.units.length * 0.6) s.stories = Math.max(...fl);
  }
  if (!s.key) s.key = 'G' + (s.address || r.input).toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Acceso / llave
  const multi = (s.unitCount || 0) > 1 || s.units.length > 1 || /apartamento|condominio|apartments/i.test(s.type || '');
  const lockTags = (o?.entrances || []).filter(t => /private|no|residents|key|permit/.test((t.access || '') + (t.locked || '') + (t.door || '')) || t.locked === 'yes');
  if (!multi) { s.access = 'Puerta directa'; s.accessWhy = 'Casa o townhouse: cada vivienda tiene su propia puerta.'; s.accessLevel = 'ok'; }
  else if (lockTags.length) { s.access = 'Con llave / acceso restringido'; s.accessWhy = 'OpenStreetMap marca la entrada como privada o con llave.'; s.accessLevel = 'bad'; }
  else {
    const floors = s.stories || o?.levels || 0, n = s.unitCount || s.units.length || 0;
    if (floors >= 5 || n >= 40) { s.access = 'Probablemente con llave'; s.accessWhy = `Estimación: edificio grande (${floors ? floors + ' pisos' : ''}${floors && n ? ', ' : ''}${n ? n + ' unidades' : ''}) suele tener puerta principal con llave o intercomunicador.`; s.accessLevel = 'warn'; }
    else if (n && n <= 12 && floors && floors <= 3) { s.access = 'Posiblemente con llave'; s.accessWhy = 'Estimación: edificio pequeño estilo jardín; algunos tienen puerta de escalera con llave, otros no.'; s.accessLevel = 'warn'; }
    else { s.access = 'Desconocido'; s.accessWhy = 'No hay datos públicos sobre la puerta. Márcalo en tus notas al verificarlo.'; s.accessLevel = ''; }
  }
  if (o?.gated) s.accessWhy += ' Hay una reja o portón privado cerca (OpenStreetMap).';
  const note = loadNote(s.key);
  if (note?.acceso) { s.access = note.acceso; s.accessWhy = 'Confirmado por ti en tus notas.'; s.accessLevel = /llave|intercom|portero|cerrad/i.test(note.acceso) ? 'bad' : 'ok'; }

  const ownersN = s.units.filter(u => u.owner).length;
  if (ownersN > 1) {
    const mine = p.unit ? s.units.find(u => u.id === normUnit(p.unit)) : null;
    if (mine?.owner) { s.owner = mine.owner; s.ownerLives = mine.ownerLives ?? null; }
    else { s.owner = null; s.condoOwners = ownersN; s.ownerLives = null; }
  }
  // Idioma: probabilidad de que un hogar del edificio hable español
  const L = r.lang?.best;
  if (L) { s.langPct = L.pct; s.langLimPct = L.pctLim; s.langLevel = L.level; }
  s.esBuilding = buildingSpanish(r);
  const n = s.unitCount || s.units.length || (multi ? null : 1);
  if (n && s.esBuilding) s.langEstUnits = Math.round(n * s.esBuilding.p);
  // Por unidad: apellido del dueño si vive ahí; si no, la probabilidad del edificio
  // Un apartamento solo se colorea si hay un dato de ESE hogar (apellido del dueño que vive ahí).
  // Si no, queda "sin dato": un vecindario poco hispano no quiere decir que ese hogar no hable español.
  s.units.forEach(u => {
    u.esScore = u.owner ? hispanicScore(u.owner) : null;
    const own = u.esScore != null && u.ownerLives !== false;
    u.pBld = s.esBuilding?.p ?? null;
    u.p = own ? unitSpanishP(u.esScore, u.ownerLives ?? null, s.esBuilding?.p) : null;
    u.es = own ? probLabel(u.p) : { txt: 'Sin dato de este hogar', cls: 'na' };
    u.esWhy = own ? 'apellido del dueño que vive ahí + manzana' : 'no hay dato público de quién vive aquí; cualquier hogar puede hablar español';
  });
  // Probabilidad de que al menos un hogar del edificio hable español
  const pb = s.esBuilding?.p;
  if (n > 1 && pb != null) {
    const ps = s.units.length ? s.units.map(u => u.p ?? pb) : Array(n).fill(pb);
    s.esAtLeastOne = 1 - ps.reduce((a, x) => a * (1 - x), 1);
  }
  if (s.owner) { s.ownerEsScore = hispanicScore(s.owner); s.ownerP = unitSpanishP(s.ownerEsScore, s.ownerLives, s.esBuilding?.p); s.ownerEs = probLabel(s.ownerP); }
  if (n && s.units.length) s.langEstUnits = Math.round(s.units.reduce((a, u) => a + (u.p ?? u.pBld ?? 0), 0));
  groupFloors(s);
  r.s = s;
  r.status = (r.md || r.dc?.length || r.pg?.length || r.ffx) ? 'ok' : (r.osm?.building ? 'parcial' : 'parcial');
}

// Rellena SOLO números de piso que faltan (p. ej. 203 si hay 201, 202, 204 y los otros pisos tienen 203).
// Nunca agrega unidades con letra ni de sótano: esas solo salen si una fuente oficial las trae.
function fillFloorGaps(s, r) {
  const num = s.units.filter(u => /^\d{3,4}$/.test(u.id)).map(u => +u.id);
  if (num.length < 4 || num.length < s.units.length * 0.7) return;
  const floors = [...new Set(num.map(n => Math.floor(n / 100)))].sort((a, b) => a - b);
  const pos = [...new Set(num.map(n => n % 100))].sort((a, b) => a - b);
  const have = new Set(num), miss = [];
  const contiguous = floors.length >= 2 && floors[floors.length - 1] - floors[0] + 1 === floors.length;
  floors.forEach(f => pos.forEach(q => { const id = f * 100 + q; if (!have.has(id)) miss.push(id); }));
  const grid = floors.length * pos.length;
  // Torre: la cuadrícula completa (pisos × 1..máx) cuadra con el total registrado del edificio → se completa como "probable"
  const exp = expectedUnits(s, r);
  const lo = floors[0], hi = floors[floors.length - 1];
  if (exp && hi - lo >= 2 && hi - lo <= 40) {
    const allFloors = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    const maxPos = Math.max(...num.map(n => n % 100)), minPos = Math.min(...num.map(n => n % 100)) === 0 ? 0 : 1;
    const others = s.units.length - num.length;
    const full = allFloors.length * (maxPos - minPos + 1) + others;
    if (maxPos <= 40 && Math.abs(full - exp) <= Math.max(1, exp * 0.02) && num.length >= full * 0.2) {
      const add = [];
      allFloors.forEach(f => { for (let q = minPos; q <= maxPos; q++) { const id = f * 100 + q; if (!have.has(id)) add.push(id); } });
      add.forEach(id => s.units.push({ id: String(id), inferred: true }));
      s.units.sort((a, b) => sortUnits(a.id, b.id)); s.inferredN = add.length; s.gridMatch = exp;
      return;
    }
  }
  if (!contiguous) return; // pisos con huecos: no se adivina
  if (!miss.length || num.length / grid < 0.6 || miss.length > Math.max(2, grid * 0.25)) return;
  // Cada posición debe repetirse en al menos 2 pisos para considerarla patrón
  const ok = q => num.filter(n => n % 100 === q).length >= 2;
  const lic = r.dhca?.UNITSCOUNT;
  const add = miss.filter(id => ok(id % 100));
  if (lic && s.units.length + add.length > lic) return;
  add.forEach(id => s.units.push({ id: String(id), inferred: true }));
  s.units.sort((a, b) => sortUnits(a.id, b.id));
  s.inferredN = add.length;
}
// Quita errores de captura: números de piso cuya posición se sale del patrón (p. ej. 192 entre 101–404)
function cleanInspList(ins) {
  const fc = ins.filter(id => /^\d{3,4}$/.test(id));
  if (fc.length < 6 || fc.length < ins.length * 0.7) return ins;
  const posCount = new Map(); fc.forEach(id => { const q = +id % 100; posCount.set(q, (posCount.get(q) || 0) + 1); });
  const maxShared = Math.max(0, ...[...posCount].filter(([, c]) => c >= 2).map(([q]) => q));
  if (!maxShared) return ins;
  return ins.filter(id => !/^\d{3,4}$/.test(id) || posCount.get(+id % 100) >= 2 || +id % 100 <= maxShared * 2 + 2);
}
// Total de unidades registrado SOLO para este edificio (no para todo el complejo)
function expectedUnits(s, r) {
  const m = r.md?.main, p = r.parsed;
  const sameAddr = m && (!p.house || m.STRTNUM === p.house);
  const d = r.dhca;
  if (d?.UNITSCOUNT && !d._near && p.house && String(d.STREETADDRESS || '').replace(/\u00a0/g, ' ').trim().startsWith(p.house + ' ') && sameAddr) return d.UNITSCOUNT;
  if (sameAddr && m.BLDG_UNITS > 4 && !r.complex?.length) return m.BLDG_UNITS;
  return null;
}
function groupFloors(s) {
  const coded = s.units.filter(u => /^\d{3,4}$/.test(u.id));
  const floorCoded = coded.length >= 3 && coded.length >= s.units.length * 0.6;
  const g = new Map();
  s.units.forEach(u => {
    let k;
    if (floorCoded && /^\d{3,4}$/.test(u.id)) k = 'Piso ' + Math.floor(+u.id / 100);
    else if (floorCoded) k = 'Nivel bajo / sótano';
    else k = 'Unidades';
    if (!g.has(k)) g.set(k, []); g.get(k).push(u);
  });
  const order = k => k.startsWith('Piso') ? -parseInt(k.slice(5)) : (k.startsWith('Nivel') ? 1000 : 0);
  s.floors = [...g.entries()].sort((a, b) => order(a[0]) - order(b[0]));
}
function buildingSpanish(r) {
  const L = r.lang?.best, b = r.blk, BG = r.lang?.bg, TR = r.lang?.tract, b20 = r.bg20;
  // 1) Proporción hogares-que-hablan-español / población-hispana del vecindario (ACS reciente)
  let k = (L && L.hispPop) ? L.pct / L.hispPop : 0.75;
  k = Math.min(1.1, Math.max(0.45, k || 0.75));
  // 2) Cambio de la población hispana desde 2020 en el grupo de bloques (ACS reciente vs Censo 2020), con prudencia
  let trend = 1;
  // Solo si el cambio es mayor que el margen de error de la encuesta (90%); si no, es ruido
  const signif = BG?.hispMoe != null && Math.abs(BG.hispPop - (b20?.pct ?? 0)) > BG.hispMoe;
  if (b20?.pop >= 300 && BG?.hispPop != null && b20.pct > 0.02 && signif) trend = Math.min(1.3, Math.max(0.8, Math.sqrt(BG.hispPop / b20.pct)));
  const cmp = [];
  if (b) cmp.push({ k: b.own ? 'Manzana del edificio · Censo 2020' : 'Manzanas alrededor · Censo 2020', v: b.pct, note: `población hispana (${b.pop} personas)` });
  if (b20) cmp.push({ k: 'Grupo de bloques · Censo 2020', v: b20.pct, note: 'población hispana' });
  if (BG?.hispPop != null) cmp.push({ k: `Grupo de bloques · ${r.lang.release || 'ACS'}`, v: BG.hispPop, note: `población hispana (±${Math.round((BG.hispMoe || 0) * 100)} pts)${b20 && !signif ? ' · el cambio desde 2020 está dentro del margen de error, no se aplica' : ''}` });
  if (BG) cmp.push({ k: `Grupo de bloques · ${r.lang.release || 'ACS'}`, v: BG.pct, note: `hogares que hablan español (±${Math.round((BG.moe || 0) / (BG.total || 1) * 100)} pts)` });
  if (TR) cmp.push({ k: `Sector censal · ${r.lang.release || 'ACS'}`, v: TR.pct, note: 'hogares que hablan español' });
  if (b) {
    const p = Math.min(0.95, b.pct * trend * k);
    // Rango: lo que darían las otras fuentes por separado
    const alts = [p, b.pct * k, BG?.pct, TR?.pct].filter(x => x != null);
    return { p, src: 'manzana', hisp: b.pct, pop: b.pop, k, trend, cmp, lo: Math.min(...alts), hi: Math.min(0.95, Math.max(...alts)) };
  }
  if (L) return { p: L.pct, src: 'vecindario', cmp, lo: Math.min(L.pct, TR?.pct ?? L.pct), hi: Math.max(L.pct, TR?.pct ?? L.pct) };
  return null;
}
function unitSpanishP(score, lives, pb) {
  if (score != null && lives !== false) return Math.min(0.97, 0.8 * score / 100 + 0.2 * (pb ?? 0.15));
  return pb ?? null;
}
function probLabel(p) {
  if (p == null) return { txt: 'Sin dato', cls: 'na' };
  if (p >= 0.6) return { txt: 'Muy probable', cls: 'es' };
  if (p >= 0.35) return { txt: 'Probable', cls: 'prob' };
  if (p >= 0.15) return { txt: 'Posible', cls: 'pos' };
  return { txt: 'Poco probable', cls: 'no' };
}

function sortUnits(a, b) {
  const da = /^\d/.test(String(a)), db = /^\d/.test(String(b));
  if (da !== db) return da ? -1 : 1; // números primero, luego letras (A5, T1…)
  const na = parseInt(String(a).replace(/\D/g, ''), 10), nb = parseInt(String(b).replace(/\D/g, ''), 10);
  if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
  return String(a).localeCompare(String(b), 'es', { numeric: true });
}

// ---------- Presentación ----------
const pct = x => x == null ? '—' : (x * 100).toFixed(0) + '%';

function complexSection(r) {
  const s = r.s; const list = [...(s.complex || []), ...(r.complexFound || []).filter(b => !(s.complex || []).includes(b))].filter(b => b.units.length >= 2).sort((a, b) => sortUnits(a.addr, b.addr));
  const pending = r.complexVerify && !r.complexDone;
  return list.length ? `<section class="cxsec"><h3>Otros edificios del complejo${s.rental?.COMMUNITYNAME ? ' · ' + esc(s.rental.COMMUNITYNAME) : ''}</h3>
    ${pending ? `<div class="hint"><span class="spin"></span>Verificando los apartamentos de ${list.length} edificios en las tres fuentes…</div>` : ''}<div class="cx">${list.map(b => {
      const rc = b.recon ? new Map(b.recon.map(u => [u.id, u])) : null;
      const chip = id => { const u = rc?.get(id); return `<span class="unit${u?.status === 'prob' ? ' u-prob' : ''}" title="${esc(u?.why || '')}">${esc(id)}${u?.status === 'conf' ? '<i class="ck">✓</i>' : ''}</span>`; };
      const nConf = rc ? b.units.filter(id => rc.get(id)?.status === 'conf').length : null;
      return `<details><summary><b>${esc(titleCase(b.addr))}</b> <span class="muted">${b.units.length} apartamentos${nConf != null ? ` · ${nConf} confirmados` : b.fromInsp ? ' (según inspecciones)' : ''}${b.fromEsri ? ' · solo base de Esri' : ''}${b.otherAcct ? ' · cuenta vecina del mismo dueño' : ''}</span></summary><div class="units">${b.units.map(chip).join('')}</div>${b.doubtful?.length ? `<div class="muted small">Dudosos, no incluidos: ${b.doubtful.map(u => esc(u.id)).join(', ')}</div>` : ''}</details>`;
    }).join('')}</div></section>` : '';
}
function renderResult(r) {
  if (r.status === 'fallo') return `<div class="card"><h2>${esc(r.input)}</h2><p class="err">${esc(r.errors.join(' '))}</p>
    <p class="hint">Revisa la ortografía, agrega ciudad y estado (MD, DC o VA) o el código postal.</p></div>`;
  const s = r.s, p = r.parsed;
  const note = loadNote(s.key) || {};
  let ownerHtml;
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fdate = d => { d = String(d || ''); return /^\d{8}$/.test(d) ? `${+d.slice(6)} ${MESES[+d.slice(4, 6) - 1]} ${d.slice(0, 4)}` : ''; };
  function saleHtml(s) {
    if (!s.saleDate && !s.ownerSrc) return '';
    const d = s.saleDate, days = d ? (Date.now() - Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6))) / 864e5 : null;
    const asOf = s.ownerAsOf ? fdate(new Date(s.ownerAsOf).toISOString().slice(0, 10).replace(/-/g, '')) : '';
    const recent = days != null && days < 120;
    return `<div>Última venta</div><div>${d ? `<b>${fdate(d)}</b>` : '—'}${s.salePrice > 100 ? ` · $${Math.round(s.salePrice).toLocaleString('en-US')}` : ''}
      ${recent ? ' <span class="pill warn">Venta reciente</span>' : ''}
      <div class="muted" style="font-size:12px">${s.ownerSrc ? 'Fuente: ' + esc(s.ownerSrc) : ''}${asOf ? ' · actualizado ' + asOf : ''}.
      ${recent ? ' Si en el buzón aparece otro nombre, puede ser el dueño anterior o el nuevo: las escrituras tardan 1–3 meses en llegar al registro.' : ' El registro cambia cuando se registra una venta; quien vive ahí puede ser inquilino.'}</div></div>`;
  }
  if (s.owner) ownerHtml = `<b>${esc(titleCase(s.owner))}</b>`;
  else if (s.condoOwners) ownerHtml = `<b>Condominio:</b> cada unidad tiene su propio dueño (${s.condoOwners} con nombre en la tabla de abajo)`;
  else if (r.md) {
    const c = s.sdat || {};
    ownerHtml = `<span class="muted">Maryland no publica el nombre en sus datos abiertos; está en la búsqueda oficial de SDAT.</span><br>
      <a href="https://sdat.dat.maryland.gov/RealProperty/Pages/default.aspx" target="_blank" rel="noopener">Abrir búsqueda SDAT</a> →
      County: <b>${esc(SDAT_COUNTY[c.county] || c.county)}</b> · "Property Account Identifier" · District <b>${esc(c.district)}</b> · Account <b>${esc(c.account)}</b>
      <button class="sec copy" data-copy="${esc(c.account)}" style="padding:3px 8px;font-size:12px">Copiar cuenta</button>`;
  } else if (r.ffx) ownerHtml = `<a href="https://icare.fairfaxcounty.gov/ffxcare/search/commonsearch.aspx?mode=parid" target="_blank" rel="noopener">Ver en Fairfax iCARE</a> · PIN <b>${esc(s.ffxPin)}</b>`;
  else if (r.fips === '51107') ownerHtml = `<a href="https://reparcelasmt.loudoun.gov/pt/search/commonsearch.aspx?mode=address" target="_blank" rel="noopener">Buscar en Loudoun Real Estate</a>`;
  else if (r.fips === '51013') ownerHtml = `<a href="https://propertysearch.arlingtonva.us/" target="_blank" rel="noopener">Buscar en Arlington Property Search</a>`;
  else ownerHtml = '<span class="muted">Fuera de los condados con datos de dueño configurados.</span>';

  const lives = s.ownerLives === true ? '<span class="pill ok">Vive aquí</span>' : s.ownerLives === false ? '<span class="pill">No vive aquí (renta o inversión)</span>' : '';
  const E = s.esBuilding;
  const nU = s.unitCount || s.units.length || 0;
  const isMulti = nU > 1;
  const esPill = x => x ? `<span class="pill es-${x.cls}">${esc(x.txt)}</span>` : '';

  // Tarjetas de resumen
  const tiles = [
    ['Tipo', esc(shortType(s.type)), ''],
    [isMulti ? 'Apartamentos' : 'Viviendas', nU ? `<b>${nU}</b>` : (s.parcelAddress ? '—' : '1'), s.stories ? `${s.stories} pisos` : ''],
    ['Español', E ? `<b>${pct(isMulti ? E.p : (s.ownerP ?? E.p))}</b>` : '—', isMulti ? [s.langEstUnits != null ? `≈ ${s.langEstUnits} de ${nU} hogares` : '', s.esAtLeastOne != null ? `${s.esAtLeastOne >= 0.99 ? 'casi seguro (>99%)' : pct(s.esAtLeastOne)} que al menos uno hable español` : ''].filter(Boolean).join(' · ') : esc((s.ownerEs || probLabel(E?.p)).txt)],
    ['Acceso', `<span class="acc ${s.accessLevel || ''}">${esc(s.access)}</span>`, ''],
  ].map(([k, v, sub]) => `<div class="tile"><div class="tk">${k}</div><div class="tv">${v}</div>${sub ? `<div class="ts">${sub}</div>` : ''}</div>`).join('');

  // Apartamentos por piso
  const anyOwner = s.units.some(u => u.owner);
  const aptTile = u => {
    const mine = p.unit && normUnit(p.unit) === u.id;
    const tip = [u.why ? u.why[0].toUpperCase() + u.why.slice(1) : '', u.why ? '' : u.inferred ? 'Probable por el patrón de los otros pisos (no confirmado)' : (s.unitsFrom911 ? 'Base oficial 911' : s.unitsFromDC ? 'MAR de DC' : s.unitsFromInsp ? 'Visto en inspecciones del condado' : 'Registro público'), u.insp && !s.unitsFromInsp ? 'confirmado en inspección' : '', u.owner ? 'Dueño: ' + titleCase(u.owner) : '', u.p != null ? `Español: ${pct(u.p)} (${u.esWhy})` : ''].filter(Boolean).join(' · ');
    const ck = u.status ? u.status === 'conf' : (u.insp && !u.inferred);
    return `<div class="apt es-${u.es?.cls || 'na'}${u.inferred || u.status === 'prob' ? ' inf' : ''}${u.odd ? ' odd' : ''}${mine ? ' mine' : ''}" title="${esc(tip)}">
      <div class="an">${esc(u.id)}${u.odd ? '<i class="oddm" title="Revisar">!</i>' : ''}${ck ? `<i class="ck" title="${esc(u.why || 'confirmado')}">✓</i>` : ''}</div>
      <div class="ap">${u.p != null ? pct(u.p) : '<span title="Sin dato de este hogar">?</span>'}</div>
      ${u.owner ? `<div class="ao">${esc(titleCase(u.owner).slice(0, 22))}${u.ownerLives ? ' · vive' : ''}</div>` : ''}
    </div>`;
  };
  const floorsHtml = (s.floors || []).map(([k, us]) => `<div class="floor"><div class="fl">${esc(k)}<small>${us.length}</small></div><div class="apts">${us.map(aptTile).join('')}</div></div>`).join('');
  const SRCN = { '911': '911', insp: 'inspecciones', esri: 'Esri' };
  const srcTxt = s.unitsVerified ? `Cada apartamento se comparó en tres fuentes públicas: la base de direcciones del 911 de Maryland, las inspecciones de vivienda del condado y la base de direcciones de Esri. ✓ = confirmado por 2 o más fuentes (${s.confN} de ${s.units.length})` + (s.probN ? `; borde punteado = una sola fuente, pero sigue la numeración del edificio (${s.probN})` : '') + (s.taxMatch ? `. El total (${s.taxMatch}) coincide exactamente con el registro de impuestos del edificio` : '')
    : s.unitsFrom911 ? 'Numeración oficial de la base de direcciones del 911 de Maryland' + (s.units.some(u => u.insp) ? '; ✓ = también aparece en inspecciones del condado' : '')
    : s.unitsFromDC ? 'Numeración oficial del Master Address Repository de DC'
    : s.unitsFromInsp ? 'Numeración tomada de las inspecciones de vivienda del condado (DHCA)' + (s.inferredN ? `. Las ${s.inferredN} con borde punteado son probables: ${s.gridMatch ? `la cuadrícula de pisos da exactamente el total registrado del edificio (${s.gridMatch})` : 'siguen el patrón de los otros pisos'}` : '') + '. Puede faltar alguna unidad que nunca se inspeccionó'
    : anyOwner ? 'Numeración y dueños de los registros de condominio (impuestos)' : 'Registro público';
  const unitsHtml = s.units.length ? `
    <div class="legend"><span class="lg-t">Español:</span><span><i class="dot es-es"></i>Muy probable</span><span><i class="dot es-prob"></i>Probable</span><span><i class="dot es-pos"></i>Posible</span><span><i class="dot es-no"></i>Poco probable</span><span><i class="dot es-na"></i>? sin dato de ese hogar</span>${s.unitsVerified ? '<span class="lg-t">· Apartamento:</span><span><b class="ckl">✓</b> confirmado</span>' : ''}${s.inferredN || s.probN ? '<span><i class="dot inf"></i>una fuente</span>' : ''}${s.units.some(u => u.odd) ? '<span><b class="oddm">!</b> registro oficial fuera del patrón: revísalo</span>' : ''}</div>
    ${floorsHtml}
    ${s.partial ? `<div class="warn">⚠ Lista incompleta: solo una fuente (Esri) tiene la numeración de este edificio${s.coverage ? ` (se encontraron ${s.coverage.have} de ${s.coverage.grid} posiciones posibles por piso)` : ''}. Puede haber apartamentos que no aparecen aquí.</div>` : ''}
    ${s.doubtful?.length ? `<details class="doubt"><summary>No incluidos por dudosos (${s.doubtful.length})</summary>${s.doubtful.map(u => `<div><b>${esc(u.id)}</b> <span class="muted">— ${esc(u.why)}</span></div>`).join('')}</details>` : ''}
    <div class="hint">${esc(srcTxt)}.${s.inspDropped?.length ? ` Se descartó ${s.inspDropped.join(', ')} porque no sigue la numeración del edificio (posible error de captura).` : ''}${s.inspIgnored ? ` Las inspecciones registran ${s.inspIgnored} unidades más bajo esta dirección, pero parecen ser de todo el complejo, así que no se agregaron.` : ''} El color de español solo aparece cuando hay un dato de ese hogar (el apellido del dueño que vive ahí). Los apartamentos con «?» no tienen dato público: el porcentaje del edificio es un promedio del vecindario, y cualquier hogar puede hablar español aunque los vecinos no lo hablen.</div>`
    : (nU > 1 ? `<p class="muted">Las fuentes públicas dan el total (${nU}) pero no la numeración de esta dirección.</p>` : '');
  const complexHtml = complexSection(r);
  const rentalHtml = s.rental ? `<div>Comunidad</div><div><b>${esc(s.rental.COMMUNITYNAME || '—')}</b> · ${esc(s.rental.UNITSCOUNT || '?')} unidades con licencia de renta${s.rental.RENTALOFFICEPHONENUMBER ? ` · Oficina: <a href="tel:${esc(s.rental.RENTALOFFICEPHONENUMBER)}">${esc(s.rental.RENTALOFFICEPHONENUMBER.replace(/(\d{3})(\d{3})(\d{4})/, '($1) $2-$3'))}</a>` : ''}</div>` : '';
  const langHtml = E ? `<div class="bar"><span style="width:${Math.min(100, E.p * 100).toFixed(0)}%"></span></div>
      <b>${pct(E.p)}</b> de probabilidad de que un hogar ${isMulti ? 'de este edificio' : 'en esta dirección'} hable español${E.src === 'manzana' ? ` · manzana: ${pct(E.hisp)} hispanos (${E.pop} personas, Censo 2020)` : ''}
      ${E.lo != null && E.hi - E.lo > 0.04 ? `<div class="muted" style="margin-top:4px">Rango según cada fuente por separado: ${pct(E.lo)} – ${pct(E.hi)}</div>` : ''}
      ${E.cmp?.length ? `<details class="cmp"><summary>Comparar fuentes</summary><table>${E.cmp.map(c => `<tr><td>${esc(c.k)}</td><td><b>${pct(c.v)}</b></td><td class="muted">${esc(c.note)}</td></tr>`).join('')}
        ${E.k ? `<tr><td colspan="3" class="muted">Cálculo: manzana ${pct(E.hisp)} hispanos${E.trend && Math.abs(E.trend - 1) > 0.01 ? ` × cambio desde 2020 ${E.trend.toFixed(2)}` : ''} × ${E.k.toFixed(2)} (de cada hispano del vecindario, cuántos hogares hablan español) = <b>${pct(E.p)}</b></td></tr>` : ''}</table></details>` : ''}
      <div class="hint">Vecindario: ${pct(s.langPct)} de los hogares hablan español en casa y ${pct(s.langLimPct)} con inglés limitado (Censo ACS, ${esc(s.langLevel || '')}). Es una estimación estadística; ningún registro público dice el idioma de cada inquilino.</div>` : '<span class="muted">Sin datos del Censo.</span>';

  return `<div class="card res" data-key="${esc(s.key)}">
    <div class="map" id="map-${esc(s.key.replace(/[^A-Za-z0-9]/g, ''))}"></div>
    <div class="head">
      <h2>${esc(titleCase(s.address))}</h2>
      <div class="muted">${esc(r.county)}${p.unit ? ' · Unidad buscada: <b>' + esc(p.unit) + '</b>' : ''}${s.rental?.COMMUNITYNAME ? ' · ' + esc(s.rental.COMMUNITYNAME) : ''}</div>
    </div>
    <div class="tiles">${tiles}</div>
    <section><h3>Dueño (registro de impuestos)</h3>
    <div class="kv">
      <div>Dueño</div><div>${ownerHtml} ${lives} ${!isMulti && s.ownerEs ? esPill(s.ownerEs) : ''}</div>
      <div>Correo del dueño</div><div>${esc(titleCase(s.ownerMail) || '—')}</div>
      ${saleHtml(s)}
      ${s.parcelAddress ? `<div>Cuenta</div><div>Parte de la propiedad <b>${esc(titleCase(s.parcelAddress))}</b>${s.complexUnits ? ` (${s.complexUnits} unidades en total)` : ''}</div>` : ''}
      ${rentalHtml}
    </div></section>
    ${unitsHtml ? `<section><h3>Apartamentos · ${s.units.length}${s.stories ? ' · ' + s.stories + ' pisos' : ''}</h3>${unitsHtml}</section>` : ''}
    ${complexHtml}
    <section><h3>Idioma (español)</h3>${langHtml}</section>
    <section><h3>Acceso</h3><div><span class="pill ${s.accessLevel || ''}">${esc(s.access)}</span> <span class="hint">${esc(s.accessWhy)}</span></div></section>
    <details class="notes"><summary>Mis notas</summary>
      <div class="row"><select class="n-acceso">
        ${['', 'Abierto (sin llave)', 'Con llave', 'Intercomunicador', 'Portero / recepción', 'Reja / comunidad cerrada'].map(o => `<option ${note.acceso === o ? 'selected' : ''} value="${esc(o)}">${o ? esc(o) : 'Acceso: sin confirmar'}</option>`).join('')}
      </select></div>
      <textarea class="n-text" placeholder="Notas (horarios, buzones, etc.)">${esc(note.notas || '')}</textarea>
    </details>
    <details class="src"><summary>Fuentes</summary>${esc(r.sources.join(' · '))}${r.errors.length ? `<br><span class="err">Avisos: ${esc(r.errors.join(' · '))}</span>` : ''}</details>
  </div>`;
}

function shortType(t) {
  if (!t) return '—';
  return t.replace(' (unidades con dueños individuales)', '').replace(' (unifamiliar)', '').replace('Edificio de apartamentos (renta)', 'Apartamentos (renta)');
}

// ---------- Mapa (Leaflet + imágenes satelitales de Esri / calles de OpenStreetMap) ----------
function drawMap(el, r) {
  if (!el) return;
  if (!window.L) { el.innerHTML = '<div class="hint" style="padding:12px">Mapa no disponible sin conexión.</div>'; return; }
  const pt = r.pt || r.geo;
  const map = L.map(el, { scrollWheelZoom: false, zoomControl: true, attributionControl: true }).setView([pt.lat, pt.lon], 18);
  (window.__maps = window.__maps || []).push(map);
  const sat = L.layerGroup([
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, attribution: 'Imágenes © Esri' }),
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19 }),
  ]).addTo(map);
  const calles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap' });
  L.control.layers({ 'Satélite': sat, 'Calles': calles }, null, { position: 'topright' }).addTo(map);
  let bounds = L.latLngBounds([[pt.lat, pt.lon]]);
  if (r.parcel?.length) {
    const pg = L.polygon(r.parcel, { color: '#ffd23f', weight: 2.5, fillColor: '#ffd23f', fillOpacity: 0.12 }).addTo(map).bindTooltip(r.s.parcelAddress ? 'Propiedad: ' + titleCase(r.s.parcelAddress) : 'Parcela');
    const pb = pg.getBounds();
    if (pt && distM({ lat: pb.getSouth(), lon: pb.getWest() }, { lat: pb.getNorth(), lon: pb.getEast() }) < 700) bounds = bounds.extend(pb);
  }
  (r.s.complex || []).forEach(b => {
    if (!b.pt) return;
    L.circleMarker([b.pt.lat, b.pt.lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#4f7cff', fillOpacity: 1 }).addTo(map)
      .bindTooltip(`${titleCase(b.addr)} · ${b.units.length} apts`);
  });
  const icon = L.divIcon({ className: 'pin', html: '<div></div>', iconSize: [26, 26], iconAnchor: [13, 26] });
  L.marker([pt.lat, pt.lon], { icon }).addTo(map).bindTooltip(titleCase(r.s.address), { direction: 'top', offset: [0, -24] });
  if (bounds.isValid() && bounds.getNorthEast().distanceTo(bounds.getSouthWest()) > 30) map.fitBounds(bounds.pad(0.15), { maxZoom: 19 });
  setTimeout(() => map.invalidateSize(), 50);
}

function wireCard(root, r) {
  const card = root.querySelector(`.card[data-key="${CSS.escape(r.s.key)}"]`);
  if (!card) return;
  const key = r.s.key;
  const get = () => loadNote(key) || { addr: r.s.address, unidades: {} };
  drawMap(card.querySelector('.map'), r);
  card.querySelector('.n-acceso')?.addEventListener('change', e => { const n = get(); n.acceso = e.target.value; n.addr = r.s.address; saveNote(key, n); });
  card.querySelector('.n-text')?.addEventListener('change', e => { const n = get(); n.notas = e.target.value; n.addr = r.s.address; saveNote(key, n); });
  card.querySelectorAll('.copy').forEach(b => b.addEventListener('click', () => navigator.clipboard?.writeText(b.dataset.copy).then(() => b.textContent = '¡Copiado!')));
  card.querySelector('.btn-add-units')?.addEventListener('click', () => {
    const txt = card.querySelector('.add-units').value;
    const ids = expandUnits(txt);
    if (!ids.length) return;
    const n = get(); n.extraUnits = [...new Set([...(n.extraUnits || []), ...ids])].sort(sortUnits); n.addr = r.s.address; saveNote(key, n);
    root.innerHTML = renderResult(r); wireCard(root, r);
  });
}

function expandUnits(txt) {
  const out = [];
  txt.split(/[,;\s]+/).filter(Boolean).forEach(t => {
    const m = t.match(/^([A-Za-z]*)(\d+)-\1?(\d+)$/);
    if (m && +m[3] >= +m[2] && +m[3] - +m[2] < 500) for (let i = +m[2]; i <= +m[3]; i++) out.push((m[1] + i).toUpperCase());
    else out.push(t.toUpperCase());
  });
  return out;
}

// ---------- Pestaña: una dirección ----------
$('#f-una').addEventListener('submit', async e => {
  e.preventDefault();
  const v = $('#addr').value.trim(); if (!v) return;
  showLookup(v);
});

async function showLookup(v, hint) {
  const box = $('#res-una');
  document.activeElement?.blur?.(); // cierra el teclado del teléfono para ver el resultado
  box.innerHTML = '<div class="card"><span class="spin"></span>Buscando en las fuentes públicas…</div>';
  try {
    const r = await lookup(v, hint);
    window.__last = r;
    box.innerHTML = renderResult(r);
    if (r.s) wireCard(box, r);
    r.complexVerify?.then(() => { const el = box.querySelector('.cxsec'); if (el && window.__last === r) el.outerHTML = complexSection(r); });
  } catch (err) { box.innerHTML = `<div class="card err">Error inesperado: ${esc(err.message)}</div>`; }
}
$('#btn-gps')?.addEventListener('click', () => {
  const box = $('#res-una');
  if (!navigator.geolocation) { box.innerHTML = '<div class="card err">Este dispositivo no permite usar la ubicación.</div>'; return; }
  box.innerHTML = '<div class="card"><span class="spin"></span>Buscando tu ubicación…</div>';
  navigator.geolocation.getCurrentPosition(async pos => {
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    box.innerHTML = '<div class="card"><span class="spin"></span>Buscando direcciones cercanas…</div>';
    const list = await nearbyAddresses(lat, lon).catch(() => []);
    if (!list.length) { box.innerHTML = '<div class="card err">No encontré direcciones registradas cerca de aquí. Escribe la dirección.</div>'; return; }
    box.innerHTML = `<div class="card"><h3>Direcciones cerca de ti</h3><div class="hint">Precisión del GPS: ±${Math.round(accuracy)} m. Toca la correcta.</div>
      <div class="near">${list.map((a, i) => `<button class="sec nearbtn" data-i="${i}"><b>${esc(titleCase(a.label))}</b><small>${Math.round(a.d)} m${a.units > 1 ? ` · ${a.units} apts` : ''}</small></button>`).join('')}</div></div>`;
    box.querySelectorAll('.nearbtn').forEach(b => b.addEventListener('click', () => {
      const a = list[+b.dataset.i];
      $('#addr').value = titleCase(a.label);
      showLookup(a.label, { lat: a.lat, lon: a.lon, label: titleCase(a.label) });
    }));
  }, err => {
    box.innerHTML = `<div class="card err">No se pudo obtener la ubicación (${esc(err.code === 1 ? 'permiso denegado: actívalo en los ajustes de la app' : err.message)}).</div>`;
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
});

// ---------- Pestaña: lista ----------
let batch = [];
const COLS = [['Entrada', r => r.input], ['Estado', r => r.status], ['Dirección encontrada', r => r.s?.address || ''], ['Condado', r => r.county || ''],
  ['Tipo', r => r.s?.type || ''], ['Dueño', r => r.s?.owner || ''], ['Español (dueño)', r => r.s?.ownerEs?.txt || ''], ['Dirección postal dueño', r => r.s?.ownerMail || ''],
  ['Dueño vive ahí', r => r.s?.ownerLives == null ? '' : (r.s.ownerLives ? 'Sí' : 'No')], ['Unidades', r => r.s?.unitCount || r.s?.units.length || ''],
  ['Numeración', r => (r.s?.units || []).map(u => u.id + (u.es?.cls === 'es' ? '(ES)' : '')).join(' ')], ['Otros edificios del complejo', r => (r.s?.complex || []).map(b => b.addr + ': ' + b.units.join(' ')).join(' | ')], ['Acceso', r => r.s?.access || ''],
  ['% hogares español (zona)', r => r.s?.langPct != null ? pct(r.s.langPct) : ''], ['Cuenta SDAT', r => r.md ? r.md.main.ACCTID : ''],
  ['Fuentes', r => r.sources.join(' | ')], ['Avisos', r => r.errors.join(' | ')]];

$('#btn-lista').addEventListener('click', async () => {
  const lines = $('#lista').value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 200);
  if (!lines.length) return;
  batch = new Array(lines.length); $('#btn-lista').disabled = true; $('#btn-csv').disabled = true;
  const box = $('#res-lista');
  const draw = () => {
    box.innerHTML = `<div class="tablewrap"><table><tr>${COLS.slice(0, 13).map(c => `<th>${c[0]}</th>`).join('')}</tr>${batch.map((r, i) => r ? `<tr data-i="${i}">${COLS.slice(0, 13).map(c => `<td>${esc(c[1](r))}</td>`).join('')}</tr>` : `<tr><td>${esc(lines[i])}</td><td colspan="12" class="muted">…</td></tr>`).join('')}</table></div>`;
  };
  draw();
  let next = 0, done = 0;
  const worker = async () => {
    while (next < lines.length) {
      const i = next++;
      try { batch[i] = await lookup(lines[i]); } catch (e) { batch[i] = { input: lines[i], status: 'fallo', errors: [e.message], sources: [] }; }
      done++; $('#prog').textContent = `${done}/${lines.length}`; draw();
    }
  };
  await Promise.all([worker(), worker()]);
  const ok = batch.filter(r => r.status === 'ok').length;
  $('#prog').textContent = `Listo: ${ok}/${lines.length} completas (${(ok / lines.length * 100).toFixed(0)}%)`;
  $('#btn-lista').disabled = false; $('#btn-csv').disabled = false;
  window.__batch = batch;
});

function downloadCSV(name, rows) {
  const csv = '﻿' + rows.map(r => r.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = name; a.click();
}
$('#btn-csv').addEventListener('click', () => downloadCSV('direcciones.csv', [COLS.map(c => c[0]), ...batch.filter(Boolean).map(r => COLS.map(c => c[1](r)))]));

// ---------- Pestaña: notas ----------
function drawNotes() {
  const ns = allNotes().sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
  $('#res-notas').innerHTML = ns.length ? ns.map(n => {
    const u = Object.entries(n.unidades || {});
    return `<div class="card"><h2>${esc(titleCase(n.addr || n.key))}</h2>
      <div class="kv"><div>Acceso</div><div>${esc(n.acceso || 'sin confirmar')}</div>
      <div>Unidades marcadas</div><div>${u.length ? u.sort((a, b) => sortUnits(a[0], b[0])).map(([id, l]) => `<span class="pill ${l === 'es' ? 'ok' : ''}">${esc(id)}: ${esc(LANG_LABEL[l])}</span>`).join('') : '—'}</div>
      <div>Notas</div><div>${esc(n.notas || '—')}</div></div><div class="src">Actualizado ${esc((n.updated || '').slice(0, 16).replace('T', ' '))}</div></div>`;
  }).join('') : '<p class="hint">Aún no tienes notas. Se guardan solo en este dispositivo.</p>';
}
$('#btn-notas-csv').addEventListener('click', () => {
  const rows = [['Dirección', 'Unidad', 'Idioma', 'Acceso', 'Notas', 'Actualizado']];
  allNotes().forEach(n => {
    const u = Object.entries(n.unidades || {});
    if (!u.length) rows.push([n.addr, '', '', n.acceso || '', n.notas || '', n.updated]);
    u.forEach(([id, l]) => rows.push([n.addr, id, LANG_LABEL[l], n.acceso || '', n.notas || '', n.updated]));
  });
  downloadCSV('mis-notas.csv', rows);
});
$('#btn-notas-json').addEventListener('click', () => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(allNotes(), null, 1)], { type: 'application/json' })); a.download = 'respaldo-notas.json'; a.click();
});
$('#in-notas').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try { JSON.parse(await f.text()).forEach(n => { const { key, ...rest } = n; if (key) localStorage.setItem(NOTE_PREFIX + key, JSON.stringify(rest)); }); drawNotes(); }
  catch { alert('Archivo no válido'); }
});

// ---------- Pestañas ----------
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  document.querySelectorAll('.panel').forEach(x => x.classList.toggle('active', x.id === 'tab-' + t.dataset.tab));
  if (t.dataset.tab === 'notas') drawNotes();
}));

// Para pruebas automáticas
window.lookup = lookup;
window.nearbyAddresses = nearbyAddresses;

// Al girar la tableta o cambiar el tamaño de la ventana, el mapa se reacomoda
let __rz; const __fixMaps = () => { clearTimeout(__rz); __rz = setTimeout(() => (window.__maps || []).forEach(m => { try { if (m._container?.isConnected) m.invalidateSize(); } catch {} }), 250); };
window.addEventListener('resize', __fixMaps); window.addEventListener('orientationchange', __fixMaps);
