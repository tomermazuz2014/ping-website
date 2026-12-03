(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PingAddressPicker = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function withTimeout(promise, window, ms = 8000) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('address_timeout')), ms);
    })]).finally(() => window.clearTimeout(timer));
  }

  // This is a browser-only API key, restricted to the PING website and Maps APIs.
  // Never pass a server key, Supabase secret or OAuth credential here.
  function loadGoogle(document, apiKey) {
    const window = document.defaultView;
    if (window.google?.maps?.importLibrary) return window.google.maps.importLibrary('places');
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      let settled = false;
      const timer = window.setTimeout(() => finish(new Error('maps_load_timeout')), 8000);
      function finish(error) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (error) reject(error);
        else resolve(window.google.maps.importLibrary('places'));
      }
      window.__pingPlacesReady = () => finish();
      window.gm_authFailure = () => finish(new Error('maps_auth_failed'));
      const query = new URLSearchParams({key: apiKey, loading: 'async', libraries: 'places',
        callback: '__pingPlacesReady', v: 'quarterly', language: 'he', region: 'IL'});
      script.src = 'https://maps.googleapis.com/maps/api/js?' + query;
      script.async = true;
      script.onerror = () => finish(new Error('maps_load_failed'));
      document.head.append(script);
    });
  }

  function create({document, loadConfig, loadPlaces = key => loadGoogle(document, key),
    fetchAddress, debounceMs = 500}) {
    const window = document.defaultView;
    const input = document.querySelector('#business-address');
    const manual = document.querySelector('#manual-address');
    const box = document.querySelector('#address-suggestions');
    const list = document.querySelector('#address-options');
    const status = document.querySelector('#address-status');
    const privacy = document.querySelector('#maps-privacy');
    const attribution = document.querySelector('#address-attribution');
    const field = document.querySelector('#address-field');
    let key;
    let provider;
    let requestController;
    let places;
    let loadingPlaces;
    let token;
    let tokenCreated = 0;
    let timer;
    let generation = 0;
    let results = [];
    let active = -1;
    let selecting = false;
    let available = false;

    function close() {
      box.hidden = true;
      list.replaceChildren();
      results = []; active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function cancel() {
      ++generation;
      window.clearTimeout(timer);
      requestController?.abort();
      requestController = undefined;
      selecting = false;
      close();
    }
    function link(text, href) {
      const node = document.createElement('a');
      node.textContent = text; node.href = href;
      node.target = '_blank'; node.rel = 'noopener noreferrer';
      return node;
    }
    function providerNotice() {
      attribution.hidden = !available;
      privacy.hidden = !available;
      if (!available) return;
      if (provider === 'geoapify') {
        attribution.replaceChildren('Powered by ', link('Geoapify', 'https://www.geoapify.com/'),
          ' · © ', link('OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'));
        privacy.replaceChildren('בחיפוש כתובת, הטקסט שהקלדתם נשלח ל־Geoapify בכפוף ל',
          link('מדיניות הפרטיות', 'https://www.geoapify.com/privacy-policy/'),
          '. בהזנה ידנית החיפוש כבוי.');
      } else {
        attribution.textContent = 'Google Maps';
        privacy.replaceChildren('בחיפוש כתובת, הטקסט שהקלדתם נשלח ל־Google Maps בכפוף ל',
          link('תנאי השירות', 'https://maps.google.com/help/terms_maps/'), ' ול',
          link('מדיניות הפרטיות', 'https://policies.google.com/privacy'),
          '. בהזנה ידנית החיפוש כבוי.');
      }
    }
    async function geoapifySuggestions(query) {
      const controller = new window.AbortController();
      requestController = controller;
      try {
        const params = new URLSearchParams({text: query, lang: 'he', filter: 'countrycode:il',
          limit: '5', format: 'json', apiKey: key});
        const fetcher = fetchAddress || ((...args) => window.fetch(...args));
        const response = await withTimeout(fetcher('https://api.geoapify.com/v1/geocode/autocomplete?' + params,
          {signal: controller.signal, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin'}), window);
        if (!response.ok) {
          const error = new Error('address_search_failed');
          error.quota = response.status === 429;
          throw error;
        }
        const data = await withTimeout(response.json(), window);
        if (!Array.isArray(data.results)) throw new Error('invalid_address_response');
        const seen = new Set();
        return data.results.filter(row => {
          const address = typeof row?.formatted === 'string' ? row.formatted.trim() : '';
          if (row?.country_code !== 'il' || address.length < 3 || address.length > 240 || seen.has(address)) return false;
          seen.add(address); return true;
        }).map(row => ({
          text: {toString: () => row.formatted.trim()},
          // The response already includes the formatted address, so selecting
          // it consumes no extra API request. Only that string enters signup.
          toPlace: () => ({formattedAddress: row.formatted.trim(), fetchFields: async () => {}}),
        }));
      } finally {
        controller.abort();
        if (requestController === controller) requestController = undefined;
      }
    }
    function manualMode(message) {
      cancel();
      token = undefined;
      manual.checked = true;
      input.setAttribute('autocomplete', 'street-address');
      input.removeAttribute('role');
      input.removeAttribute('aria-autocomplete');
      input.removeAttribute('aria-controls');
      input.removeAttribute('aria-expanded');
      status.textContent = message || 'הזינו רחוב, מספר בית ועיר. הכתובת תישמר בדיוק כפי שכתבתם.';
    }
    function automaticMode() {
      cancel();
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-controls', 'address-options');
      input.setAttribute('aria-expanded', 'false');
      status.textContent = '';
    }
    function highlight(index) {
      active = index;
      [...list.children].forEach((node, i) => node.setAttribute('aria-selected', String(i === active)));
      input.setAttribute('aria-activedescendant', 'address-option-' + active);
      list.children[active]?.scrollIntoView?.({block: 'nearest'});
    }
    async function select(prediction) {
      const version = ++generation;
      window.clearTimeout(timer);
      close();
      selecting = true;
      status.textContent = 'בוחרים את הכתובת…';
      try {
        const place = prediction.toPlace();
        // Request only the address the owner needs to complete this form. No map,
        // coordinates, provider response cache or location metadata is persisted.
        await withTimeout(place.fetchFields({fields: ['formattedAddress']}), window);
        if (version !== generation || manual.checked) return;
        const address = String(place.formattedAddress || '').trim();
        if (address.length < 3 || address.length > 240) throw new Error('invalid_address');
        input.value = address;
        status.textContent = 'הכתובת נבחרה. בדקו שמספר הבית נכון; אפשר לערוך ידנית.';
        input.focus();
      } catch {
        if (version === generation) manualMode('לא הצלחנו להשלים את הכתובת. אפשר להמשיך בהזנה ידנית.');
      } finally {
        if (version === generation) selecting = false;
        token = undefined;
      }
    }
    async function search(query, version) {
      try {
        status.textContent = 'מחפשים כתובת…';
        let predictions;
        if (provider === 'geoapify') {
          predictions = await geoapifySuggestions(query);
        } else {
          if (!loadingPlaces) loadingPlaces = withTimeout(loadPlaces(key), window);
          places = await loadingPlaces;
          if (version !== generation || manual.checked) return;
          if (!token || Date.now() - tokenCreated > 180000) {
            token = new places.AutocompleteSessionToken(); tokenCreated = Date.now();
          }
          const response = await withTimeout(places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: query, includedRegionCodes: ['il'], language: 'he', region: 'il', sessionToken: token,
          }), window);
          predictions = (response.suggestions || []).map(row => row.placePrediction).filter(Boolean);
        }
        if (version !== generation || manual.checked || query !== input.value.trim()) return;
        close();
        results = predictions.slice(0, 5);
        for (const [i, prediction] of results.entries()) {
          const row = document.createElement('li');
          row.className = 'address-option'; row.id = 'address-option-' + i;
          row.setAttribute('role', 'option'); row.setAttribute('aria-selected', 'false');
          row.textContent = prediction.text.toString();
          row.addEventListener('pointerdown', event => event.preventDefault());
          row.addEventListener('click', () => select(prediction));
          list.append(row);
        }
        box.hidden = results.length === 0;
        input.setAttribute('aria-expanded', String(results.length > 0));
        status.textContent = results.length
          ? 'בחרו כתובת מהרשימה, או המשיכו בהזנה ידנית.'
          : 'לא נמצאה כתובת. אפשר להוסיף עיר לחיפוש או להמשיך בהזנה ידנית.';
      } catch (error) {
        if (version === generation) {
          loadingPlaces = undefined;
          if (error.quota) { available = false; manual.disabled = true; }
          manualMode('חיפוש הכתובות אינו זמין כרגע. אפשר להמשיך בהזנה ידנית.');
        }
      }
    }
    function changed() {
      cancel();
      if (manual.checked || !available) return;
      const query = input.value.trim();
      if (query.length < 3) { status.textContent = ''; return; }
      const version = generation;
      timer = window.setTimeout(() => search(query, version), debounceMs);
    }
    input.addEventListener('input', changed);
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') { cancel(); return; }
      if (box.hidden || !results.length) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        highlight((active + (event.key === 'ArrowDown' ? 1 : results.length - 1) + results.length) % results.length);
      } else if (event.key === 'Enter') {
        // Choosing a suggestion must never submit the form or send an SMS.
        event.preventDefault();
        if (active >= 0) select(results[active]);
      } else if (event.key === 'Tab') cancel();
    });
    manual.addEventListener('change', () => {
      if (manual.checked) manualMode();
      else if (available) { automaticMode(); changed(); }
      else manualMode('הזינו רחוב, מספר בית ועיר ידנית.');
      input.focus();
    });
    field.addEventListener('focusout', event => {
      if (!selecting && !field.contains(event.relatedTarget)) cancel();
    });

    // Config contains only a referrer-restricted public browser key. Missing or
    // blocked config keeps the original editable field, never blocks signup.
    const ready = withTimeout(Promise.resolve().then(loadConfig), window).then(config => {
      key = config?.browserKey;
      provider = config?.provider || 'google'; // Compatibility with the prior config contract.
      const validKey = provider === 'geoapify' ? /^[a-f0-9]{32}$/i.test(key)
        : provider === 'google' && /^AIza[\w-]{35}$/.test(key);
      available = config?.enabled === true && typeof key === 'string' && validKey;
      providerNotice();
      if (!available) {
        manualMode('הזינו רחוב, מספר בית ועיר ידנית.');
        manual.disabled = true;
      } else if (!manual.checked) automaticMode();
    }).catch(() => {
      manualMode('הזינו רחוב, מספר בית ועיר ידנית.');
      manual.disabled = true;
    });

    return {
      ready,
      getAddress() {
        if (selecting) throw new Error('ממתינים לכתובת שבחרתם. אפשר גם לעבור להזנה ידנית.');
        const address = input.value.trim();
        if (address.length < 3 || address.length > 240) throw new Error('הזינו כתובת עסק מלאה.');
        return address;
      },
      reset() {
        cancel(); token = undefined;
        if (available) { manual.checked = false; automaticMode(); }
        else manualMode('הזינו רחוב, מספר בית ועיר ידנית.');
      },
    };
  }
  return {create, loadGoogle};
});
