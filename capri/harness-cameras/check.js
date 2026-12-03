// harness-cameras/check.js — node checks for the Cameras door.
// Exit 0 only when every check passes. Prints PASS/FAIL counts.
// Checks:
//  1. capri/home.json parses against the schema (all states).
//  2. The seed home.json contains zero devices and zero events.
//  3. The door HTML has no external deps, no <script src>, no secrets/PII.
//  4. No "LIVE" label anywhere on the door (uppercase token).
//  5. The door fetches home.json with cache no-store and falls back honestly.
//  6. The door's OWN deriveState (extracted from the door file, not a copy)
//     renders each of the five states from the fixture home.json files.
//  7. The NO_DEVICES copy is gated on discovery.ran (the door's OWN
//     noDevicesCopy + buildSummary, extracted from the door file): paired +
//     discovery never ran says so; paired + discovery ran and empty says
//     discovery ran and found nothing.
//  8. The runbook's step 6 writes discovery.ran/last_utc after every
//     attempt, and step 0a covers the installing / install_interrupted /
//     enabled:false branches from the Home Link guide.
//  9. The OS Deck home row never promises live viewing.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DOOR = path.join(ROOT, 'mind', 'cameras', 'index.html');
const HOME = path.join(ROOT, 'capri', 'home.json');
const FIXDIR = path.join(__dirname, 'fixtures');
const RUNBOOK = path.join(ROOT, 'capri', 'home', 'discovery-runbook.md');
const HAPATH = path.join(ROOT, 'capri', 'home', 'ha-path.md');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' — ' + extra : '')); }
}
function read(p) { return fs.readFileSync(p, 'utf8'); }
function readJSON(p) { return JSON.parse(read(p)); }

// ---------- 1. home.json schema (all states) ----------
function checkSchema(home, label) {
  const errs = [];
  if (home.version !== 1) errs.push('version !== 1');
  if (typeof home.updated_utc !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(home.updated_utc)) errs.push('updated_utc not ISO UTC');
  if (!home.link || typeof home.link.paired !== 'boolean') errs.push('link.paired not boolean');
  if (typeof home.link.claimed_how !== 'string') errs.push('link.claimed_how not string');
  if (!home.discovery || typeof home.discovery !== 'object') errs.push('discovery missing');
  else {
    if (typeof home.discovery.ran !== 'boolean') errs.push('discovery.ran not boolean');
    if (!(home.discovery.last_utc === null || (typeof home.discovery.last_utc === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(home.discovery.last_utc)))) errs.push('discovery.last_utc not null/ISO UTC');
  }
  const ha = home.hub && home.hub.home_assistant;
  if (!ha) errs.push('hub.home_assistant missing');
  else {
    ['installed', 'running', 'ready', 'link_routing'].forEach(k => {
      if (typeof ha[k] !== 'boolean') errs.push('hub.home_assistant.' + k + ' not boolean');
    });
    if (!(ha.integrations === null || Array.isArray(ha.integrations))) errs.push('hub.home_assistant.integrations not null/array');
  }
  if (!Array.isArray(home.devices)) errs.push('devices not array');
  else home.devices.forEach((d, i) => {
    ['id', 'name', 'manufacturer', 'model', 'type'].forEach(k => {
      if (typeof d[k] !== 'string') errs.push('devices[' + i + '].' + k + ' not string');
    });
    if (d.source !== 'discovery' && d.source !== 'home-assistant') errs.push('devices[' + i + '].source not discovery/home-assistant');
    if (!Array.isArray(d.services)) errs.push('devices[' + i + '].services not array');
    if (!Array.isArray(d.controls)) errs.push('devices[' + i + '].controls not array');
    else d.controls.forEach((c, j) => {
      ['action', 'label', 'kind'].forEach(k => {
        if (typeof c[k] !== 'string') errs.push('devices[' + i + '].controls[' + j + '].' + k + ' not string');
      });
      if (!('state' in c)) errs.push('devices[' + i + '].controls[' + j + '].state missing');
    });
  });
  if (!Array.isArray(home.events)) errs.push('events not array');
  else home.events.forEach((e, i) => {
    ['time_utc', 'device_id', 'what', 'source'].forEach(k => {
      if (typeof e[k] !== 'string') errs.push('events[' + i + '].' + k + ' not string');
    });
  });
  if (typeof home.note !== 'string' || !home.note.length) errs.push('note missing');
  ok('schema: ' + label, errs.length === 0, errs.join('; '));
  return errs.length === 0;
}

