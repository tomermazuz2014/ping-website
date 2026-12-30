(() => {
  const api = 'https://gxwquzcmxatcjfwddnzv.supabase.co';
  const key = "sb_publishable_NHKdHIr8VwYogdn6f0H2oQ_7hOhvV1j";
  const form = document.querySelector('#registration');
  const verification = document.querySelector('#verification');
  const status = document.querySelector('#status');
  const send = document.querySelector('#send');
  const confirm = document.querySelector('#confirm');
  const back = document.querySelector('#back');
  const resend = document.querySelector('#resend');
  const code = document.querySelector('#code');
  const category = form.elements.category;
  const emailLink = document.querySelector('#email-link');
  const sendEmail = document.querySelector('#send-email');
  let loginEmail;
  let registration;
  let accessToken;
  let resendAt = 0;
  let resendTimer;
  let sendingCode = false;
  const appScheme = new URL(api).hostname.startsWith('fecmxobnvnwgfsjnvmdb.')
    ? 'ping-business-stagingsim-register' : 'ping-business';
  const businessIdPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const success = document.querySelector('#success');
  const attributionKey = 'ping_business_campaign_visit';
  let campaignVisit = new URLSearchParams(location.search).get('ping_visit');
  if (!businessIdPattern.test(campaignVisit || '')) campaignVisit = null;
  if (!campaignVisit) {
    try {
      const saved = JSON.parse(localStorage.getItem(attributionKey) || 'null');
      if (saved && businessIdPattern.test(saved.visit) && saved.expires > Date.now()) {
        campaignVisit = saved.visit;
      }
    } catch { /* Registration also works with browser storage disabled. */ }
  }

  const referralCode = value => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  form.elements.referral.value = referralCode(new URLSearchParams(location.search).get('ref'));

  async function recordFormEvent(event) {
    if (!campaignVisit) return;
    const visit = campaignVisit;
    try {
      const result = await call('/functions/v1/ping-campaign-track', {
        body: {action: 'form', event, visit_id: visit},
      });
      const expires = Date.parse(result.data?.expires_at);
      if (campaignVisit === visit && Number.isFinite(expires)) {
        localStorage.setItem(attributionKey, JSON.stringify({visit, expires}));
      }
    } catch { /* Measurement never blocks the registration or SMS flow. */ }
  }

  function clearAttribution() {
    try {
      const saved = JSON.parse(localStorage.getItem(attributionKey) || 'null');
      if (saved?.visit === campaignVisit) localStorage.removeItem(attributionKey);
    } catch { /* Storage may be unavailable. */ }
    const cleanUrl = new URL(location.href);
    cleanUrl.searchParams.delete('ping_visit');
    history.replaceState(null, '', cleanUrl);
    campaignVisit = null;
  }

  function showBusiness(id, visit) {
    clearTimeout(resendTimer);
    document.querySelector('#open-business').href =
      appScheme + '://business/registration?id=' + encodeURIComponent(id);
    form.hidden = true;
    verification.hidden = true;
    success.hidden = false;
    success.focus();
    if (businessIdPattern.test(visit || '')) void prepareDownloads(id, visit);
  }

  async function prepareDownloads(id, visit) {
    try {
      const {data} = await call('/functions/v1/ping-campaign-track', {
        body: {action: 'handoff', business_id: id, visit_id: visit},
      });
      if (!data || data.visit_id !== visit || !/^[a-f0-9]{16}$/.test(data.code)) return;
      const ios = new URL(data.ios_url);
      const android = new URL(data.android_url);
      if (ios.protocol !== 'https:' || ios.hostname !== 'apps.apple.com' ||
          android.protocol !== 'https:' || android.hostname !== 'play.google.com') return;
      ios.searchParams.set('ct', data.code);
      ios.searchParams.set('mt', '8');
      if (data.apple_provider_token) ios.searchParams.set('pt', data.apple_provider_token);
      android.searchParams.set('referrer', new URLSearchParams({
        utm_source: 'ping_influencer', utm_campaign: data.code, ping_visit: visit,
      }).toString());
      for (const [selector, url] of [['#download-ios', ios], ['#download-android', android]]) {
        const link = document.querySelector(selector);
        link.href = url.href;
        link.onclick = () => { void call('/functions/v1/ping-campaign-track', {
          body: {action: 'store', visit_id: visit}, keepalive: true,
        }).catch(() => {}); };
      }
      document.querySelector('#open-business').href += '&ping_visit=' + encodeURIComponent(visit);
    } catch { /* Download and business links stay usable if measurement is unavailable. */ }
  }

  const completionParams = new URLSearchParams(location.hash.slice(1));
  const businessFromSms = completionParams.get('open');
  if (businessFromSms && businessIdPattern.test(businessFromSms)) {
    document.querySelector('#success-title').textContent = 'פתיחת העסק ב־PING';
    document.querySelector('#success-message').textContent =
      'פתחו את PING Business והתחברו עם המספר שאימתתם בהרשמה.';
    showBusiness(businessFromSms, completionParams.get('ping_visit'));
    return;
  }

  const requestId = crypto.randomUUID();
  let codeSentAt = 0;
  // Registration errors: stage + fixed code + field name only, never values.
  const errorLog = PingRegistrationErrors.create({
    send: body => call('/functions/v1/ping-campaign-track', {body, keepalive: true}),
    storage: localStorage, newId: () => crypto.randomUUID(), getVisit: () => campaignVisit,
  });
  errorLog.watchValidation(form, 'form');
  errorLog.watchValidation(verification, 'code_verify');
  function fieldError(field, code, run) {
    try { return run(); }
    catch (error) { void errorLog.report('form', code, field); throw error; }
  }
  void recordFormEvent('view');
  const addressPicker = PingAddressPicker.create({
    document,
    loadConfig: () => call('/functions/v1/registration-maps-config'),
  });
  const servicePicker = PingServicePicker.create({
    document, category,
    loadCatalog: id => call('/rest/v1/service_catalog?select=id,name,default_duration_minutes&is_active=eq.true&category_id=eq.' +
      encodeURIComponent(id) + '&order=sort_order,name'),
  });

  async function call(path, {body, token, method = body ? 'POST' : 'GET', keepalive = false} = {}) {
    const headers = {apikey: key};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(api + path, {
      method, headers, keepalive,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error('request_failed');
      error.status = response.status;
      error.code = typeof data.code === 'string' ? data.code : data.error_code;
      throw error;
    }
    return data;
  }

  function updateResend() {
    clearTimeout(resendTimer);
    const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
    resend.disabled = sendingCode || !!accessToken || seconds > 0 || confirm.disabled;
    resend.textContent = sendingCode ? 'שולחים קוד…' : seconds > 0
      ? 'אפשר לשלוח קוד חדש בעוד ' + seconds + ' שניות' : 'שליחת קוד חדש';
    if (seconds > 0) resendTimer = setTimeout(updateResend, 1000);
  }

  function normalizedCode(value) {
    return value.normalize('NFKC').replace(/[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  }
  code.addEventListener('input', () => { code.value = normalizedCode(code.value); });
  code.addEventListener('paste', event => {
    const value = normalizedCode(event.clipboardData?.getData('text') || '');
    if (/^[0-9]{6}$/.test(value)) { event.preventDefault(); code.value = value; }
  });

  async function sendCode() {
    sendingCode = true;
    updateResend();
    try {
      await call('/auth/v1/otp', {body: {phone: registration.p_phone, channel: 'sms', create_user: true}});
      codeSentAt = Date.now();
      resendAt = Date.now() + 60000;
      code.value = '';
      document.querySelector('#verification-phone').textContent = '0' + registration.p_phone.slice(4);
    } catch (error) {
      if (error.status === 429) resendAt = Date.now() + 60000;
      void errorLog.report('sms_request', PingRegistrationErrors.smsRequestCode(error));
      throw error;
    } finally { sendingCode = false; updateResend(); }
  }

  function sendError(error) {
    return error.status === 429
      ? 'נשלחו כמה בקשות ברצף. המתינו דקה לפני בקשת קוד נוסף.'
      : 'לא הצלחנו לשלוח קוד. הפרטים נשמרו בעמוד — נסו שוב בעוד רגע.';
  }

  function details() {
    const d = new FormData(form);
    const value = (name) => String(d.get(name) ?? '').trim();
    const digits = value('phone').replace(/[\s()-]/g, '');
    const phone = digits.startsWith('05') ? '+972' + digits.slice(1) : digits;
    const instagram = fieldError('instagram', 'invalid_format', () => normalizeInstagram(value('instagram')));
    const services = fieldError('services', servicePicker.count && servicePicker.count() === 0
      ? 'missing_field' : 'invalid_value', () => servicePicker.getItems());
    fieldError('phone', 'invalid_format', () => {
      if (!/^\+9725[0-9]{8}$/.test(phone)) throw new Error('הזינו מספר סלולרי ישראלי תקין.');
    });
    fieldError('instagram', 'invalid_format', () => {
      if (!/^[A-Za-z0-9._]{1,30}$/.test(instagram)) throw new Error('הזינו שם משתמש או קישור תקין לאינסטגרם.');
    });
    const address = fieldError('address', 'invalid_value', () => addressPicker.getAddress());
    return {p_request_id: requestId, p_attempt_id: errorLog.attemptId, p_owner_name: value('owner'), p_business_name: value('business'),
      p_address: address, p_phone: phone, p_email: value('email') || null,
      p_instagram: instagram, p_category_id: value('category'), p_service_items: services,
      ...(campaignVisit ? {p_campaign_visit_id: campaignVisit} : {}),
      ...(referralCode(form.elements.referral.value)
        ? {p_referral_code: referralCode(form.elements.referral.value)} : {})};
  }

  function normalizeInstagram(value) {
    let handle = value.trim().replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
    if (/^(https?:\/\/|(?:www\.|m\.)?instagram\.com\/)/i.test(handle)) {
      try {
        const url = new URL(/^https?:\/\//i.test(handle) ? handle : 'https://' + handle);
        if (!['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(url.hostname.toLowerCase())) {
          throw new Error('invalid_host');
        }
        handle = decodeURIComponent(url.pathname).replace(/^\//, '').replace(/\/$/, '');
        if (handle.startsWith('_u/')) handle = handle.slice(3);
      } catch {
        throw new Error('הזינו שם משתמש או קישור לפרופיל אינסטגרם.');
      }
    }
    handle = handle.replace(/^@/, '');
    if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) {
      throw new Error('הזינו שם משתמש או קישור לפרופיל אינסטגרם.');
    }
    return handle;
  }

  call('/rest/v1/business_categories?select=id,title_he&is_active=eq.true&order=sort_order,id')
    .then(rows => {
      category.replaceChildren(new Option('בחרו קטגוריה', ''));
      for (const row of rows) category.add(new Option(row.title_he, row.id));
      send.disabled = !rows.length;
    })
    .catch(() => { status.textContent = 'לא הצלחנו לטעון את הקטגוריות. נסו לרענן את העמוד.'; });

  sendEmail.addEventListener('click', async () => {
    if (!loginEmail || !accessToken || sendEmail.disabled) return;
    sendEmail.disabled = true;
    status.textContent = '';
    try {
      // Update the existing phone account. Never create an email account here.
      await call('/auth/v1/user', {
        method: 'PUT', token: accessToken, body: {email: loginEmail},
      });
      status.textContent = 'בקשת האימות נשלחה. בדקו את האימייל ואשרו את הקישור.';
      emailLink.hidden = true;
      accessToken = undefined;
      loginEmail = undefined;
    } catch {
      status.textContent = 'לא הצלחנו לבקש אימות לאימייל. אפשר עדיין להתחבר עם הטלפון.';
      sendEmail.disabled = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    status.textContent = '';
    try { registration = details(); }
    catch (error) { status.textContent = error.message; return; }
    void recordFormEvent('start');
    send.disabled = true;
    try {
      await sendCode();
      form.hidden = true;
      verification.hidden = false;
      code.focus();
    } catch (error) { status.textContent = sendError(error); }
    finally { send.disabled = false; }
  });

  resend.addEventListener('click', async () => {
    if (resend.disabled || !registration || accessToken || sendingCode) return;
    confirm.disabled = true;
    back.disabled = true;
    status.textContent = '';
    try {
      await sendCode();
      status.textContent = 'שלחנו קוד חדש. השתמשו בקוד האחרון שקיבלתם ב־SMS.';
      code.focus();
    } catch (error) { status.textContent = sendError(error); }
    finally { confirm.disabled = false; back.disabled = false; updateResend(); }
  });

  back.addEventListener('click', () => {
    if (confirm.disabled || accessToken) return;
    verification.hidden = true;
    form.hidden = false;
    code.value = '';
    status.textContent = '';
    form.elements.phone.focus();
  });

  verification.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (confirm.disabled || sendingCode || !registration) return;
    const enteredCode = normalizedCode(code.value);
    if (!accessToken && !/^[0-9]{6}$/.test(enteredCode)) {
      void errorLog.report('code_verify', 'invalid_format', 'code');
      status.textContent = 'הזינו קוד בן 6 ספרות.';
      code.focus();
      return;
    }
    confirm.disabled = true;
    updateResend();
    status.textContent = '';
    let step = accessToken ? 'business_create' : 'code_verify';
    try {
      if (!accessToken) {
        const session = await call('/auth/v1/verify', {
          body: {phone: registration.p_phone, token: enteredCode, type: 'sms'},
        });
        if (!session.access_token) throw new Error('missing_session');
        accessToken = session.access_token;
        code.value = '';
        code.required = false;
        code.disabled = true;
        back.hidden = true;
        resend.hidden = true;
      }
      step = 'business_create';
      const {id, sms, referral} = await call('/functions/v1/register-business-from-web', {
        body: registration, token: accessToken,
      });
      if (typeof id !== 'string' || !businessIdPattern.test(id)) {
        throw new Error('missing_business');
      }
      errorLog.finished();
      loginEmail = registration.p_email;
      emailLink.hidden = !loginEmail;
      if (!loginEmail) accessToken = undefined;
      const completedVisit = registration.p_campaign_visit_id;
      registration = undefined;
      clearAttribution();
      const completedUrl = new URL(location.href);
      completedUrl.hash = new URLSearchParams({open: id,
        ...(completedVisit ? {ping_visit: completedVisit} : {})}).toString();
      history.replaceState(null, '', completedUrl);
      form.reset();
      addressPicker.reset();
      servicePicker.reset();
      showBusiness(id, completedVisit);
      if (sms === 'failed' || sms === 'disabled' || sms === 'limit_reached') {
        status.textContent = 'העסק נוצר. כרגע אי אפשר לשלוח הודעת אישור, אבל אפשר לפתוח את העסק מכאן.';
      }
      if (referral === 'invalid_code') {
        status.textContent = (status.textContent ? status.textContent + ' ' : 'העסק נוצר. ') + 'קוד ההפניה לא זוהה.';
      }
    } catch (error) {
      void errorLog.report(step, step === 'code_verify'
        ? PingRegistrationErrors.verifyCode(error, codeSentAt, Date.now())
        : PingRegistrationErrors.createCode(error));
      status.textContent = accessToken
        ? 'המספר אומת, אבל העסק עדיין לא נוצר. לחצו שוב כדי לנסות.'
        : error.code === 'otp_expired'
          ? 'הקוד פג תוקף או אינו תואם. הזינו את הקוד האחרון שקיבלתם או לחצו על ״שליחת קוד חדש״. פרטי העסק נשמרו בעמוד.'
          : error.status === 429
            ? 'יותר מדי ניסיונות. המתינו דקה ונסו שוב עם הקוד האחרון.'
            : 'לא הצלחנו לאמת את הקוד. בדקו את החיבור ונסו שוב, או בקשו קוד חדש. פרטי העסק נשמרו בעמוד.';
    } finally { confirm.disabled = false; updateResend(); }
  });
})();

