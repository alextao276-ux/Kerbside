// Customise straight from the collection: the workshop and the panels, without loading a map.
import { createUI } from './ui.js';
import { createShowroom } from './showroom.js';
import { cleanSpec, defaultCustom } from './specs.js';
import { defaultSettings } from './settings.js';
export async function startCustomise({ host, spec: raw, custom, settings, glb, onCustom, onSettings, onDrive, onExit }) {
  const spec = cleanSpec(raw); custom = { ...defaultCustom(spec), ...custom }; settings = { ...defaultSettings, ...settings };
  const canvas = document.createElement('canvas'); let room, ui, raf, dead = false, last = 0;
  const end = f => { if (dead) return; dead = true; cancelAnimationFrame(raf); room?.dispose(); ui.dispose(); f?.(); };
  const act = n => { if (n.startsWith('focus-')) { if (room) room.view.focus = n.slice(6); } else if (n === 'start' || n === 'resume') end(onDrive); else if (['exit', 'garage-close', 'panel-close', 'pause'].includes(n)) end(onExit); };
  ui = createUI(host, { spec, settings, custom, track: { length: 1, mini: new Float32Array(0) }, canvas, onAction: act, onCustom: p => { Object.assign(custom, p); room?.setCustom(custom); onCustom?.(custom); }, onSettings: p => { Object.assign(settings, p); if (p.theme) room?.setTheme(p.theme); onSettings?.(settings); } });
  try {
    ui.setLoading?.(.2, 'Rolling into the workshop'); room = await createShowroom(host, { theme: settings.theme, canvas, size: () => [ui.width, ui.height], onError: () => end(onExit) }); if (dead) { room.dispose(); return null; }
    ui.setLoading?.(.6, 'Putting it on the stand'); await room.show(spec, custom, glb); room.view.shiftY = .06; ui.setLoading?.(1, ''); ui.show('garage');
  } catch (e) { end(); throw e; }
  const loop = t => { if (dead) return; raf = requestAnimationFrame(loop); ui.tick?.(Math.min(.05, (t - last) / 1000)); last = t; }; raf = requestAnimationFrame(loop);
  return { exit: () => end(onExit), action: act, _: { room, ui, custom } };
}
