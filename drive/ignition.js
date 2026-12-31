// Starting the car. Before the engine runs, the lock (or the start button) sits where the steering wheel will be: turn the key with a finger
// through accessory and on, against the spring to start, or press the button. Once the engine fires it hands over to the wheel.
import { clamp, damp } from './shared.js';
import { canvasOf, drawWheel, plateArt, keyArt, capArt } from './touch-art.js';
const PI = Math.PI, RAD = PI / 180, STOPS = [0, 35, 70], TOP = 105, LOCK = -60, FONT = '"Barlow Condensed","Arial Narrow",sans-serif';
const el = (t, c, ...k) => { const n = document.createElement(t); n.className = c; n.append(...k); return n; }, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export function createIgnition({ kind, spec, hub, hold, boxOf, fire, say }) {
  const key = kind === 'key', ev = spec.engine.type === 'ev', race = spec.style === 'openwheel', old = spec.cabin.style === 'classic';
  const plate = canvasOf(1, 1), top = canvasOf(1, 1), hint = el('div', 'kd-ignhint', key ? 'Turn the key' : ev ? 'Press to switch on' : 'Press to start'), node = el('div', 'kd-wheel kd-ign kd-hit ' + (key ? 'key' : 'btn'), plate);
  const t = document.createElement('template'); t.innerHTML = key ? '<svg class="cue" viewBox="0 0 100 100" fill="none" aria-hidden="true"><path pathLength="100" d="M30 15.400A40 40 0 0 1 78.300 21.700"/><path class="tip" d="m71.500 21.200 7.300 1-.8-7.300"/></svg>' : '<svg class="led" viewBox="0 0 100 100" fill="none" aria-hidden="true"><circle cx="50" cy="50" r="35"/></svg>';
  node.append(t.content.firstChild, top, hint); node.tabIndex = 0; node.setAttribute('role', 'button'); node.setAttribute('aria-label', key ? 'Ignition key. Turn it to start the car.' : 'Start button');
  let art = null, back = null, px = 0, raw = 0, k = 0, vk = 0, id = null, last = 0, moved = 0, was = 0, lit = 'off', goal = null, tag = 0, vt = 0, drawn = 1e9, tagD = 1e9, nudge = 0, state = 'off', gone = false, t0 = 0, pressT = -1;
  function paint(size) { // drawn once per size; the lettering is set, not part of the metal
    px = size; plate.width = plate.height = px; top.width = top.height = px; back ??= plateArt(key); art ??= key ? keyArt(old, '#c4161f') : capArt(race || spec.style === 'super' ? '#a80f1b' : '#141517'); drawn = 1e9; words();
    if (!key) { const g = top.getContext('2d'), z = px, w = z * .66, x = (z - w) / 2; g.clearRect(0, 0, z, z); g.imageSmoothingQuality = 'high'; g.drawImage(art, x, x, w, w); g.textAlign = 'center'; g.textBaseline = 'middle'; const T = (s, y, f) => { g.font = `700 ${z * f}px ${FONT}`; g.fillStyle = '#0009'; g.fillText(s, z / 2, z * y - z * .004); g.fillStyle = '#f1f2f4'; g.fillText(s, z / 2, z * y); }; if (ev) { T('POWER', .5, .125); } else { T('ENGINE', .405, .066); T('START', .5, .125); T('STOP', .597, .066); } }
  }
  function words() {
    const g = plate.getContext('2d'), z = px; g.clearRect(0, 0, z, z); g.imageSmoothingQuality = 'high'; g.drawImage(back, 0, 0, z, z); if (!key) return; g.textAlign = 'center'; g.textBaseline = 'middle';
    [['LOCK', 0], ['ACC', 35], ['ON', 70], ['START', 105]].forEach(([s, d]) => { const a = (LOCK + d) * RAD, on = Math.abs(k - d) < 12; g.font = `700 ${z * (on ? .062 : .056)}px ${FONT}`; g.fillStyle = on ? d === 105 ? '#ff4a5f' : '#fff' : '#b9bdc4'; g.save(); g.translate(z / 2 + Math.sin(a) * z * .342, z / 2 - Math.cos(a) * z * .342); g.rotate(a); g.fillText(s, 0, 0); g.restore(); });
  }
  function draw() {
    if (Math.abs(k - drawn) < .15 && Math.abs(tag - tagD) < .003) return; drawn = k; tagD = tag; const g = top.getContext('2d'), z = px, a = (LOCK + k) * RAD; drawWheel(top, art, a);
    // the hub badge rides on the key's head, the ring and its leather tag hang from the hole
    g.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), z / 2, z / 2); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; if (!old) g.drawImage(hub(), -z * .052, -z * .061, z * .104, z * .104);
    const hy = (old ? .30 : .385) * z / 2, x = z / 2 - Math.sin(a) * hy, y = z / 2 + Math.cos(a) * hy, r = z * .062, s = Math.sin(tag), c = Math.cos(tag); g.setTransform(1, 0, 0, 1, x, y); g.rotate(tag);
    g.lineCap = 'round'; g.shadowColor = '#000b'; g.shadowBlur = z * .018; g.shadowOffsetY = z * .010; g.shadowOffsetX = z * .004; g.beginPath(); g.arc(0, r * .86, r, 0, 7); g.lineWidth = z * .015; g.strokeStyle = '#3b3d42'; g.stroke(); g.shadowColor = 'transparent'; const m = g.createLinearGradient(-r, 0, r, r * 2); m.addColorStop(0, '#fff'); m.addColorStop(.35, '#9da2a9'); m.addColorStop(.6, '#5b6067'); m.addColorStop(1, '#e8eaed'); g.lineWidth = z * .009; g.strokeStyle = m; g.stroke();
    const w = z * .068, h = z * .20, ty = r * 1.80; g.shadowColor = '#000b'; g.shadowBlur = z * .02; g.shadowOffsetY = z * .012; g.beginPath(); g.moveTo(-w * .32, ty); g.lineTo(w * .32, ty); g.quadraticCurveTo(w * .5, ty + h * .1, w * .5, ty + h * .3); g.lineTo(w * .5, ty + h * .9); g.quadraticCurveTo(w * .5, ty + h, w * .3, ty + h); g.lineTo(-w * .3, ty + h); g.quadraticCurveTo(-w * .5, ty + h, -w * .5, ty + h * .9); g.lineTo(-w * .5, ty + h * .3); g.quadraticCurveTo(-w * .5, ty + h * .1, -w * .32, ty); g.closePath();
    const le = g.createLinearGradient(-w / 2, 0, w / 2, 0); le.addColorStop(0, old ? '#a5673a' : '#c02a35'); le.addColorStop(.35, old ? '#7d4a26' : '#8f1620'); le.addColorStop(1, old ? '#472511' : '#4c0a10'); g.fillStyle = le; g.fill(); g.shadowColor = 'transparent'; g.lineWidth = z * .003; g.strokeStyle = '#0006'; g.stroke(); g.setLineDash([z * .010, z * .007]); g.lineWidth = z * .0035; g.strokeStyle = '#f3dcc8b0'; g.strokeRect(-w * .36, ty + h * .16, w * .72, h * .72); g.setLineDash([]);
    g.beginPath(); g.arc(0, ty + h * .02, z * .011, 0, 7); g.fillStyle = m; g.fill(); g.setTransform(1, 0, 0, 1, 0, 0);
  }
  const start = () => { if (state === 'crank' || state === 'on') return; if (lit === 'off') { lit = 'acc'; fire('acc'); } fire('start'); };
  hold(node, (ids, e) => {
    if (gone || id != null) return; id = e.pointerId; node.classList.add('held'); goal = null; moved = 0; t0 = performance.now(); const b = boxOf(node), p = ids.get(id); node.c = [b.x + b.w / 2, b.y + b.h / 2, b.w / 2]; last = Math.atan2(p[1] - node.c[1], p[0] - node.c[0]); raw = k;
    if (!key) { pressT = 0; if (lit === 'off') { lit = 'acc'; fire('acc'); } else fire('click'); }
  }, ids => { if (ids.has(id)) return; id = null; node.classList.remove('held'); if (key) { if (moved < 6 && state !== 'on') { nudge = 1; say('Turn the key to the right, all the way to START.'); } goal = k > 52 ? 70 : k > 18 ? 35 : 0; } else if (pressT >= 0) { pressT = -1; start(); } },
  (ids, e) => { if (!key || e.pointerId !== id) return; const p = ids.get(id), x = p[0] - node.c[0], y = p[1] - node.c[1], a = Math.atan2(y, x), d = wrap(a - last) / RAD; last = a; if (Math.hypot(x, y) < node.c[2] * .12) return; moved += Math.abs(d); raw = clamp(raw + d, 0, TOP); });
  let auto = false;
  return {
    el: node, get gone() { return gone; },
    size(z) { if (z !== px && !gone) paint(z); },
    go() { if (gone || state !== 'off' && state !== 'acc') return; if (key) { auto = true; goal = TOP; } else { node.classList.add('held'); setTimeout(() => node.classList.remove('held'), 260); start(); } },
    hint() { nudge = 1; node.classList.remove('look'); void node.offsetWidth; node.classList.add('look'); },
    update(dt, engine) {
      if (gone) return; state = engine; node.classList.toggle('crank', engine === 'crank'); node.classList.toggle('run', engine === 'on'); node.classList.toggle('live', lit !== 'off');
      if (key) {
        if (id != null && goal == null) { let w = raw; for (const s of STOPS) if (Math.abs(raw - s) < 7) w = s + (raw - s) * .35; if (raw > 78) w = 70 + (raw - 70) * .97; k = damp(k, w, 32, dt); } // each stop holds a little; the last stretch pulls against its spring
        else if (goal != null) { const f = auto ? 7 : 190, before = k; if (auto) k = Math.min(TOP, k + dt * 190); else { vk += ((goal - k) * f - vk * 20) * dt; k = clamp(k + vk * dt, 0, TOP); } if (auto && k >= TOP) { auto = false; if (before < TOP) { start(); setTimeout(() => { goal = 70; }, 350); } } }
        else vk = 0;
        if (nudge > 0) { nudge -= dt * 1.6; k = clamp(k + Math.sin(nudge * 16) * nudge * 2.2, 0, TOP); }
        if (was < 30 && k >= 30) { if (lit === 'off') { lit = 'acc'; fire('acc'); } } else if (was >= 14 && k < 14 && lit !== 'off' && engine === 'acc') { lit = 'off'; fire('off'); } else if (was < 64 && k >= 64) fire('click'); if (was < 97 && k >= 97) start(); if (Math.abs(was - k) > .2) { words(); } was = k;
        const hang = clamp(-(k - (node.k0 ?? k)) / Math.max(dt, .004) * .0016, -.9, .9); node.k0 = k; vt += ((hang - tag) * 70 - vt * 3.2) * dt; if (engine === 'crank') vt += Math.sin(performance.now() * .06) * .35 * dt * 60 * .3; tag = clamp(tag + vt * dt, -1.1, 1.1); draw();
      } else if (pressT >= 0 && (pressT += dt) > .28) { pressT = -1; start(); }
      if (engine === 'on') { node.on = (node.on || 0) + dt; if (node.on > .75) { gone = true; node.classList.add('gone'); setTimeout(() => node.remove(), 500); } }
    },
  };
}
