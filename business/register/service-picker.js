(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PingServicePicker = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function normalizeServices(rows) {
    if (!rows.length || rows.length > 20) throw new Error('בחרו בין שירות אחד ל־20 שירותים.');
    const names = new Set();
    return rows.map(row => {
      const name = String(row.name || '').trim();
      const priceText = String(row.price).trim().replace(',', '.');
      const durationText = String(row.duration_minutes).trim();
      if (!name || name.length > 100) throw new Error('הזינו שם שירות באורך של עד 100 תווים.');
      if (names.has(name.toLowerCase())) throw new Error('השירות ״' + name + '״ מופיע יותר מפעם אחת.');
      names.add(name.toLowerCase());
      if (!/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(priceText) || Number(priceText) > 999999.99 ||
          (row.is_free === true) !== (Number(priceText) === 0)) {
        throw new Error('הגדירו מחיר תקין עבור ״' + name + '״. לשירות ללא תשלום סמנו ״שירות חינמי״.');
      }
      if (!/^[0-9]{1,4}$/.test(durationText) || Number(durationText) < 1 || Number(durationText) > 1440) {
        throw new Error('הגדירו משך שירות בין דקה אחת ל־1,440 דקות עבור ״' + name + '״.');
      }
      return {
        catalog_id: row.catalog_id || null, name, price: Number(priceText),
        duration_minutes: Number(durationText), is_free: row.is_free === true,
      };
    });
  }

  function create({document, category, loadCatalog}) {
    const catalog = document.querySelector('#service-catalog');
    const selectedList = document.querySelector('#selected-services');
    const message = document.querySelector('#catalog-status');
    const add = document.querySelector('#add-service');
    const retry = document.querySelector('#retry-services');
    const selected = new Map();
    const checkboxes = new Map();
    const cache = new Map();
    let sequence = 0;
    let requestVersion = 0;

    function element(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }
    function label(text, input) {
      const node = element('label', '', text);
      node.append(input);
      return node;
    }
    function numberInput(value, min, max, step) {
      const input = element('input');
      input.type = 'number';
      input.inputMode = step === '1' ? 'numeric' : 'decimal';
      input.min = min; input.max = max; input.step = step;
      input.required = true; input.dir = 'ltr'; input.value = value;
      return input;
    }
    function refreshAdd() { add.disabled = !category.value || selected.size >= 20; }
    function remove(key) {
      const row = selected.get(key);
      if (!row) return;
      row.node.remove();
      selected.delete(key);
      if (checkboxes.has(key)) checkboxes.get(key).checked = false;
      refreshAdd();
    }
    function choose(service) {
      const key = service ? service.id : 'custom-' + (++sequence);
      if (selected.has(key)) return;
      if (selected.size >= 20) {
        message.textContent = 'אפשר לבחור עד 20 שירותים. הסירו שירות לפני הוספה.';
        if (checkboxes.has(key)) checkboxes.get(key).checked = false;
        return;
      }
      const node = element('div', 'service-row');
      const heading = element('div', 'service-heading');
      let name;
      if (service) heading.append(element('strong', '', service.name));
      else {
        name = element('input');
        name.type = 'text'; name.maxLength = 100; name.required = true;
        name.placeholder = 'לדוגמה: טיפול מיוחד';
        heading.append(label('שם השירות', name));
      }
      const removeButton = element('button', 'remove-service', 'הסרה');
      removeButton.type = 'button';
      removeButton.setAttribute('aria-label', service ? 'הסרת ' + service.name : 'הסרת שירות אחר');
      removeButton.addEventListener('click', () => remove(key));
      heading.append(removeButton);
      const fields = element('div', 'service-fields');
      const price = numberInput('', '0.01', '999999.99', '0.01');
      price.placeholder = 'למשל 150';
      const duration = numberInput(String(service?.default_duration_minutes || 30), '1', '1440', '1');
      fields.append(label('מחיר (₪)', price), label('משך השירות (דקות)', duration));
      const free = element('input');
      free.type = 'checkbox';
      const freeLabel = element('label', 'free-service');
      freeLabel.append(free, document.createTextNode('שירות חינמי'));
      let paidPrice = '';
      free.addEventListener('change', () => {
        if (free.checked) { paidPrice = price.value; price.value = '0'; }
        else price.value = paidPrice;
        price.disabled = free.checked;
        price.required = !free.checked;
      });
      node.append(heading, fields, freeLabel);
      selectedList.append(node);
      selected.set(key, {node, service, name, price, duration, free});
      refreshAdd();
      if (name) name.focus();
    }
    async function load() {
      const version = ++requestVersion;
      const id = category.value;
      for (const [key, row] of selected) if (row.service) remove(key);
      catalog.replaceChildren(); checkboxes.clear(); retry.hidden = true;
      refreshAdd();
      if (!id) { message.textContent = 'בחרו קטגוריה כדי לראות את השירותים.'; return; }
      message.textContent = 'טוענים שירותים…';
      try {
        const rows = cache.has(id) ? cache.get(id) : await loadCatalog(id);
        if (version !== requestVersion) return;
        if (!Array.isArray(rows) || rows.some(s => !s.id || typeof s.name !== 'string')) throw new Error('invalid_catalog');
        cache.set(id, rows);
        for (const service of rows) {
          const option = element('label', 'service-option');
          const checkbox = element('input');
          checkbox.type = 'checkbox';
          checkboxes.set(service.id, checkbox);
          checkbox.addEventListener('change', () => checkbox.checked ? choose(service) : remove(service.id));
          option.append(checkbox, document.createTextNode(service.name));
          catalog.append(option);
        }
        message.textContent = rows.length
          ? 'אפשר לבחור כמה שירותים ולהוסיף שירותים משלכם.'
          : 'עדיין אין רשימת שירותים לקטגוריה הזאת. הוסיפו את השירותים שלכם כאן.';
      } catch {
        if (version !== requestVersion) return;
        message.textContent = 'לא הצלחנו לטעון שירותים. אפשר לנסות שוב או להוסיף שירות בעצמכם.';
        retry.hidden = false;
      }
    }
    category.addEventListener('change', load);
    add.addEventListener('click', () => { if (!add.disabled) choose(null); });
    retry.addEventListener('click', load);
    return {
      count: () => selected.size,
      getItems: () => normalizeServices(Array.from(selected.values(), row => ({
        catalog_id: row.service?.id || null, name: row.service?.name || row.name.value,
        price: row.price.value, duration_minutes: row.duration.value, is_free: row.free.checked,
      }))),
      reset: () => {
        ++requestVersion; selected.clear(); checkboxes.clear();
        selectedList.replaceChildren(); catalog.replaceChildren();
        retry.hidden = true; refreshAdd();
      },
    };
  }
  return {create, normalizeServices};
});
