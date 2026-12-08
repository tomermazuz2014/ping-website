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

  function showBusiness(id) {
    clearTimeout(resendTimer);
    document.querySelector('#open-business').href =
      appScheme + '://business/registration?id=' + encodeURIComponent(id);
    form.hidden = true;
    verification.hidden = true;
    success.hidden = false;
    success.focus();
  }

  const businessFromSms = new URLSearchParams(location.hash.slice(1)).get('open');
  if (businessFromSms && businessIdPattern.test(businessFromSms)) {
    document.querySelector('#success-title').textContent = 'פתיחת העסק ב־PING';
    document.querySelector('#success-message').textContent =
      'פתחו את PING Business והתחברו עם המספר שאימתתם בהרשמה.';
    showBusiness(businessFromSms);
    return;
  }

  const requestId = crypto.randomUUID();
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

  async function call(path, {body, token, method = body ? 'POST' : 'GET'} = {}) {
    const headers = {apikey: key};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(api + path, {
      method, headers,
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
      resendAt = Date.now() + 60000;
      code.value = '';
      document.querySelector('#verification-phone').textContent = '0' + registration.p_phone.slice(4);
    } catch (error) {
      if (error.status === 429) resendAt = Date.now() + 60000;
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
    const instagram = normalizeInstagram(value('instagram'));
    const services = servicePicker.getItems();
    if (!/^\+9725[0-9]{8}$/.test(phone)) throw new Error('הזינו מספר סלולרי ישראלי תקין.');
    if (!/^[A-Za-z0-9._]{1,30}$/.test(instagram)) throw new Error('הזינו שם משתמש או קישור תקין לאינסטגרם.');
    return {p_request_id: requestId, p_owner_name: value('owner'), p_business_name: value('business'),
      p_address: addressPicker.getAddress(), p_phone: phone, p_email: value('email') || null,
      p_instagram: instagram, p_category_id: value('category'), p_service_items: services,
      ...(campaignVisit ? {p_campaign_visit_id: campaignVisit} : {})};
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
      status.textContent = 'הזינו קוד בן 6 ספרות.';
      code.focus();
      return;
    }
    confirm.disabled = true;
    updateResend();
    status.textContent = '';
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
      const {id, sms} = await call('/functions/v1/register-business-from-web', {
        body: registration, token: accessToken,
      });
      if (typeof id !== 'string' || !businessIdPattern.test(id)) {
        throw new Error('missing_business');
      }
      loginEmail = registration.p_email;
      emailLink.hidden = !loginEmail;
      if (!loginEmail) accessToken = undefined;
      registration = undefined;
      clearAttribution();
      form.reset();
      addressPicker.reset();
      servicePicker.reset();
      showBusiness(id);
      if (sms === 'failed' || sms === 'disabled' || sms === 'limit_reached') {
        status.textContent = 'העסק נוצר. כרגע אי אפשר לשלוח הודעת אישור, אבל אפשר לפתוח את העסק מכאן.';
      }
    } catch (error) {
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

