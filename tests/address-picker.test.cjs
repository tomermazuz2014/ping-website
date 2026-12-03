const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {create, loadGoogle} = require('../business/register/address-picker.js');
const html = fs.readFileSync(path.join(__dirname, '../business/register/index.html'), 'utf8');
const key = 'AIza' + 'x'.repeat(35);
const flush = () => new Promise(resolve => setTimeout(resolve, 10));
function prediction(address, resolveDetails = () => Promise.resolve()) {
  return {text: {toString: () => address}, toPlace: () => ({
    formattedAddress: address, fetchFields: resolveDetails,
  })};
}
async function setup(options = {}) {
  const dom = new JSDOM(html, {url: 'https://www.pingitnow.co/business/register/'});
  const {window} = dom;
  const {document} = window;
  const calls = [];
  let libraries = 0;
  const picker = create({document, debounceMs: 0,
    fetchAddress: async (url, options) => {
      calls.push({url, options});
      return optionsForFetch(url, options);
    },
    loadConfig: options.loadConfig || (async () => ({enabled: true, browserKey: key})),
    loadPlaces: async () => {
      libraries++;
      return {AutocompleteSessionToken: class {}, AutocompleteSuggestion: {
        fetchAutocompleteSuggestions: async request => {
          calls.push(request);
          return options.search ? options.search(request) : {suggestions: [{placePrediction: prediction('הרצל 12, תל אביב-יפו, ישראל')}]};
        },
      }};
    },
  });
  function optionsForFetch(url, request) {
    return options.fetchAddress ? options.fetchAddress(url, request)
      : Promise.resolve({ok: true, json: async () => ({results: [
        {formatted: 'הרצל 12, תל אביב-יפו, ישראל', country_code: 'il'},
      ]})});
  }
  await picker.ready;
  const input = document.querySelector('#business-address');
  const manual = document.querySelector('#manual-address');
  const type = value => {input.value = value; input.dispatchEvent(new window.Event('input'));};
  const press = value => input.dispatchEvent(new window.KeyboardEvent('keydown', {key: value, cancelable: true}));
  return {dom, window, document, picker, input, manual, calls, type, press, libraries: () => libraries};
}

