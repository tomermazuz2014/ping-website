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

  function create({document, loadConfig, loadPlaces = key => loadGoogle(document, key), debounceMs = 400}) {
    const window = document.defaultView;
    const input = document.querySelector('#business-address');
    const manual = document.querySelector('#manual-address');
    const box = document.querySelector('#address-suggestions');
    const list = document.querySelector('#address-options');
    const status = document.querySelector('#address-status');
    const privacy = document.querySelector('#maps-privacy');
    const field = document.querySelector('#address-field');
    let key;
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
      selecting = false;
      close();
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
        if (!loadingPlaces) loadingPlaces = withTimeout(loadPlaces(key), window);
        places = await loadingPlaces;
        if (version !== generation || manual.checked) return;
        if (!token || Date.now() - tokenCreated > 180000) {
          token = new places.AutocompleteSessionToken(); tokenCreated = Date.now();
        }
        const response = await withTimeout(places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: query, includedRegionCodes: ['il'], language: 'he', region: 'il', sessionToken: token,
        }), window);
        if (version !== generation || manual.checked || query !== input.value.trim()) return;
        close();
        results = (response.suggestions || []).map(row => row.placePrediction).filter(Boolean).slice(0, 5);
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
      } catch {
        if (version === generation) {
          loadingPlaces = undefined;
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
      available = config?.enabled === true && typeof key === 'string' && /^AIza[\w-]{35}$/.test(key);
      privacy.hidden = !available;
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
