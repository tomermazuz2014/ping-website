const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const errors = require('../business/register/registration-errors.js');
const base = path.join(__dirname, '../business/register');
const categoryId = '11111111-1111-4111-8111-111111111111';
const businessId = '33333333-3333-4333-8333-333333333333';
const visitId = '44444444-4444-4444-8444-444444444444';
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
const allowedKeys = new Set(['action', 'event_id', 'attempt_id', 'visit_id', 'stage', 'code', 'field']);

function memoryStorage() {
  const data = new Map();
  return {getItem: k => data.has(k) ? data.get(k) : null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k)};
}
let counter = 0;
const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

test('error codes map browser validation, SMS, verification and creation failures', () => {
  assert.equal(errors.validityCode({valueMissing: true}), 'missing_field');
  assert.equal(errors.validityCode({typeMismatch: true}), 'invalid_format');
  assert.equal(errors.validityCode({patternMismatch: true}), 'invalid_format');
  assert.equal(errors.validityCode({tooShort: true}), 'too_short');
  assert.equal(errors.validityCode({tooLong: true}), 'too_long');
  assert.equal(errors.smsRequestCode({status: 429}), 'rate_limited');
  assert.equal(errors.smsRequestCode({status: 500}), 'send_failed');
  assert.equal(errors.smsRequestCode(new TypeError('Failed to fetch')), 'network_error');
  const sent = 1_000_000;
  assert.equal(errors.verifyCode({status: 403, code: 'otp_expired'}, sent, sent + 60_000), 'invalid_code');
  assert.equal(errors.verifyCode({status: 403, code: 'otp_expired'}, sent, sent + 6 * 60_000), 'code_expired');
  assert.equal(errors.verifyCode({status: 429}, sent, sent), 'rate_limited');
  assert.equal(errors.verifyCode(new TypeError('Failed to fetch'), sent, sent), 'network_error');
  assert.equal(errors.verifyCode(new Error('missing_session'), sent, sent), 'verify_failed');
  assert.equal(errors.createCode({status: 500}), 'server_error');
  assert.equal(errors.createCode({status: 400}), 'invalid_registration');
  assert.equal(errors.createCode({status: 403}), 'unauthorized');
  assert.equal(errors.createCode(new Error('missing_business')), 'save_failed');
  assert.equal(errors.createCode(new TypeError('Failed to fetch')), 'network_error');
});

test('network failures retry a limited number of times with the same event ID', async () => {
  const sent = [];
  let failures = 2;
  const log = errors.create({
    storage: memoryStorage(), newId, getVisit: () => null, sleep: async () => {},
    send: async body => { sent.push(body); if (failures-- > 0) throw new TypeError('Failed to fetch'); },
  });
  assert.equal(await log.report('sms_request', 'send_failed'), true);
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map(b => b.event_id)).size, 1);
  const always = [];
  const failing = errors.create({storage: memoryStorage(), newId, getVisit: () => null, sleep: async () => {},
    send: async body => { always.push(body); throw new TypeError('offline'); }});
  assert.equal(await failing.report('form', 'missing_field', 'owner'), false);
  assert.equal(always.length, 3);
  const rejected = [];
  const invalid = errors.create({storage: memoryStorage(), newId, getVisit: () => null, sleep: async () => {},
    send: async body => { rejected.push(body); const e = new Error('bad'); e.status = 400; throw e; }});
  assert.equal(await invalid.report('form', 'missing_field', 'owner'), false);
  assert.equal(rejected.length, 1, 'client errors are not retried');
});

test('the attempt ID survives a reload and is replaced after success; unknown fields are dropped', async () => {
  const storage = memoryStorage();
  const first = errors.create({storage, newId, getVisit: () => visitId, send: async () => {}});
  const second = errors.create({storage, newId, getVisit: () => visitId, send: async () => {}});
  assert.equal(first.attemptId, second.attemptId);
  second.finished();
  assert.notEqual(second.attemptId, first.attemptId);
  const bodies = [];
  const log = errors.create({storage, newId, getVisit: () => null, send: async b => { bodies.push(b); }});
  await log.report('form', 'invalid_value', 'password');
  assert.equal(bodies[0].field, undefined);
  assert.equal(bodies[0].visit_id, null);
});

