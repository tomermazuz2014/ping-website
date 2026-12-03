(() => {
  const api = 'https://gxwquzcmxatcjfwddnzv.supabase.co';
  const key = "sb_publishable_NHKdHIr8VwYogdn6f0H2oQ_7hOhvV1j";
  const form = document.querySelector('#registration');
  const verification = document.querySelector('#verification');
  const status = document.querySelector('#status');
  const send = document.querySelector('#send');
  const confirm = document.querySelector('#confirm');
  const back = document.querySelector('#back');
  const code = document.querySelector('#code');
  const category = form.elements.category;
  const emailLink = document.querySelector('#email-link');
  const sendEmail = document.querySelector('#send-email');
  let loginEmail;
  let registration;
  let accessToken;
  const appScheme = new URL(api).hostname.startsWith('fecmxobnvnwgfsjnvmdb.')
    ? 'ping-business-stagingsim-register' : 'ping-business';
  const businessIdPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const success = document.querySelector('#success');

  function showBusiness(id) {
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
    if (!response.ok) throw new Error('request_failed');
    return response.json();
  }

  function details() {
    const d = new FormData(form);
    const value = (name) => String(d.get(name) ?? '').trim();
    const digits = value('phone').replace(/[\s()-]/g, '');
    const phone = digits.startsWith('05') ? '+972' + digits.slice(1) : digits;
    const instagram = value('instagram')
      .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
      .replace(/^@/, '').replace(/\/$/, '');
    const services = servicePicker.getItems();
    if (!/^\+9725[0-9]{8}$/.test(phone)) throw new Error('הזינו מספר סלולרי ישראלי תקין.');
    if (!/^[A-Za-z0-9._]{1,30}$/.test(instagram)) throw new Error('הזינו שם משתמש או קישור תקין לאינסטגרם.');
    return {p_request_id: requestId, p_owner_name: value('owner'), p_business_name: value('business'),
      p_address: value('address'), p_phone: phone, p_email: value('email') || null,
      p_instagram: instagram, p_category_id: value('category'), p_service_items: services};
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
    send.disabled = true;
    try {
      await call('/auth/v1/otp', {body: {phone: registration.p_phone, channel: 'sms', create_user: true}});
      form.hidden = true;
      verification.hidden = false;
      code.focus();
    } catch { status.textContent = 'לא הצלחנו לשלוח קוד. נסו שוב בעוד רגע.'; }
    finally { send.disabled = false; }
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
    if (confirm.disabled) return;
    confirm.disabled = true;
    status.textContent = '';
    try {
      if (!accessToken) {
        const session = await call('/auth/v1/verify', {
          body: {phone: registration.p_phone, token: code.value, type: 'sms'},
        });
        if (!session.access_token) throw new Error('missing_session');
        accessToken = session.access_token;
        code.value = '';
        code.required = false;
        code.disabled = true;
        back.hidden = true;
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
      form.reset();
      servicePicker.reset();
      showBusiness(id);
      if (sms === 'failed' || sms === 'disabled' || sms === 'limit_reached') {
        status.textContent = 'העסק נוצר. כרגע אי אפשר לשלוח הודעת אישור, אבל אפשר לפתוח את העסק מכאן.';
      }
    } catch {
      status.textContent = accessToken
        ? 'המספר אומת, אבל העסק עדיין לא נוצר. לחצו שוב כדי לנסות.'
        : 'לא הצלחנו לאמת את הקוד. בדקו אותו או חזרו ובקשו קוד חדש.';
    } finally { confirm.disabled = false; }
  });
})();