test('missing Google configuration preserves a usable manual address field and sends no searches', async () => {
  const ctx = await setup({loadConfig: async () => ({enabled: false})});
  try {
    ctx.type('  שדרות בן גוריון 17, חיפה  '); await flush();
    assert.equal(ctx.manual.checked, true);
    assert.equal(ctx.picker.getAddress(), 'שדרות בן גוריון 17, חיפה');
    assert.equal(ctx.libraries(), 0);
    assert.equal(ctx.calls.length, 0);
  } finally { ctx.dom.window.close(); }
});
test('configuration failure also preserves manual registration', async () => {
  const ctx = await setup({loadConfig: async () => {throw new Error('offline');}});
  try {
    ctx.type('רחוב הבדיקות 1, חיפה');
    assert.equal(ctx.picker.getAddress(), 'רחוב הבדיקות 1, חיפה');
    assert.equal(ctx.manual.checked, true);
  } finally { ctx.dom.window.close(); }
});
test('Hebrew Israel-only searches use sessions, keyboard selection and only required address details', async () => {
  const fields = [];
  const ctx = await setup({search: async () => ({suggestions: [{placePrediction:
    prediction('הרצל 12, תל אביב-יפו, ישראל', async request => fields.push(request.fields))}]})});
  try {
    ctx.type('הר'); await flush(); assert.equal(ctx.calls.length, 0);
    ctx.type('הרצ'); ctx.type('הרצל 12 תל אביב'); await flush();
    assert.equal(ctx.calls.length, 1);
    assert.equal(ctx.calls[0].language, 'he');
    assert.deepEqual(ctx.calls[0].includedRegionCodes, ['il']);
    assert.ok(ctx.calls[0].sessionToken);
    assert.equal(ctx.input.getAttribute('aria-expanded'), 'true');
    assert.equal(ctx.document.querySelector('.maps-attribution').textContent, 'Google Maps');
    ctx.press('ArrowDown');
    assert.equal(ctx.input.getAttribute('aria-activedescendant'), 'address-option-0');
    assert.equal(ctx.press('Enter'), false); // default form submission prevented
    await flush();
    assert.equal(ctx.picker.getAddress(), 'הרצל 12, תל אביב-יפו, ישראל');
    assert.deepEqual(fields, [['formattedAddress']]);
    assert.equal(ctx.input.getAttribute('aria-expanded'), 'false');
  } finally { ctx.dom.window.close(); }
});
test('older search results cannot replace a newer query or manual text', async () => {
  let resolveOld;
  const ctx = await setup({search: request => request.input === 'ישן'
    ? new Promise(resolve => {resolveOld = resolve;})
    : Promise.resolve({suggestions: [{placePrediction: prediction('כתובת חדשה')}]})});
  try {
    ctx.type('ישן'); await flush(); ctx.type('חדש'); await flush();
    resolveOld({suggestions: [{placePrediction: prediction('כתובת ישנה')}]}); await flush();
    assert.equal(ctx.document.querySelector('#address-options').textContent, 'כתובת חדשה');
    ctx.manual.click(); ctx.type('כתובת ידנית 7, חיפה'); await flush();
    assert.equal(ctx.picker.getAddress(), 'כתובת ידנית 7, חיפה');
    assert.equal(ctx.document.querySelector('#address-suggestions').hidden, true);
    assert.equal(ctx.calls.length, 2);
  } finally { ctx.dom.window.close(); }
});
test('manual choice during place resolution preserves typed address, late Google details are ignored', async () => {
  let resolveDetails;
  const ctx = await setup({search: async () => ({suggestions: [{placePrediction:
    prediction('כתובת שלא תישמר', () => new Promise(resolve => {resolveDetails = resolve;}))}]})});
  try {
    ctx.type('הרצל 12'); await flush();
    ctx.document.querySelector('.address-option').click();
    assert.throws(() => ctx.picker.getAddress(), /ממתינים/);
    ctx.manual.click(); ctx.type('ידנית 24, ירושלים');
    resolveDetails(); await flush();
    assert.equal(ctx.picker.getAddress(), 'ידנית 24, ירושלים');
  } finally { ctx.dom.window.close(); }
});
test('search failure and empty results both allow manual completion', async () => {
  for (const search of [async () => {throw new Error('denied');}, async () => ({suggestions: []})]) {
    const ctx = await setup({search});
    try {
      ctx.type('רחוב חדש 8, ירושלים'); await flush();
      assert.equal(ctx.picker.getAddress(), 'רחוב חדש 8, ירושלים');
      assert.match(ctx.document.querySelector('#address-status').textContent, /ידנית/);
      assert.equal(ctx.document.querySelector('#address-suggestions').hidden, true);
    } finally { ctx.dom.window.close(); }
  }
});
test('manual editing after selection sends the edited address and reset cancels pending searches', async () => {
  const ctx = await setup();
  try {
    ctx.type('הרצל 12'); await flush(); ctx.document.querySelector('.address-option').click(); await flush();
    ctx.manual.click(); ctx.type('הרצל 12א, תל אביב, קומה 2');
    assert.equal(ctx.picker.getAddress(), 'הרצל 12א, תל אביב, קומה 2');
    ctx.picker.reset();
    assert.equal(ctx.document.querySelector('#address-suggestions').hidden, true);
    assert.equal(ctx.manual.checked, false);
  } finally { ctx.dom.window.close(); }
});
test('maps loader uses Google, Hebrew, quarterly API and handles network failure without blocking', async () => {
  const dom = new JSDOM(html, {url: 'https://www.pingitnow.co/business/register/'});
  try {
    const promise = loadGoogle(dom.window.document, key);
    const script = dom.window.document.querySelector('script[src^="https://maps.googleapis.com/"]');
    const url = new URL(script.src);
    assert.equal(url.searchParams.get('language'), 'he');
    assert.equal(url.searchParams.get('libraries'), 'places');
    assert.equal(url.searchParams.get('v'), 'quarterly');
    script.dispatchEvent(new dom.window.Event('error'));
    await assert.rejects(promise, /maps_load_failed/);
  } finally {dom.window.close();}
});

