// Kerbside outside the Claude app: cards and pictures live in this browser's own storage, and scanning can use the visitor's own Claude API key.
(() => {
  if (window.claude?.use) return;
  const DB = 'kerbside-web', KEY = 'kerbside-api-key', FREE = 'kerbside-free-ai';
  const open = new Promise((ok, no) => { const q = indexedDB.open(DB, 1); q.onupgradeneeded = () => { q.result.createObjectStore('cards'); q.result.createObjectStore('pics'); }; q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const tx = async (store, mode, f) => { const d = await open; return new Promise((ok, no) => { const t = d.transaction(store, mode), r = f(t.objectStore(store)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error || Error('storage')); }); };
  let watch = null; const plain = v => JSON.parse(JSON.stringify(v));
  const all = async () => { const d = await open; return new Promise((ok, no) => { const o = [], c = d.transaction('cards').objectStore('cards').openCursor(); c.onsuccess = () => { const k = c.result; if (!k) return ok(o); o.push([String(k.key), k.value]); k.continue(); }; c.onerror = () => no(c.error); }); };
  const tell = async () => { if (!watch) return; try { const l = await all(); watch[0]({ docs: l.map(([id, v]) => ({ id, data: () => v })) }); } catch (e) { watch[1]?.(e); } };
  const col = { onSnapshot(f, bad) { watch = [f, bad]; tell(); return () => { watch = null; }; }, doc: k => ({ async set(v) { await tx('cards', 'readwrite', s => s.put(plain(v), k)); await tell(); }, async update(v) { const old = await tx('cards', 'readonly', s => s.get(k)) || {}; await tx('cards', 'readwrite', s => s.put({ ...old, ...plain(v) }, k)); await tell(); }, async delete() { await tx('cards', 'readwrite', s => s.delete(k)); await tell(); } }) };
  const urls = new Map(), getKey = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const assets = { async upload(b) { const id = 'local-' + crypto.randomUUID(); await tx('pics', 'readwrite', s => s.put(b, id)); urls.set(id, URL.createObjectURL(b)); return { id }; }, async delete(id) { await tx('pics', 'readwrite', s => s.delete(id)); } };
  const ready = (async () => { try { const d = await open; await new Promise(ok => { const c = d.transaction('pics').objectStore('pics').openCursor(); c.onsuccess = () => { const k = c.result; if (!k) return ok(); urls.set(String(k.key), URL.createObjectURL(k.value)); k.continue(); }; c.onerror = () => ok(); }); navigator.storage?.persist?.(); } catch { /* private window: nothing stored yet */ } })();
  const b64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(b); });
  // Free scanning without a key: Puter lets a signed-in visitor use AI models on their own free Puter allowance.
  // Its script is only loaded once somebody chooses it.
  let puterP = null; const free = () => { try { return localStorage.getItem(FREE) === '1'; } catch { return false; } };
  const loadPuter = () => puterP ??= new Promise((ok, no) => { const e = document.createElement('script'); e.src = 'https://js.puter.com/v2/'; e.onload = () => window.puter?.ai ? ok(window.puter) : no({ code: 'offline' }); e.onerror = () => { puterP = null; e.remove(); no({ code: 'offline' }); }; document.head.append(e); });
  const dataUrl = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(b); });
  const pick = t => { const a = t.indexOf('{'), z = t.lastIndexOf('}'); if (a < 0 || z < a) throw { code: 'failed' }; return JSON.parse(t.slice(a, z + 1)); };
  async function askPuter(prompt, o) {
    const P = await loadPuter(); if (!P.auth.isSignedIn()) throw { code: 'key_signin' };
    const pics = await Promise.all((o.images || []).map(dataUrl)), go = tools => Promise.race([pics.length ? P.ai.chat(prompt, pics, false, { model: 'gpt-6-luna', ...(tools ? { tools: [{ type: 'web_search' }] } : {}) }) : P.ai.chat(prompt, { model: 'gpt-6-luna', ...(tools ? { tools: [{ type: 'web_search' }] } : {}) }), new Promise((_, no) => o.signal?.addEventListener('abort', () => no({ code: 'cancelled' }), { once: true }))]);
    const why = e => { const m = [e?.code, e?.message, e?.error?.code, e?.error?.message, typeof e?.error === 'string' ? e.error : ''].join(' '); return e?.code === 'cancelled' ? 'cancelled' : /insufficient|usage|quota|fund|credit|allowance|limit/i.test(m) ? 'free_limited' : /auth|token|sign|login|401/i.test(m) ? 'key_signin' : /network|fetch|offline/i.test(m) ? 'offline' : 'failed'; };
    let j; try { j = await go(!!o.webSearch); } catch (e) { const c = why(e); if (c !== 'failed' || !o.webSearch) throw { code: c, message: e?.message || e?.error?.message }; try { j = await go(false); } catch (f) { throw { code: why(f), message: f?.message || f?.error?.message }; } } // some models can't search: ask once more without
    if (j?.success === false || j?.error) throw { code: why(j) }; const c = j?.message?.content ?? j; return pick(typeof c === 'string' ? c : Array.isArray(c) ? c.map(q => q?.text || '').join('') : String(j));
  }
  const sample = {
    limits: async () => ({ images: { maxCount: 3 }, webSearch: { maxSearches: 5 }, eco: !getKey() && free() }), // eco: go easy on a free allowance
    async json(prompt, o = {}) {
      const key = getKey(); if (!key && free()) return askPuter(prompt, o); if (!key) throw { code: 'no_key' };
      const content = []; for (const b of o.images || []) content.push({ type: 'image', source: { type: 'base64', media_type: b.type || 'image/jpeg', data: await b64(b) } }); content.push({ type: 'text', text: prompt });
      const messages = [{ role: 'user', content }], body = { model: 'claude-sonnet-5-6', max_tokens: 16000, messages }; if (o.webSearch) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }];
      for (let i = 0; i < 4; i++) {
        let r; try { r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: o.signal, headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify(body) }); } catch (e) { throw { code: o.signal?.aborted ? 'cancelled' : 'offline' }; }
        const j = await r.json().catch(() => null); if (!r.ok) { const m = j?.error?.message || ''; throw { code: r.status === 401 || r.status === 403 ? 'bad_key' : /credit|billing/i.test(m) || r.status === 402 ? 'no_credit' : r.status === 429 ? 'rate_limited' : 'failed', message: m }; }
        if (j.stop_reason === 'refusal') throw { code: 'refused' }; if (j.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: j.content }); continue; }
        const t = j.content.filter(c => c.type === 'text').map(c => c.text).join(''), a = t.indexOf('{'), z = t.lastIndexOf('}'); if (a < 0 || z < a) throw { code: 'failed' }; return JSON.parse(t.slice(a, z + 1));
      } throw { code: 'failed' };
    },
  };
  const downloads = { async save({ filename, data }) { const f = new File([data], filename, { type: data.type || 'application/octet-stream' }); if (/iPhone|iPad|Android/.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e?.name === 'AbortError') throw { code: 'cancelled' }; } } const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); } };
  const parts = { user: { id: async () => 'me' }, db: { collection: () => col }, assets, sample, downloads };
  window.claude = { use: async n => { if (n === 'db' || n === 'assets') await ready; return parts[n] || null; }, blob: id => urls.get(id) };
  addEventListener('DOMContentLoaded', () => {
    const tip = document.getElementById('tip'), box = document.createElement('div'); box.id = 'keybox'; box.innerHTML = '<h2>Scanning on this site</h2><p><b>Free, no key needed.</b> Sign in with a free Puter account and scan right here. Puter is a separate service that gives each account a limited free AI allowance, and one car uses several requests. Your car photos are sent to Puter and the AI company it uses. Puter is for people 13 and older, or older where your local rules say so.</p><div class="row"><button id="pf">Set up free scanning</button><button id="px">Stop using Puter</button></div><p id="pn" role="status"></p><p>You can also scan in the Claude app, save your garage file on the Progress tab there, and open it on the Progress tab here.</p><details><summary>Or use your own Claude API key</summary><p>An API key is paid and separate from a Claude subscription. It stays on this device and is only sent to Claude. Set a spending limit on it, and don\'t add it on a shared device.</p><input id="kv" type="password" autocomplete="off" spellcheck="false" placeholder="Claude API key" aria-label="Claude API key"><div class="row"><button id="ks">Save key</button><button id="kr">Remove key</button></div><p id="kn" role="status"></p></details>';
    tip.after(box); const $ = i => document.getElementById(i), note = t => { $('kn').textContent = t; }; if (getKey()) note('A key is saved on this device.');
    const say = t => { $('pn').textContent = t; }, setFree = v => { try { v ? localStorage.setItem(FREE, '1') : localStorage.removeItem(FREE); } catch { /* private window */ } };
    // the sign-in window only opens straight from a tap, so the script is fetched on the first tap and the second one signs in
    let P = null; const state = () => { const on = !!P && P.auth.isSignedIn(); $('pf').textContent = !P ? 'Set up free scanning' : on ? 'Free scanning is on' : 'Sign in to Puter'; $('pf').disabled = on && free(); if (on && free()) say('Signed in. You can scan now.'); };
    const get = async quiet => { if (!quiet) say('Getting it ready…'); try { P = await loadPuter(); state(); if (!P.auth.isSignedIn()) say('Ready. Tap Sign in to Puter.'); } catch { if (!quiet) say("Couldn't reach Puter. Check your connection and try again."); } };
    $('pf').onclick = async () => { if (!P) { await get(); if (P?.auth.isSignedIn()) { setFree(true); state(); } return; } if (P.auth.isSignedIn()) { setFree(true); return state(); } const w = P.auth.signIn(); say('Finish signing in on the Puter page…'); try { await w; setFree(true); state(); } catch { say("That sign-in didn't finish. If no page opened, open this site in Safari or Chrome instead of the Home Screen icon and try there."); } };
    $('px').onclick = () => { setFree(false); try { P?.auth.signOut(); } catch { /* already out */ } say('Puter is off.'); state(); }; if (free()) get(true);
    $('ks').onclick = () => { const v = $('kv').value.trim(); if (!v) return note('Paste a key first.'); try { localStorage.setItem(KEY, v); $('kv').value = ''; note('Saved on this device. You can scan now.'); } catch { note("This browser won't store it."); } }; $('kr').onclick = () => { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } note('Key removed.'); };
  });
  // Updates: look for one on opening and on coming back to the app, then switch to it at once unless a drive or a scan is going on.
  if ('serviceWorker' in navigator) addEventListener('load', async () => {
    const sw = navigator.serviceWorker, had = !!sw.controller, t0 = Date.now(); let fresh = false, last = Date.now(), touched = false; addEventListener('pointerdown', () => { touched = true; }, { once: true, capture: true });
    const busy = () => !!document.querySelector('.kd') || !document.getElementById('stop')?.hidden || !!document.querySelector('dialog[open]'), go = () => { if (fresh && !busy()) location.reload(); };
    const offer = () => { if (document.getElementById('newver')) return; const b = document.createElement('button'); b.id = 'newver'; b.textContent = 'New version ready. Tap to update'; b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top) + 10px);z-index:50;padding:12px 20px;background:#e0233b;color:#fff;border:0;font:600 16px Barlow,sans-serif'; b.onclick = () => { b.textContent = 'Updating…'; location.reload(); }; document.body.append(b); };
    sw.addEventListener('controllerchange', () => { if (!had || fresh) return; fresh = true; if (!touched && Date.now() - t0 < 25000) go(); offer(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) return go(); if (Date.now() - last > 60000) { last = Date.now(); reg?.update().catch(() => {}); } });
    let reg = null; try { reg = await sw.register('sw.js', { updateViaCache: 'none' }); await reg.update(); } catch { /* offline: carry on with what is here */ }
  });
})();