let seed;
try { seed = readJSON(HOME); ok('seed home.json parses', true); }
catch (e) { ok('seed home.json parses', false, String(e)); seed = null; }
if (seed) {
  checkSchema(seed, 'seed');
  // ---------- 2. seed honesty: zero devices, zero events ----------
  ok('seed has zero devices', seed.devices.length === 0, seed.devices.length + ' devices');
  ok('seed has zero events', seed.events.length === 0, seed.events.length + ' events');
  ok('seed link.paired is false', seed.link.paired === false);
  ok('seed discovery.ran is false (no discovery has ever run)', seed.discovery && seed.discovery.ran === false);
  ok('seed discovery.last_utc is null', seed.discovery && seed.discovery.last_utc === null);
  ok('seed hub.home_assistant all false/null', !seed.hub.home_assistant.installed && !seed.hub.home_assistant.running && !seed.hub.home_assistant.ready && !seed.hub.home_assistant.link_routing && seed.hub.home_assistant.integrations === null);
  ok('seed note names both gaps', /home link/i.test(seed.note) && /brand is unknown/i.test(seed.note));
}

// ---------- 3–5. door HTML static checks ----------
let door = '';
try { door = read(DOOR); ok('door file reads', true); }
catch (e) { ok('door file reads', false, String(e)); }
if (door) {
  ok('door: no <script src>', !/<script[^>]+src\s*=/i.test(door));
  ok('door: no external src/href', !/(?:src|href)\s*=\s*["']https?:\/\//i.test(door));
  ok('door: no inline http(s) fetch', !/fetch\s*\(\s*["']https?:\/\//i.test(door));
  ok('door: no LIVE label (uppercase token)', !/\bLIVE\b/.test(door), 'uppercase LIVE found');
  ok('door: no secrets/PII strings', !/(api[_-]?key|password|passwd|bearer|access[_-]?token|secret|private[_-]?key|@gmail\.com|@yahoo\.com|\+1\d{10}|\b\d{3}[-.]\d{3}[-.]\d{4}\b)/i.test(door), 'secret/PII-shaped string found');
  ok('door: fetches home.json with cache no-store', /fetch\s*\(\s*HOME_URL\s*,\s*\{\s*cache:\s*'no-store'\s*\}/.test(door));
  ok('door: honest fetch-failure fallback', /could not be read/.test(door) && /FETCH_FAILED/.test(door));
  ok('door: events labelled RECORDED', /RECORDED/.test(door));
  ok('door: live view deferred to manufacturer app', /manufacturer's own app/.test(door) && !/live view (is here|on this door)/i.test(door));
  ok('door: outbox pattern present', /capri_os_outbox/.test(door) && /cameras-door/.test(door) && /'camera-discovery'/.test(door) && /'request:' \+ kind/.test(door));
  ok('door: brand field present', /camera-brand/.test(door) && /brandBox/.test(door));
  ok('door: speak pipeline present (Samantha-first, pitch 0.95)', /Samantha/.test(door) && /CLAUDIA_PITCH = 0\.95/.test(door) && /CLAUDIA_PITCH_MAX = 1\.0/.test(door));
  ok('door: NO_DEVICES copy distinguishes ran vs not-ran', /Discovery hasn\\?'t run; tap Run discovery/.test(door) && /Discovery ran and found nothing/.test(door));
  ok('door: NO_LINK copy carries the eligibility qualifier', /claim screen itself says whether the plan can claim one/i.test(door) && /nothing is promised here/i.test(door));
  ok('door: test hooks exposed', /window\.__cameras/.test(door));
}

// ---------- 6. state machine from the door's OWN deriveState ----------
const EXPECTED = {
  'no-link.json': 'NO_LINK',
  'no-devices.json': 'NO_DEVICES',
  'no-devices-not-ran.json': 'NO_DEVICES',
  'devices-found.json': 'DEVICES_FOUND',
  'event-feed.json': 'EVENT_FEED',
  'controls.json': 'CONTROLS'
};
let deriveState = null;
if (door) {
  const m = door.match(/function deriveState\(home\)\{[\s\S]*?\n\}/);
  if (m) {
    try { deriveState = eval('(' + m[0].replace(/^function deriveState/, 'function') + ')'); ok('deriveState extracted from door file', true); }
    catch (e) { ok('deriveState extracted from door file', false, String(e)); }
  } else ok('deriveState extracted from door file', false, 'function not found');
}
if (deriveState) {
  for (const [file, expected] of Object.entries(EXPECTED)) {
    let fx;
    try { fx = readJSON(path.join(FIXDIR, file)); } catch (e) { ok('fixture ' + file + ' parses', false, String(e)); continue; }
    checkSchema(fx, 'fixture ' + file);
    let got;
    try { got = deriveState(fx); } catch (e) { ok('state ' + expected + ' from ' + file, false, String(e)); continue; }
    ok('state ' + expected + ' from ' + file, got === expected, 'got ' + got);
    // Fixtures contain no real devices: only the synthetic FixtureCorp shape.
    const real = (fx.devices || []).some(d => d.manufacturer !== 'FixtureCorp');
    ok('fixture ' + file + ' has no real device', !real);
  }
  // Fetch failure is not a state — null home renders the honest fallback.
  ok('state FETCH_FAILED from null home', deriveState(null) === 'FETCH_FAILED');
  ok('state FETCH_FAILED from undefined home', deriveState(undefined) === 'FETCH_FAILED');
}

// ---------- 7. NO_DEVICES copy gated on discovery.ran ----------
// Extract the door's OWN copy/summary functions (not copies) and drive
// them with the two NO_DEVICES fixtures: paired + discovery never ran,
// and paired + discovery ran and found nothing.
function extractFn(re, label) {
  if (!door) { ok(label + ' extracted from door file', false, 'door unread'); return null; }
  const m = door.match(re);
  ok(label + ' extracted from door file', !!m, m ? '' : 'not found');
  return m ? m[0] : null;
}
let stateCopySrc = null, discoveryRanSrc = null, noDevicesCopySrc = null, buildSummarySrc = null;
stateCopySrc = extractFn(/var STATE_COPY = \{[\s\S]*?\n\};/, 'STATE_COPY');
discoveryRanSrc = extractFn(/function discoveryRan\(home\)\{[\s\S]*?\n\}/, 'discoveryRan');
noDevicesCopySrc = extractFn(/function noDevicesCopy\(home\)\{[\s\S]*?\n\}/, 'noDevicesCopy');
buildSummarySrc = extractFn(/function buildSummary\(\)\{[\s\S]*?\n\}/, 'buildSummary');
function copyFor(fx) {
  return eval('(function(){ ' + stateCopySrc + ' ' + discoveryRanSrc + ' ' + noDevicesCopySrc + ' return noDevicesCopy(' + JSON.stringify(fx) + '); })()');
}
function summaryFor(fx) {
  return eval('(function(){ var home = ' + JSON.stringify(fx) + '; ' + discoveryRanSrc + ' ' + buildSummarySrc + ' return buildSummary(); })()');
}
if (stateCopySrc && discoveryRanSrc && noDevicesCopySrc && buildSummarySrc) {
  const notRan = readJSON(path.join(FIXDIR, 'no-devices-not-ran.json'));
  const ran = readJSON(path.join(FIXDIR, 'no-devices.json'));
  let cNotRan = null, cRan = null, sNotRan = null, sRan = null;
  try { cNotRan = copyFor(notRan); ok('copy not-ran evaluates', true); } catch (e) { ok('copy not-ran evaluates', false, String(e)); }
  try { cRan = copyFor(ran); ok('copy ran evaluates', true); } catch (e) { ok('copy ran evaluates', false, String(e)); }
  try { sNotRan = summaryFor(notRan); ok('summary not-ran evaluates', true); } catch (e) { ok('summary not-ran evaluates', false, String(e)); }
  try { sRan = summaryFor(ran); ok('summary ran evaluates', true); } catch (e) { ok('summary ran evaluates', false, String(e)); }
  if (cNotRan) {
    ok('copy not-ran: title says no devices recorded yet', /no devices recorded yet/i.test(cNotRan.title), cNotRan.title);
    ok('copy not-ran: says discovery has not run', /Discovery hasn't run/.test(cNotRan.what), cNotRan.what);
    ok('copy not-ran: does NOT claim discovery ran', !/discovery has run/i.test(cNotRan.what), cNotRan.what);
  }
  if (cRan) {
    ok('copy ran: title says no devices found yet', /no devices found yet/i.test(cRan.title), cRan.title);
    ok('copy ran: says discovery has run', /discovery has run/i.test(cRan.what), cRan.what);
  }
  if (typeof sNotRan === 'string') {
    ok('summary not-ran: says discovery has not run', /Discovery hasn't run; tap Run discovery/.test(sNotRan), sNotRan);
    ok('summary not-ran: does NOT claim discovery found nothing', !/discovery has run/i.test(sNotRan), sNotRan);
  }
  if (typeof sRan === 'string') {
    ok('summary ran: says discovery has run and found nothing', /discovery has run, but it found no cameras or devices/.test(sRan), sRan);
  }
  // The two fixtures differ ONLY in the discovery flag — same state, split copy.
  ok('fixtures differ only in discovery', JSON.stringify(Object.assign({}, notRan, { discovery: null, link: null, note: null })) === JSON.stringify(Object.assign({}, ran, { discovery: null, link: null, note: null })));
}

// ---------- 8. runbook: discovery write-back + step 0a branches ----------
let runbook = '';
try { runbook = read(RUNBOOK); ok('runbook reads', true); } catch (e) { ok('runbook reads', false, String(e)); }
if (runbook) {
  ok('runbook step 6: schema shows the discovery object', /"discovery": \{ "ran": true, "last_utc"/.test(runbook));
  ok('runbook step 6: writes discovery.ran + last_utc after every attempt', /discovery\.ran: true/.test(runbook) && /discovery\.last_utc/.test(runbook) && /even when zero devices were found/.test(runbook));
  ok('runbook step 0a: covers installing branch', /`installing` true/.test(runbook) && /installed` reads false during an upgrade/.test(runbook));
  ok('runbook step 0a: covers install_interrupted branch', /`install_interrupted` true/.test(runbook) && /recovery with `start`/.test(runbook));
  ok('runbook step 0a: enabled:false offers to start HA', /offer to start it if it does/.test(runbook));
}

// ---------- 9. os-deck home row never promises live viewing ----------
const OSDECK = path.join(ROOT, 'os-deck', 'index.html');
let osdeck = '';
try { osdeck = read(OSDECK); ok('os-deck reads', true); } catch (e) { ok('os-deck reads', false, String(e)); }
if (osdeck) {
  ok('os-deck home row: no "watch his home"', !/watch his home/.test(osdeck));
  ok('os-deck home row: offers recorded events + filed controls', /recorded events/.test(osdeck) && /file controls/.test(osdeck));
}

// ---------- runbook / ha-path: no invented endpoint, brand, or capability ----------
const BRANDS = ['Ring', 'Nest', 'Wyze', 'Arlo', 'Blink', 'Eufy', 'Reolink', 'TP-Link', 'Tapo', 'Kasa', 'Aqara', 'Lorex', 'Swann', 'Amcrest', 'Hikvision', 'Dahua', 'Axis', 'Hanwha'];
function checkDoc(p, label) {
  let text = '';
  try { text = read(p); ok(label + ' reads', true); } catch (e) { ok(label + ' reads', false, String(e)); return; }
  // Hardcoded IPs other than the documented Home Assistant loopback 127.0.0.1.
  const ips = (text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || []).filter(ip => ip !== '127.0.0.1');
  ok(label + ': no hardcoded home-network IP', ips.length === 0, ips.join(', '));
  // Brand names presented as fact — the runbook must not name a brand as if it were his.
  const found = BRANDS.filter(b => new RegExp('\\b' + b + '\\b').test(text));
  ok(label + ': no camera brand named as fact', found.length === 0, found.join(', '));
  // Any curl COMMAND (a line starting with curl) must go through the Link
  // proxy or at the documented HA loopback — never direct egress. Prose
  // that merely mentions curl is not a command and is not checked.
  const curls = (text.match(/^[ \t]*curl[^\n]*/gm) || []);
  const badCurl = curls.filter(c => !/--proxy/.test(c) && !/127\.0\.0\.1/.test(c));
  ok(label + ': every curl is Link-proxy or HA loopback', badCurl.length === 0, badCurl.join(' | '));
  // No credential-shaped content.
  ok(label + ': no secrets', !/(api[_-]?key\s*[:=]\s*\S|password\s*[:=]\s*\S|token\s*[:=]\s*\S{8,})/i.test(text));
}
checkDoc(RUNBOOK, 'runbook');
checkDoc(HAPATH, 'ha-path');

// ---------- summary ----------
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