async function page({fetch, url = 'https://www.pingitnow.co/business/register/'}) {
  const dom = new JSDOM(fs.readFileSync(path.join(base, 'index.html'), 'utf8'), {url, runScripts: 'outside-only'});
  const {window} = dom;
  const calls = [];
  let now = Date.now();
  window.Date.now = () => now;
  window.setTimeout = () => 0;
  window.clearTimeout = () => {};
  window.fetch = async (target, options) => {
    calls.push({url: target, body: options.body ? JSON.parse(options.body) : null});
    const custom = fetch && await fetch(target, options, calls);
    if (custom) return custom;
    let data;
    if (target.includes('/business_categories?')) data = [{id: categoryId, title_he: 'ציפורניים'}];
    else if (target.endsWith('/registration-maps-config')) data = {enabled: false};
    else if (target.includes('/service_catalog?')) data = [{id: '22222222-2222-4222-8222-222222222222', name: 'לק', default_duration_minutes: 60}];
    else if (target.endsWith('/ping-campaign-track')) data = {data: {expires_at: new Date(now + 86400000).toISOString()}};
    else if (target.endsWith('/auth/v1/otp')) data = {};
    else if (target.endsWith('/auth/v1/verify')) data = {access_token: 'fixture-token'};
    else if (target.endsWith('/register-business-from-web')) data = {id: businessId, sms: 'accepted'};
    else throw new Error('unexpected ' + target);
    return {ok: true, json: async () => data};
  };
  for (const file of ['service-picker.js', 'address-picker.js', 'registration-errors.js', 'registration.js']) {
    window.eval(fs.readFileSync(path.join(base, file), 'utf8'));
  }
  await flush();
  const doc = window.document;
  return {dom, window, doc, calls, advance: ms => { now += ms; },
    errorsSent: () => calls.filter(c => c.url.endsWith('/ping-campaign-track') && c.body.action === 'error').map(c => c.body),
    async fill() {
      const category = doc.querySelector('[name=category]');
      category.value = categoryId; category.dispatchEvent(new window.Event('change')); await flush();
      doc.querySelector('#service-catalog input').click();
      doc.querySelector('.service-row input[type=number]').value = '125';
      for (const [name, value] of Object.entries({owner: 'Fixture Owner', business: 'Fixture Business',
        address: 'Fixture Street 1', phone: '0500000000', instagram: 'fixture'})) doc.querySelector('[name=' + name + ']').value = value;
    },
    submit: async id => { doc.querySelector(id).dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true})); await flush(); },
  };
}
function assertPrivate(bodies) {
  for (const body of bodies) {
    for (const key of Object.keys(body)) assert.ok(allowedKeys.has(key), 'unexpected key ' + key);
    const text = JSON.stringify(body);
    for (const secret of ['0500000000', '+972500000000', '123456', '654321', 'fixture-token', 'Fixture']) {
      assert.ok(!text.includes(secret), 'leaked ' + secret);
    }
  }
}

