// Kerbside outside the Claude app: cards and pictures live in this browser's own storage, and scanning can use the visitor's own Claude API key.
(() => {
  if (window.claude?.use) return;
  const DB = 'kerbside-web', KEY = 'kerbside-api-key';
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
  const sample = {
    limits: async () => ({ images: { maxCount: 3 }, webSearch: { maxSearches: 5 } }),
    async json(prompt, o = {}) {
      const key = getKey(); if (!key) throw { code: 'no_key' };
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
    const tip = document.getElementById('tip'), box = document.createElement('div'); box.id = 'keybox'; box.innerHTML = '<h2>Scanning on this site</h2><p>The free way: scan in the Claude app, then go to Progress there, save your garage file and open it here on the Progress tab.</p><details><summary>Or use your own Claude API key</summary><p>An API key is paid and separate from a Claude subscription. It stays on this device and is only sent to Claude. Set a spending limit on it, and don\'t add it on a shared device.</p><input id="kv" type="password" autocomplete="off" spellcheck="false" placeholder="Claude API key" aria-label="Claude API key"><div class="row"><button id="ks">Save key</button><button id="kr">Remove key</button></div><p id="kn" role="status"></p></details>';
    tip.after(box); const $ = i => document.getElementById(i), note = t => { $('kn').textContent = t; }; if (getKey()) note('A key is saved on this device.');
    $('ks').onclick = () => { const v = $('kv').value.trim(); if (!v) return note('Paste a key first.'); try { localStorage.setItem(KEY, v); $('kv').value = ''; note('Saved on this device. You can scan now.'); } catch { note("This browser won't store it."); } }; $('kr').onclick = () => { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } note('Key removed.'); };
  });
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
