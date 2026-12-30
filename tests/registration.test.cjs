const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {normalizeServices, create} = require('../business/register/service-picker.js');
const base = path.join(__dirname, '../business/register');
const categoryId = '11111111-1111-4111-8111-111111111111';
const catalogId = '22222222-2222-4222-8222-222222222222';
const businessId = '33333333-3333-4333-8333-333333333333';
const flush = () => new Promise(resolve => setImmediate(resolve));
const service = {catalog_id: null, name: 'Custom', price: '125.50', duration_minutes: '45', is_free: false};

test('prices are mandatory, positive and limited to two decimals unless explicitly free', () => {
  for (const price of ['', '-1', '0', '12.345', 'NaN', 'Infinity', '1e3', '1000000']) {
    assert.throws(() => normalizeServices([{...service, price}]));
  }
  assert.equal(normalizeServices([service])[0].price, 125.5);
  assert.equal(normalizeServices([{...service, price: '0', is_free: true}])[0].price, 0);
  assert.throws(() => normalizeServices([{...service, is_free: true}]));
});
test('invalid durations, duplicate names, empty or oversized lists are rejected', () => {
  for (const duration_minutes of ['', '0', '-1', '1.5', '1441']) {
    assert.throws(() => normalizeServices([{...service, duration_minutes}]));
  }
  assert.throws(() => normalizeServices([]));
  assert.throws(() => normalizeServices([service, {...service, name: ' custom '}]));
  assert.throws(() => normalizeServices(Array.from({length: 21}, (_, i) => ({...service, name: 'S' + i}))));
});