test('end to end: form errors, SMS failure, wrong code, failed creation, then success on the same attempt', async () => {
  let otpFails = 1;
  let verifyFails = 1;
  let createFails = 1;
  const ctx = await page({url: 'https://www.pingitnow.co/business/register/?ping_visit=' + visitId,
    fetch: async (target) => {
      const fail = (status, data = {}) => ({ok: false, status, json: async () => data});
      if (target.endsWith('/auth/v1/otp') && otpFails-- > 0) return fail(500, {error_code: 'sms_send_failed'});
      if (target.endsWith('/auth/v1/verify') && verifyFails-- > 0) return fail(403, {error_code: 'otp_expired'});
      if (target.endsWith('/register-business-from-web') && createFails-- > 0) return fail(500, {error: 'registration_failed'});
      return null;
    }});
  try {
    // 1. Browser validation before sending: empty required fields.
    assert.equal(ctx.doc.querySelector('#registration').checkValidity(), false);
    await flush();
    const formErrors = ctx.errorsSent().filter(b => b.stage === 'form');
    assert.ok(formErrors.some(b => b.code === 'missing_field' && b.field === 'owner'));
    assert.ok(formErrors.some(b => b.code === 'missing_field' && b.field === 'phone'));
    // Script validation: an invalid phone.
    await ctx.fill();
    ctx.doc.querySelector('[name=phone]').value = '12345';
    await ctx.submit('#registration');
    assert.ok(ctx.errorsSent().some(b => b.stage === 'form' && b.code === 'invalid_format' && b.field === 'phone'));
    // 2. SMS request fails.
    ctx.doc.querySelector('[name=phone]').value = '0500000000';
    await ctx.submit('#registration');
    assert.ok(ctx.errorsSent().some(b => b.stage === 'sms_request' && b.code === 'send_failed'));
    assert.equal(ctx.doc.querySelector('#verification').hidden, true);
    // Second try sends the SMS.
    await ctx.submit('#registration');
    assert.equal(ctx.doc.querySelector('#verification').hidden, false);
    // 3. Wrong code.
    ctx.doc.querySelector('#code').value = '654321';
    await ctx.submit('#verification');
    assert.ok(ctx.errorsSent().some(b => b.stage === 'code_verify' && b.code === 'invalid_code'));
    // 4. Business creation fails after the code was accepted.
    ctx.doc.querySelector('#code').value = '123456';
    await ctx.submit('#verification');
    assert.ok(ctx.errorsSent().some(b => b.stage === 'business_create' && b.code === 'server_error'));
    assert.equal(ctx.doc.querySelector('#success').hidden, true);
    // 5. Retry succeeds; the registration carries the same attempt ID.
    await ctx.submit('#verification');
    assert.equal(ctx.doc.querySelector('#success').hidden, false);
    const sent = ctx.errorsSent();
    const attempts = new Set(sent.map(b => b.attempt_id));
    assert.equal(attempts.size, 1);
    assert.ok(sent.every(b => b.visit_id === visitId));
    const registrations = ctx.calls.filter(c => c.url.endsWith('/register-business-from-web'));
    assert.equal(registrations.at(-1).body.p_attempt_id, [...attempts][0]);
    assert.equal(new Set(sent.map(b => b.event_id)).size, sent.length, 'one event ID per event');
    assertPrivate(sent);
    // Existing campaign measurement still runs.
    const form = ctx.calls.filter(c => c.url.endsWith('/ping-campaign-track') && c.body.action === 'form').map(c => c.body.event);
    assert.ok(form.includes('view') && form.includes('start'));
    // A new registration on this browser gets a new attempt ID.
    assert.notEqual(JSON.parse(ctx.window.localStorage.getItem('ping_business_registration_attempt')).id, [...attempts][0]);
  } finally { ctx.dom.window.close(); }
});

test('expired code, rate limits and short codes are recorded without the code itself', async () => {
  let verifyStatus = 403;
  const ctx = await page({fetch: async (target) => {
    if (target.endsWith('/auth/v1/verify') && verifyStatus) {
      const status = verifyStatus;
      return {ok: false, status, json: async () => ({error_code: status === 403 ? 'otp_expired' : 'over_request_rate_limit'})};
    }
    return null;
  }});
  try {
    await ctx.fill();
    await ctx.submit('#registration');
    ctx.advance(6 * 60_000);
    ctx.doc.querySelector('#code').value = '123456';
    await ctx.submit('#verification');
    verifyStatus = 429;
    await ctx.submit('#verification');
    ctx.doc.querySelector('#code').value = '12';
    await ctx.submit('#verification');
    const codes = ctx.errorsSent().filter(b => b.stage === 'code_verify').map(b => b.code + ':' + (b.field || ''));
    assert.deepEqual(codes, ['code_expired:', 'rate_limited:', 'invalid_format:code']);
    assert.ok(ctx.errorsSent().every(b => b.visit_id === null), 'registration without a campaign');
    assertPrivate(ctx.errorsSent());
  } finally { ctx.dom.window.close(); }
});

test('SMS rate limit and network failure are told apart', async () => {
  let mode = 'limit';
  const ctx = await page({fetch: async (target) => {
    if (!target.endsWith('/auth/v1/otp')) return null;
    if (mode === 'limit') return {ok: false, status: 429, json: async () => ({})};
    throw new TypeError('Failed to fetch');
  }});
  try {
    await ctx.fill();
    await ctx.submit('#registration');
    mode = 'offline';
    await ctx.submit('#registration');
    assert.deepEqual(ctx.errorsSent().map(b => b.code), ['rate_limited', 'network_error']);
  } finally { ctx.dom.window.close(); }
});