const geoConfig = async () => ({enabled: true, provider: 'geoapify', browserKey: 'a'.repeat(32)});
test('Geoapify searches Hebrew addresses in Israel and selecting a result needs no extra request', async () => {
  const ctx = await setup({loadConfig: geoConfig});
  try {
    ctx.type('הר'); await flush(); assert.equal(ctx.calls.length, 0);
    ctx.type('הרצל'); ctx.type('הרצל 12 תל אביב'); await flush();
    assert.equal(ctx.calls.length, 1);
    const url = new URL(ctx.calls[0].url);
    assert.equal(url.origin, 'https://api.geoapify.com');
    assert.equal(url.searchParams.get('lang'), 'he');
    assert.equal(url.searchParams.get('filter'), 'countrycode:il');
    assert.equal(url.searchParams.get('limit'), '5');
    assert.equal(ctx.calls[0].options.credentials, 'omit');
    ctx.press('ArrowDown'); assert.equal(ctx.press('Enter'), false); await flush();
    assert.equal(ctx.picker.getAddress(), 'הרצל 12, תל אביב-יפו, ישראל');
    assert.equal(ctx.calls.length, 1);
    assert.equal(ctx.libraries(), 0);
    assert.equal(ctx.document.querySelector('#address-attribution').hidden, false);
    assert.match(ctx.document.querySelector('#address-attribution').textContent, /Geoapify.*OpenStreetMap/);
    assert.match(ctx.document.querySelector('#maps-privacy').textContent, /Geoapify/);
    assert.doesNotMatch(ctx.document.querySelector('#maps-privacy').textContent, /Google/);
  } finally {ctx.dom.window.close();}
});

test('Geoapify quota errors allow manual signup without paid fallback or further searches', async () => {
  const ctx = await setup({loadConfig: geoConfig,
    fetchAddress: async () => ({ok: false, status: 429})});
  try {
    ctx.type('כתובת 1, חיפה'); await flush();
    assert.equal(ctx.manual.checked, true); assert.equal(ctx.manual.disabled, true);
    ctx.type('כתובת ידנית 2, חיפה'); await flush();
    assert.equal(ctx.picker.getAddress(), 'כתובת ידנית 2, חיפה');
    assert.equal(ctx.calls.length, 1); assert.equal(ctx.libraries(), 0);
    assert.equal(ctx.document.querySelector('#address-suggestions').hidden, true);
  } finally {ctx.dom.window.close();}
});

test('manual entry aborts Geoapify requests and ignores late results', async () => {
  let resolve;
  const ctx = await setup({loadConfig: geoConfig,
    fetchAddress: () => new Promise(done => {resolve = done;})});
  try {
    ctx.type('הרצל תל אביב'); await flush();
    const signal = ctx.calls[0].options.signal;
    ctx.manual.click(); ctx.type('כתובת ידנית 3, ירושלים');
    assert.equal(signal.aborted, true);
    resolve({ok: true, json: async () => ({results: [{formatted: 'כתובת ישנה', country_code: 'il'}]})});
    await flush();
    assert.equal(ctx.picker.getAddress(), 'כתובת ידנית 3, ירושלים');
    assert.equal(ctx.document.querySelector('#address-suggestions').hidden, true);
  } finally {ctx.dom.window.close();}
});

test('Geoapify ignores invalid, duplicate and foreign results and renders labels as text', async () => {
  const label = '<img src=x onerror=alert(1)> תל אביב';
  const ctx = await setup({loadConfig: geoConfig, fetchAddress: async () => ({ok: true, json: async () => ({results: [
    null, {formatted: 'Paris, France', country_code: 'fr'},
    {formatted: 'x'.repeat(241), country_code: 'il'},
    {formatted: label, country_code: 'il'}, {formatted: label, country_code: 'il'},
  ]})})});
  try {
    ctx.type('תל אביב'); await flush();
    assert.equal(ctx.document.querySelectorAll('.address-option').length, 1);
    assert.equal(ctx.document.querySelector('.address-option').textContent, label);
    assert.equal(ctx.document.querySelector('#address-options img'), null);
  } finally {ctx.dom.window.close();}
});