async function setup(overrides = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(base, 'index.html'), 'utf8'), {
    url: overrides.url || 'https://www.pingitnow.co/business/register/', runScripts: 'outside-only',
  });
  const {window} = dom;
  if (overrides.storedVisit) window.localStorage.setItem('ping_business_campaign_visit', JSON.stringify(overrides.storedVisit));
  if (overrides.google) window.google = overrides.google;
  const calls = [];
  let now = Date.now();
  let timerId = 0;
  const timers = new Map();
  window.Date.now = () => now;
  window.setTimeout = callback => { timers.set(++timerId, callback); return timerId; };
  window.clearTimeout = id => timers.delete(id);
  window.fetch = async (url, options) => {
    calls.push({url, options});
    if (overrides.fetch) {
      const response = await overrides.fetch(url, options);
      if (response) return response;
    }
    let data;
    if (url.includes('/business_categories?')) data = [{id: categoryId, title_he: 'ציפורניים'}];
    else if (url.endsWith('/registration-maps-config')) data = {enabled: false};
    else if (url.includes('/service_catalog?')) data = [{id: catalogId, name: 'לק ג׳ל', default_duration_minutes: 60}];
    else if (url.endsWith('/ping-campaign-track')) {
      const body = JSON.parse(options.body);
      data = {data: body.action === 'handoff' ? {
        code: '0123456789abcdef', visit_id: body.visit_id,
        ios_url: 'https://apps.apple.com/app/id6757667186',
        android_url: 'https://play.google.com/store/apps/details?id=co.pingitnow.businessapp',
        apple_provider_token: '123456',
      } : {expires_at: new Date(now + 30 * 86400000).toISOString()}};
    }
    else if (url.endsWith('/auth/v1/otp')) data = {};
    else if (url.endsWith('/auth/v1/verify')) data = {access_token: 'fixture-token'};
    else if (url.endsWith('/functions/v1/register-business-from-web')) data = {id: businessId, sms: 'accepted'};
    else throw new Error('Unexpected test request: ' + url);
    return {ok: true, json: async () => data};
  };
  window.eval(fs.readFileSync(path.join(base, 'service-picker.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(base, 'address-picker.js'), 'utf8'));
  if (overrides.pickerOnly) {
    window.document.querySelector('[name=category]').replaceChildren(
      new window.Option('Choose', ''), new window.Option('Category', categoryId));
  } else {
    window.eval(fs.readFileSync(path.join(base, 'registration-errors.js'), 'utf8'));
    window.eval(fs.readFileSync(path.join(base, 'registration.js'), 'utf8'));
  }
  await flush();
  return {dom, window, document: window.document, calls, advance: ms => {
    now += ms;
    const pending = [...timers.values()]; timers.clear();
    pending.forEach(callback => callback());
  }};
}
async function selectCategory(ctx) {
  const field = ctx.document.querySelector('[name=category]');
  field.value = categoryId;
  field.dispatchEvent(new ctx.window.Event('change'));
  await flush();
}
function fillDetails(ctx) {
  for (const [name, value] of Object.entries({
    owner: 'Fixture Owner', business: 'Fixture Business', address: 'Fixture Street 1',
    phone: '0500000000', instagram: 'fixture',
  })) ctx.document.querySelector('[name=' + name + ']').value = value;
}
function submit(ctx, id) {
  ctx.document.querySelector(id).dispatchEvent(new ctx.window.Event('submit', {bubbles: true, cancelable: true}));
}

test('Instagram accepts profile sharing URLs, handles and links without a scheme', async () => {
  const valid = [
    'fixture.studio', '@fixture.studio',
    'https://www.instagram.com/fixture.studio/?igsh=' + 'a'.repeat(160),
    'instagram.com/fixture.studio?igsh=abc',
    'www.instagram.com/fixture.studio/',
    'https://m.instagram.com/_u/fixture.studio/#profile',
    '\u200f@fixture.studio\u200e',
  ];
  for (const instagram of valid) {
    const ctx = await setup();
    try {
      await selectCategory(ctx);
      ctx.document.querySelector('#service-catalog input').click();
      ctx.document.querySelector('.service-row input[type=number]').value = '125';
      fillDetails(ctx);
      ctx.document.querySelector('[name=instagram]').value = instagram;
      submit(ctx, '#registration'); await flush();
      assert.equal(ctx.document.querySelector('#verification').hidden, false, instagram);
      ctx.document.querySelector('#code').value = '123456';
      submit(ctx, '#verification'); await flush();
      const sent = JSON.parse(ctx.calls.find(c => c.url.endsWith('/register-business-from-web')).options.body);
      assert.equal(sent.p_instagram, 'fixture.studio');
    } finally { ctx.dom.window.close(); }
  }
});

test('Instagram rejects other hosts, post links and invalid handles before sending SMS', async () => {
  for (const instagram of ['https://evil.example/fixture', 'https://instagram.com.evil.example/fixture',
    'https://www.instagram.com/p/post123/', 'two words', 'a'.repeat(31)]) {
    const ctx = await setup();
    try {
      await selectCategory(ctx);
      ctx.document.querySelector('#service-catalog input').click();
      ctx.document.querySelector('.service-row input[type=number]').value = '125';
      fillDetails(ctx);
      ctx.document.querySelector('[name=instagram]').value = instagram;
      submit(ctx, '#registration'); await flush();
      assert.equal(ctx.calls.filter(c => c.url.endsWith('/otp')).length, 0);
      assert.match(ctx.document.querySelector('#status').textContent, /אינסטגרם/);
    } finally { ctx.dom.window.close(); }
  }
});

test('catalog selection and custom priced services reach registration and preserve the app/SMS flow', async () => {
  const ctx = await setup();
  try {
    const {document, calls} = ctx;
    assert.equal(document.querySelector('[name=services]'), null);
    await selectCategory(ctx);
    assert.ok(calls.some(c => c.url.includes('category_id=eq.' + categoryId)));
    document.querySelector('#service-catalog input').click();
    let row = document.querySelector('.service-row');
    assert.equal(row.querySelector('input[type=number]').value, '');
    row.querySelector('input[type=number]').value = '125.50';
    document.querySelector('#add-service').click();
    row = document.querySelectorAll('.service-row')[1];
    row.querySelector('input[type=text]').value = 'טיפול מיוחד';
    const numbers = row.querySelectorAll('input[type=number]');
    numbers[0].value = '80.99'; numbers[1].value = '45';
    fillDetails(ctx);
    submit(ctx, '#registration');
    await flush();
    assert.equal(document.querySelector('#verification').hidden, false);
    document.querySelector('#code').value = '123456';
    submit(ctx, '#verification');
    await flush();
    const sent = JSON.parse(calls.find(c => c.url.endsWith('/register-business-from-web')).options.body);
    assert.equal(sent.p_services, undefined);
    assert.equal(sent.p_address, 'Fixture Street 1');
    assert.deepEqual(sent.p_service_items, [
      {catalog_id: catalogId, name: 'לק ג׳ל', price: 125.5, duration_minutes: 60, is_free: false},
      {catalog_id: null, name: 'טיפול מיוחד', price: 80.99, duration_minutes: 45, is_free: false},
    ]);
    assert.equal(document.querySelector('#success').hidden, false);
    assert.equal(document.querySelector('#open-business').getAttribute('href'),
      'ping-business://business/registration?id=' + businessId);
    assert.equal(calls.filter(c => c.url.endsWith('/auth/v1/otp')).length, 1);
  } finally {ctx.dom.window.close();}
});
test('a missing price prevents OTP, free requires an explicit checkbox and paid price is retained', async () => {
  const ctx = await setup();
  try {
    await selectCategory(ctx);
    ctx.document.querySelector('#service-catalog input').click();
    fillDetails(ctx);
    submit(ctx, '#registration');
    await flush();
    assert.equal(ctx.calls.filter(c => c.url.endsWith('/auth/v1/otp')).length, 0);
    const price = ctx.document.querySelector('.service-row input[type=number]');
    const free = ctx.document.querySelector('.free-service input');
    price.value = '150'; free.click();
    assert.equal(price.value, '0'); assert.equal(price.disabled, true);
    free.click();
    assert.equal(price.value, '150'); assert.equal(price.disabled, false);
  } finally {ctx.dom.window.close();}
});
test('category changes discard prior catalog choices, preserve custom services and ignore stale responses', async () => {
  const ctx = await setup({pickerOnly: true});
  try {
    const {document, window} = ctx;
    const category = document.querySelector('[name=category]');
    category.add(new window.Option('Other', 'other'));
    let resolveFirst;
    const picker = create({document, category, loadCatalog: id =>
      id === categoryId ? new Promise(resolve => {resolveFirst = resolve;}) :
        Promise.resolve([{id: 'other-service', name: 'Other Service', default_duration_minutes: 20}]),
    });
    category.value = categoryId; category.dispatchEvent(new window.Event('change'));
    document.querySelector('#add-service').click();
    const custom = document.querySelector('.service-row');
    custom.querySelector('input[type=text]').value = 'Custom';
    custom.querySelector('input[type=number]').value = '75';
    category.value = 'other'; category.dispatchEvent(new window.Event('change'));
    await flush();
    resolveFirst([{id: catalogId, name: 'Stale Service', default_duration_minutes: 10}]);
    await flush();
    assert.equal(document.querySelector('#service-catalog').textContent, 'Other Service');
    assert.equal(picker.getItems()[0].price, 75);
  } finally {ctx.dom.window.close();}
});
test('catalog errors offer retry and custom services instead of preventing registration', async () => {
  const ctx = await setup({fetch: async url => url.includes('/service_catalog?') ? {ok: false} : null});
  try {
    await selectCategory(ctx);
    assert.equal(ctx.document.querySelector('#retry-services').hidden, false);
    assert.equal(ctx.document.querySelector('#add-service').disabled, false);
    ctx.document.querySelector('#add-service').click();
    assert.equal(ctx.document.querySelectorAll('.service-row').length, 1);
  } finally {ctx.dom.window.close();}
});

async function requestCode(ctx) {
  await selectCategory(ctx);
  ctx.document.querySelector('#service-catalog input').click();
  ctx.document.querySelector('.service-row input[type=number]').value = '125.50';
  fillDetails(ctx);
  submit(ctx, '#registration');
  await flush();
}

test('expired codes can be resent in place after cooldown without losing business details', async () => {
  let expired = true;
  const ctx = await setup({fetch: async url => url.endsWith('/verify') && expired
    ? {ok: false, status: 403, json: async () => ({code: 'otp_expired'})} : null});
  try {
    await requestCode(ctx);
    const {document, calls} = ctx;
    assert.equal(document.querySelector('#verification-phone').textContent, '0500000000');
    assert.equal(document.querySelector('#resend').disabled, true);
    document.querySelector('#code').value = '123456';
    submit(ctx, '#verification'); await flush();
    assert.match(document.querySelector('#status').textContent, /פג תוקף/);
    assert.equal(calls.filter(c => c.url.endsWith('/register-business-from-web')).length, 0);
    ctx.advance(61000);
    assert.equal(document.querySelector('#resend').disabled, false);
    document.querySelector('#resend').click(); await flush();
    assert.equal(document.querySelector('#code').value, '');
    assert.equal(document.querySelector('#resend').disabled, true);
    assert.equal(document.querySelector('[name=business]').value, 'Fixture Business');
    assert.equal(calls.filter(c => c.url.endsWith('/otp')).length, 2);
    expired = false;
    document.querySelector('#code').value = '654321';
    submit(ctx, '#verification'); await flush();
    const sent = JSON.parse(calls.find(c => c.url.endsWith('/register-business-from-web')).options.body);
    assert.equal(sent.p_business_name, 'Fixture Business');
    assert.equal(sent.p_service_items[0].price, 125.5);
    assert.equal(document.querySelector('#success').hidden, false);
  } finally { ctx.dom.window.close(); }
});

test('verification accepts pasted whitespace and rejects malformed codes before contacting auth', async () => {
  const ctx = await setup();
  try {
    await requestCode(ctx);
    const code = ctx.document.querySelector('#code');
    code.value = '12ab56'; submit(ctx, '#verification'); await flush();
    assert.equal(ctx.calls.filter(c => c.url.endsWith('/verify')).length, 0);
    const paste = new ctx.window.Event('paste', {cancelable: true});
    Object.defineProperty(paste, 'clipboardData', {value: {getData: () => ' \u200f123 456\n'}});
    code.dispatchEvent(paste);
    assert.equal(code.value, '123456');
    submit(ctx, '#verification'); await flush();
    assert.equal(JSON.parse(ctx.calls.find(c => c.url.endsWith('/verify')).options.body).token, '123456');
  } finally { ctx.dom.window.close(); }
});

test('resend rate limits preserve details and apply a new cooldown', async () => {
  let requests = 0;
  const ctx = await setup({fetch: async url => url.endsWith('/otp') && ++requests > 1
    ? {ok: false, status: 429, json: async () => ({code: 'over_sms_send_rate_limit'})} : null});
  try {
    await requestCode(ctx); ctx.advance(61000);
    ctx.document.querySelector('#resend').click(); await flush();
    assert.match(ctx.document.querySelector('#status').textContent, /המתינו דקה/);
    assert.equal(ctx.document.querySelector('#resend').disabled, true);
    assert.equal(ctx.document.querySelector('#verification').hidden, false);
    assert.equal(ctx.document.querySelector('[name=business]').value, 'Fixture Business');
    assert.equal(ctx.document.querySelector('#confirm').disabled, false);
  } finally { ctx.dom.window.close(); }
});

test('registration retry after verified phone reuses session and request ID without requesting another code', async () => {
  let first = true;
  const ctx = await setup({fetch: async url => {
    if (url.endsWith('/register-business-from-web') && first) {
      first = false; return {ok: false, status: 503, json: async () => ({})};
    }
    return null;
  }});
  try {
    await requestCode(ctx);
    ctx.document.querySelector('#code').value = '123456';
    submit(ctx, '#verification'); await flush();
    assert.match(ctx.document.querySelector('#status').textContent, /המספר אומת/);
    assert.equal(ctx.document.querySelector('#resend').hidden, true);
    submit(ctx, '#verification'); await flush();
    assert.equal(ctx.calls.filter(c => c.url.endsWith('/verify')).length, 1);
    const registrations = ctx.calls.filter(c => c.url.endsWith('/register-business-from-web'));
    assert.equal(registrations.length, 2);
    assert.equal(registrations[0].options.body, registrations[1].options.body);
    assert.equal(ctx.document.querySelector('#success').hidden, false);
  } finally { ctx.dom.window.close(); }
});

test('selected Google address reaches the same business registration payload as manual entry', async () => {
  const selectedAddress = 'הרצל 12, תל אביב-יפו, ישראל';
  const ctx = await setup({
    fetch: async url => url.endsWith('/registration-maps-config')
      ? {ok: true, json: async () => ({enabled: true, browserKey: 'AIza' + 'x'.repeat(35)})} : null,
    google: {maps: {importLibrary: async () => ({
      AutocompleteSessionToken: class {},
      AutocompleteSuggestion: {fetchAutocompleteSuggestions: async () => ({suggestions: [{placePrediction: {
        text: {toString: () => selectedAddress},
        toPlace: () => ({formattedAddress: selectedAddress, fetchFields: async () => {}}),
      }}]})},
    })}},
  });
  try {
    await selectCategory(ctx);
    ctx.document.querySelector('#service-catalog input').click();
    ctx.document.querySelector('.service-row input[type=number]').value = '125.50';
    fillDetails(ctx);
    const address = ctx.document.querySelector('[name=address]');
    address.value = 'הרצל 12 תל אביב';
    address.dispatchEvent(new ctx.window.Event('input'));
    ctx.advance(500); await flush();
    ctx.document.querySelector('.address-option').click(); await flush();
    assert.equal(address.value, selectedAddress);
    assert.equal(ctx.calls.filter(c => c.url.endsWith('/otp')).length, 0);
    submit(ctx, '#registration'); await flush();
    ctx.document.querySelector('#code').value = '123456';
    submit(ctx, '#verification'); await flush();
    const body = JSON.parse(ctx.calls.find(c => c.url.endsWith('/register-business-from-web')).options.body);
    assert.equal(body.p_address, selectedAddress);
    assert.equal(ctx.document.querySelector('#success').hidden, false);
  } finally {ctx.dom.window.close();}
});

test('Geoapify address and service prices reach business creation without additional location requests', async () => {
  const selectedAddress = 'שדרות בן גוריון 17, חיפה, ישראל';
  const ctx = await setup({fetch: async url => {
    if (url.endsWith('/registration-maps-config')) return {ok: true, json: async () =>
      ({enabled: true, provider: 'geoapify', browserKey: 'a'.repeat(32)})};
    if (url.startsWith('https://api.geoapify.com/')) return {ok: true, json: async () =>
      ({results: [{formatted: selectedAddress, country_code: 'il'}]})};
    return null;
  }});
  try {
    await selectCategory(ctx);
    ctx.document.querySelector('#service-catalog input').click();
    ctx.document.querySelector('.service-row input[type=number]').value = '125.50';
    fillDetails(ctx);
    const address = ctx.document.querySelector('[name=address]');
    address.value = 'בן גוריון 17 חיפה'; address.dispatchEvent(new ctx.window.Event('input'));
    ctx.advance(500); await flush();
    ctx.document.querySelector('.address-option').click(); await flush();
    assert.equal(address.value, selectedAddress);
    assert.equal(ctx.calls.filter(c => c.url.endsWith('/otp')).length, 0);
    submit(ctx, '#registration'); await flush();
    ctx.document.querySelector('#code').value = '123456';
    submit(ctx, '#verification'); await flush();
    const body = JSON.parse(ctx.calls.find(c => c.url.endsWith('/register-business-from-web')).options.body);
    assert.equal(body.p_address, selectedAddress);
    assert.equal(body.p_service_items[0].price, 125.5);
    assert.equal(ctx.calls.filter(c => c.url.startsWith('https://api.geoapify.com/')).length, 1);
    assert.equal(ctx.document.querySelector('#success').hidden, false);
  } finally {ctx.dom.window.close();}
});


test('influencer visits survive SMS verification and successful registration clears the attribution', async () => {
  const visit = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ctx = await setup({url: 'https://www.pingitnow.co/business/register/?ping_visit=' + visit});
  try {
    await selectCategory(ctx);
    ctx.document.querySelector('#service-catalog input').click();
    ctx.document.querySelector('.service-row input[type=number]').value = '100';
    fillDetails(ctx);
    submit(ctx, '#registration');
    await flush();
    ctx.document.querySelector('#code').value = '123456';
    submit(ctx, '#verification');
    await flush();
    const payload = JSON.parse(ctx.calls.find(c => c.url.endsWith('/register-business-from-web')).options.body);
    assert.equal(payload.p_campaign_visit_id, visit);
    assert.deepEqual(ctx.calls.filter(c => c.url.endsWith('/ping-campaign-track')).map(c => {
      const body = JSON.parse(c.options.body); return body.event || body.action;
    }), ['view', 'start', 'handoff']);
    assert.equal(ctx.window.localStorage.getItem('ping_business_campaign_visit'), null);
    assert.equal(new URL(ctx.window.location.href).searchParams.has('ping_visit'), false);
    assert.equal(ctx.document.querySelector('#success').hidden, false);
    assert.equal(new URLSearchParams(ctx.window.location.hash.slice(1)).get('ping_visit'), visit);
    const play = new URL(ctx.document.querySelector('#download-android').href);
    assert.equal(new URLSearchParams(play.searchParams.get('referrer')).get('ping_visit'), visit);
    assert.equal(new URL(ctx.document.querySelector('#download-ios').href).searchParams.get('ct'), '0123456789abcdef');
    assert.equal(new URL(ctx.document.querySelector('#open-business').href).searchParams.get('ping_visit'), visit);
    ctx.document.querySelector('#download-android').dispatchEvent(new ctx.window.MouseEvent('click', {cancelable: true}));
    await flush();
    const store = ctx.calls.find(c => c.url.endsWith('/ping-campaign-track') && JSON.parse(c.options.body).action === 'store');
    assert.equal(store.options.keepalive, true);
  } finally {ctx.dom.window.close();}
});

test('SMS and refresh completion links restore attributed downloads without another registration', async () => {
  const visit = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ctx = await setup({url: 'https://www.pingitnow.co/business/register/#open=' + businessId + '&ping_visit=' + visit});
  try {
    assert.equal(ctx.document.querySelector('#success').hidden, false);
    assert.equal(ctx.calls.length, 1);
    assert.equal(JSON.parse(ctx.calls[0].options.body).action, 'handoff');
    assert.equal(new URL(ctx.document.querySelector('#download-ios').href).searchParams.get('pt'), '123456');
    assert.equal(new URL(ctx.document.querySelector('#open-business').href).searchParams.get('id'), businessId);
  } finally {ctx.dom.window.close();}
});

test('a later valid influencer visit replaces the previous one and expired visits are ignored', async () => {
  const oldVisit = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const newVisit = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const ctx = await setup({url: 'https://www.pingitnow.co/business/register/?ping_visit=' + newVisit,
    storedVisit: {visit: oldVisit, expires: Date.now() + 86400000}});
  try {
    assert.equal(JSON.parse(ctx.window.localStorage.getItem('ping_business_campaign_visit')).visit, newVisit);
  } finally {ctx.dom.window.close();}
  const expired = await setup({storedVisit: {visit: oldVisit, expires: Date.now() - 1000}});
  try {
    assert.equal(expired.calls.some(c => c.url.endsWith('/ping-campaign-track')), false);
  } finally {expired.dom.window.close();}
});

test('a tracking outage does not interrupt phone verification or business registration', async () => {
  const ctx = await setup({url: 'https://www.pingitnow.co/business/register/?ping_visit=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    fetch: async url => { if (url.endsWith('/ping-campaign-track')) throw new Error('offline'); }});
  try {
    await selectCategory(ctx);
    ctx.document.querySelector('#service-catalog input').click();
    ctx.document.querySelector('.service-row input[type=number]').value = '100';
    fillDetails(ctx);
    submit(ctx, '#registration');
    await flush();
    ctx.document.querySelector('#code').value = '123456';
    submit(ctx, '#verification');
    await flush();
    assert.equal(ctx.document.querySelector('#success').hidden, false);
  } finally {ctx.dom.window.close();}
});

test('a referral code from the link is sent once, normalised, and omitted when empty', async () => {
  for (const [query, expected] of [['?ref=noa10', 'NOA10'], ['', undefined]]) {
    const ctx = await setup({url: 'https://www.pingitnow.co/business/register/' + query});
    try {
      await selectCategory(ctx);
      ctx.document.querySelector('#service-catalog input').click();
      ctx.document.querySelector('.service-row input[type=number]').value = '100';
      fillDetails(ctx);
      submit(ctx, '#registration');
      await flush();
      ctx.document.querySelector('#code').value = '123456';
      submit(ctx, '#verification');
      await flush();
      const payload = JSON.parse(ctx.calls.find(c => c.url.endsWith('/register-business-from-web')).options.body);
      assert.equal(payload.p_referral_code, expected);
    } finally {ctx.dom.window.close();}
  }
});
