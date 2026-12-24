// Live calculator runner (progressive enhancement: the default result is already in the HTML).
// It only reads the form, calls the engine and prints the engine's numbers. No formula lives here.
import { fmt, render } from '../../engine/format.js';
import { errorMessage, noticeCode } from '../../engine/messages.js';

const ver = new URL(import.meta.url).searchParams.get('ver') || '';

async function init(form) {
  const cfgEl = form.querySelector('.wl-config');
  if (!cfgEl) return;
  const cfg = JSON.parse(cfgEl.textContent);
  // Each module has its own ?ver= (WL-288), from the page config; the tool script's own ver if the page has none.
  const q = (k) => `?ver=${cfg.v?.[k] || ver}`;
  const hasList = cfg.fields.some((f) => f.type === 'loads');
  // The appliance list, the N6 live forecast, the N11 diagram and the result tables live in their own modules, loaded
  // only where used; the forecast/diagram/table module only when first needed, so it is off the start-up path (WL-136).
  const [mod, list] = await Promise.all([import(`../../engine/${cfg.module}${q('m')}`), hasList && import(`./wattlyst-loads.js${q('l')}`)]);
  let x;
  const extra = () => (x ||= import(`./wattlyst-extra.js${q('x')}`));
  const calc = mod[cfg.calc];
  if (typeof calc !== 'function') return;
  // Google Analytics reads a form's address (the page address when it has none): keep ?load= out of it (WL-312).
  form.action = location.pathname;
  const errorEl = form.querySelector('.wl-error');
  const results = form.querySelector('.wl-results');
  const howEl = form.parentElement.querySelector('[data-wl-how]');
  const el = (name) => form.elements.namedItem(name);
  const lists = {};
  let show, setWa;
  // Roman Urdu: the words inside engine-built values (labels-ur.json _words) swap with the toggle (audit 2026-12-13 WL-280).
  const W = cfg.rtable?.words;
  const loc = (v) => (W && form.dataset.lang == 'ur' ? Object.keys(W).reduce((t, k) => t.split(k).join(W[k]), v) : v);
  for (const f of cfg.fields) if (f.type === 'loads') lists[f.name] = list.loadsField(form, f, cfg, (focus) => show && show(focus));

  let live = null;
  let liveFailed = false;
  const read = () => {
    const inputs = { ...cfg.fixed };
    if (live && live.city === el('city')?.value) Object.assign(inputs, { gti_wm2: live.gti, forecast_date: live.date });
    for (const f of cfg.fields) {
      if (lists[f.name]) { inputs[f.name] = lists[f.name].rows(); continue; }
      const input = el(f.name);
      if (!input) continue;
      if (f.type === 'checkbox') inputs[f.name] = input.checked;
      else if (input.value.trim() !== '') inputs[f.name] = input.value.trim();
    }
    return inputs;
  };

  const fieldEl = (name, code) => {
    // Errors on a list row come back as loads with the row in the code (load_<row>_<column>_...); point at that cell.
    if (lists[name]) {
      const box = form.querySelector(`[data-wl-loads="${name}"]`);
      const m = /^load_(\d+)_([a-z]+)_/.exec(code);
      const tr = m && box.querySelectorAll('tbody tr')[m[1]];
      return (tr && (tr.querySelector(`[data-k="${m[2]}"]`) || tr.querySelector('[data-k="watts"]'))) || box.querySelector('select');
    }
    return el(name);
  };
  const share = form.querySelector('.wl-share');
  // The N11 diagram or the N17/N18 result table (a page has at most one): hidden on an error, redrawn on a result.
  const diagram = form.querySelector('[data-wl-diagram],[data-wl-rtable]');

  // One element carries an error (red, role=alert) or a notice on a valid result (amber, role=status) (audit WL-54, WL-61).
  const say = (text, isError) => {
    errorEl.textContent = text;
    errorEl.hidden = !text;
    errorEl.classList.toggle('wl-notice', !isError);
    errorEl.setAttribute('role', isError ? 'alert' : 'status');
  };
  show = (pushState) => {
    form.querySelector('.wl-err-row')?.remove();
    const out = calc(read(), cfg.data);
    form.querySelectorAll('[aria-invalid]').forEach((n) => {
      n.removeAttribute('aria-invalid');
      const ids = (n.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== errorEl.id);
      if (ids.length) n.setAttribute('aria-describedby', ids.join(' ')); else n.removeAttribute('aria-describedby');
    });
    // The message box sits above the results; an error on Calculate moves it under the wrong field, so it is seen on a phone (WL-197).
    results.before(errorEl);
    if (!out.ok) {
      say(errorMessage(out.error, { fields: cfg.fields, texts: cfg.msg, limit: out.limit }), true);
      results.hidden = true;
      if (howEl) howEl.hidden = true;
      // Nothing from the last good result stays on screen or in a shared link (audit WL-30).
      if (share) share.hidden = true;
      if (diagram) diagram.hidden = true;
      // Tie the message to the wrong field and move focus there (WCAG 3.3.1, build-plan Phase 2).
      const bad = out.field && fieldEl(out.field, out.error);
      if (bad && bad.setAttribute) {
        const adv = bad.closest('details');
        if (adv) adv.open = true; // a field under "Advanced settings" must be visible before it takes focus
        bad.setAttribute('aria-invalid', 'true');
        bad.setAttribute('aria-describedby', `${bad.getAttribute('aria-describedby') || ''} ${errorEl.id}`.trim());
        // Only on Calculate or a pick: moving it when a typed field loses focus would shift the button under the
        // pointer and swallow the click (WL-90).
        if (pushState) {
          // In an appliance list it goes in a full-width row right under the wrong row, so it is seen next to it (WL-266).
          const tr = bad.closest('tr');
          if (tr) {
            const e = document.createElement('tr');
            e.className = 'wl-err-row';
            const td = e.insertCell();
            td.colSpan = 9;
            td.append(errorEl);
            tr.after(e);
          } else bad.closest('.wl-field')?.append(errorEl);
          bad.focus();
        }
      }
      return;
    }
    results.hidden = false;
    if (share) share.hidden = false;
    if (diagram) diagram.hidden = false;
    // Warning flags (size above the standard list, solar above the sanctioned load) print a notice, not a blank.
    const notice = noticeCode(out) || (liveFailed && out.source === 'typical' ? 'forecast_unavailable' : '');
    say(notice ? errorMessage(notice, { texts: cfg.msg }) : '');
    for (const o of cfg.outputs) {
      const node = results.querySelector(`[data-out="${o.key}"] .wl-val`);
      if (!node) continue;
      // An optional result the inputs leave out (N6 value with no tariff) hides its card instead of printing n/a (WL-31).
      // An Urdu page prints a yes/no flag in Urdu (o.yn from the build).
      node.textContent = o.yn && typeof out[o.key] == 'boolean' ? o.yn[out[o.key] ? 0 : 1] : loc(fmt(out[o.key], o.spec));
      node.closest('.wl-result').hidden = !node.textContent;
    }
    if (diagram && cfg.diagram === 'battery_grid') extra().then((e) => e.drawGrid(diagram, Math.round(out.n_series), Math.round(out.n_parallel)));
    if (howEl && cfg.how) {
      const text = render(form.dataset.lang === 'ur' && cfg.how_ur ? cfg.how_ur : cfg.how, { in: out, out, d: cfg.data.defaults, data: cfg.data });
      howEl.hidden = text === null;
      if (text !== null) howEl.textContent = text;
    }
    if (cfg.rtable) extra().then((e) => e.drawTable(diagram, out, cfg.rtable, fmt, render, loc, form.dataset.lang == 'ur'));
    // The browser's own replaceState, not the one Google Analytics wraps: its history listener would send the inputs
    // in ?load= to Google and count a second page view (WL-312).
    if (pushState) History.prototype.replaceState.call(history, null, '', shareUrl(window.location.href));
    // The WhatsApp link's address follows every printed result, not only a tap, so a long-press copy or a new tab sends it too (WL-245).
    setWa?.();
  };

  // The ?load= link that reproduces the current inputs (only filled fields; the canonical stays clean). Inside an
  // embed it points at the full tool page (the canonical), not the noindex /embed/ URL (audit WL-32).
  const home = (document.body.hasAttribute('data-wl-embed') && document.querySelector('link[rel="canonical"]')?.href) || '';
  const shareUrl = (href = home || window.location.href) => {
    const load = cfg.fields
      .map((f) => {
        if (lists[f.name]) return `${f.name}:${encodeURIComponent(lists[f.name].encode())}`;
        const v = f.type === 'checkbox' ? (el(f.name)?.checked ? '1' : '') : el(f.name)?.value.trim();
        return v ? `${f.name}:${encodeURIComponent(v)}` : '';
      })
      .filter(Boolean)
      .join(',');
    const url = new URL(href);
    url.search = load ? `?load=${load}` : '';
    return url.href;
  };

  // Share bar: Save as PDF (the browser's print dialog, with a print stylesheet), WhatsApp (results + link), Copy link.
  if (share) {
    share.hidden = false;
    const note = share.querySelector('.wl-share-note');
    const summary = () => [...results.querySelectorAll('.wl-result:not([hidden])')].map((r) => `${r.querySelector('.wl-result-label').textContent}: ${r.querySelector('output').textContent.trim()}`).join('\n');
    share.querySelector('[data-wl-share="print"]').addEventListener('click', () => { show(true); document.querySelector('.wl-more-steps')?.setAttribute('open', ''); window.print(); });
    const wa = share.querySelector('[data-wl-share="whatsapp"]');
    setWa = () => { wa.href = `https://wa.me/?text=${encodeURIComponent(`${cfg.h1} (Wattlyst)\n${summary()}\n${shareUrl()}`)}`; };
    setWa();
    // The link holds the inputs and results: the click never reaches Google Analytics' outbound-link listener (WL-312).
    wa.addEventListener('click', (e) => e.stopPropagation());
    share.querySelector('[data-wl-share="copy"]').addEventListener('click', async () => {
      show(true);
      try { await navigator.clipboard.writeText(shareUrl()); note.textContent = note.dataset.ok || 'Link copied.'; } catch { note.textContent = shareUrl(); }
    });
    // Roman Urdu result labels (and the "how" text when the page has one); the choice is remembered on this device.
    const lang = share.querySelector('[data-wl-lang]');
    if (lang) {
      const apply = (ur) => {
        lang.setAttribute('aria-pressed', String(ur));
        lang.textContent = ur ? 'English' : 'Roman Urdu';
        form.querySelectorAll('[data-ur]').forEach((l) => { l.textContent = ur ? l.dataset.ur : l.dataset.en; });
        form.dataset.lang = ur ? 'ur' : 'en';
        show(false);
      };
      lang.addEventListener('click', () => {
        const ur = form.dataset.lang !== 'ur';
        try { localStorage.setItem('wl-lang', ur ? 'ur' : 'en'); } catch {}
        apply(ur);
      });
      let saved = null;
      try { saved = localStorage.getItem('wl-lang'); } catch {}
      if (saved === 'ur') apply(true);
    }
  }

  // ?load=name:value,name:value restores a shared result. Only known fields and listed options are used. Read from the
  // raw query: each value is encoded once, so a typed "18%" or "1,500" survives; a broken pair is skipped (audit WL-06).
  const load = /[?&]load=([^&#]*)/.exec(window.location.search)?.[1];
  if (load) {
    let changed = false;
    for (const pair of load.split(',')) {
      const i = pair.indexOf(':');
      if (i < 1) continue;
      const name = pair.slice(0, i);
      const f = cfg.fields.find((x) => x.name === name);
      if (!f) continue;
      let value;
      try { value = decodeURIComponent(pair.slice(i + 1)); } catch { continue; }
      if (lists[name]) {
        const rows = lists[name].decode(value.slice(0, 2000));
        if (rows.length) { lists[name].set(rows); changed = true; }
        continue;
      }
      value = value.slice(0, 40);
      const input = el(name);
      if (!input) continue;
      if (f.type === 'checkbox') input.checked = value === '1';
      else if (f.options) { if (f.options.includes(value)) input.value = value; else continue; }
      else input.value = value;
      changed = true;
    }
    // A shared link opens at the plan or result it shares, not under the default answer above it (WL-267).
    if (changed) { show(false); (form.querySelector('.wl-out') || results).scrollIntoView(); }
  }

  if (cfg.live === 'open_meteo') {
    const getLive = async () => {
      const city = el('city')?.value;
      const c = cfg.data.cities?.[city];
      if (!c?.lat) return;
      const f = await (await extra()).forecastFor(c, cfg.data.defaults.forecast_tilt_deg);
      liveFailed = !f;
      if (el('city').value !== city) return;
      if (f) live = { ...f, city };
      show(false);
    };
    el('city')?.addEventListener('change', getLive);
    getLive();
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); show(true); });
  // Every committed change recalculates, typed or picked, in a list row or not (audit WL-35); only a pick moves
  // focus to an error, so leaving a typed field never pulls the cursor back.
  form.addEventListener('change', (e) => { if (!e.target.closest('.wl-loads')) show(e.target.tagName === 'SELECT' || e.target.type === 'checkbox'); });
}

// A calculator that fails to start says so instead of failing silently (audit WL-06).
document.querySelectorAll('form[data-wl-tool]').forEach((form) => {
  init(form).catch((e) => {
    console.error(e);
    const box = form.querySelector('.wl-error');
    if (box) { box.textContent = errorMessage('calculator_failed'); box.hidden = false; }
  });
});

// Inside an embed iframe: tell the host page our height so the script embed can fit it (wattlyst-embed.js).
if (document.body.hasAttribute('data-wl-embed') && window.parent !== window && 'ResizeObserver' in window) {
  new ResizeObserver(() => window.parent.postMessage({ wattlyst: 'height', h: document.documentElement.scrollHeight }, '*')).observe(document.body);
}

// Lookup filter and embed code boxes live in their own small module, so tool pages do not download them.
if (document.querySelector('[data-wl-lookup], [data-wl-copy]')) import(`./wattlyst-page.js?ver=${document.querySelector('[data-wl-pv]').dataset.wlPv}`);
