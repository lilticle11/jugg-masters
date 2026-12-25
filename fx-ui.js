/* FX UI: plugin rack, editor and vocal presets. */
const p = (type, settings = {}) => ({ type, on: true, settings });
const clean = () => p('clean'), cut = (hz = 90, hg = 2) => p('eq', { cut: hz, hg });
const comp = (threshold, ratio) => p('comp', { threshold, ratio });
const verb = (mix, decay = 1.5) => p('reverb', { mix, decay }), echo = (mix) => p('delay', { mix });
const STARTERS = {
  'Hard Tune': [p('pitch', { retune: 0, humanize: 0 }), cut(), comp(-22, 4), verb(12)],
  'Natural Vocals': [cut(80, 1), comp(-18, 2), verb(10)],
  'Melodic Rap': [clean(), cut(), comp(-22, 4), echo(18), verb(14)],
  'Clean Lead': [clean(), cut(100, 3), comp(-20, 3), verb(8, 1)],
  'Background Vocals': [cut(180, 0), comp(-24, 4), verb(30, 2)],
  'Atmospheric Vocals': [cut(120), comp(-20, 3), echo(30), verb(45, 3.5)],
  'Dry Vocals': [clean(), cut(), comp(-18, 3)],
};
const userPresets = () => { try { return JSON.parse(localStorage.getItem('jmPresets')) || {}; } catch { return {}; } };
const storePresets = (all) => { try { localStorage.setItem('jmPresets', JSON.stringify(all)); } catch { alert('Could not save presets on this phone.'); } };
let fxTrack = null, fxOpen = null;

const el = (tag, text, onclick, cls) => Object.assign(document.createElement(tag), { textContent: text, onclick, className: cls || '' });
const row = (...items) => { const d = el('div', '', null, 'fxrow'); d.append(...items); return d; };

// Adding, removing, reordering or bypassing rebuilds the audio graph
async function rebuild() {
  markChanged(); drawFx();
  if (mode === 'idle' && Engine.playing) await Engine.seek(Engine.currentTime).catch(showError);
  updateUI();
}
function openFx(track) {
  if (mode !== 'idle') return setStatus('Finish recording first.', true);
  fxTrack = track; fxOpen = null; drawFx(); $('fxDialog').showModal(); document.activeElement.blur();
}
function drawFx() {
  const list = fxTrack.effects, body = $('fxBody');
  if (fxOpen) return drawEditor(body);
  body.replaceChildren(el('h2', `${fxTrack.name} effects`));
  list.forEach((fx, i) => {
    const move = (by) => () => { list.splice(i + by, 0, ...list.splice(i, 1)); rebuild(); };
    const up = el('button', '↑', move(-1)), down = el('button', '↓', move(1));
    up.disabled = !i; down.disabled = i === list.length - 1;
    body.append(row(
      el('button', fx.on ? 'On' : 'Off', () => { fx.on = !fx.on; rebuild(); }, fx.on ? 'primary' : ''),
      el('button', EFFECTS[fx.type].name, () => { fxOpen = fx; drawFx(); }, 'grow'),
      up, down, el('button', '✕', () => { list.splice(i, 1); rebuild(); })));
  });
  body.append(el('h3', 'Add plugin'), row(...Object.keys(EFFECTS).map((type) =>
    el('button', EFFECTS[type].name, () => { list.push({ type, on: true, settings: defaults(type) }); rebuild(); }))));
  body.append(el('h3', 'Presets (starters are only starting points)'));
  const apply = (chain) => { if (list.length && !confirm('Replace this track’s plugins?')) return; fxTrack.effects = structuredClone(chain); rebuild(); };
  for (const [name, chain] of Object.entries(STARTERS)) body.append(row(el('button', `Starter: ${name}`, () => apply(chain), 'grow')));
  const mine = userPresets();
  for (const name of Object.keys(mine)) {
    body.append(row(el('button', name, () => apply(mine[name]), 'grow'),
      el('button', 'Rename', () => {
        const to = prompt('New name', name)?.trim();
        if (!to || to === name || (mine[to] && !confirm('Overwrite that preset?'))) return;
        mine[to] = mine[name]; delete mine[name]; storePresets(mine); drawFx();
      }),
      el('button', 'Delete', () => { if (confirm(`Delete “${name}”?`)) { delete mine[name]; storePresets(mine); drawFx(); } })));
  }
  body.append(row(el('button', 'Save this chain as a preset', () => {
    const name = prompt('Preset name')?.trim();
    if (!name || (mine[name] && !confirm('Overwrite that preset?'))) return;
    mine[name] = list; storePresets(mine); drawFx();
  }, 'grow')));
}
function drawEditor(body) {
  const fx = fxOpen, def = EFFECTS[fx.type], s = fx.settings = { ...defaults(fx.type), ...fx.settings };
  const canvas = el('canvas', '', null, 'curve'), meter = el('p', '');
  body.replaceChildren(row(
    el('button', 'Back', () => { fxOpen = null; drawFx(); }), el('h2', def.name, null, 'grow'),
    el('button', fx.on ? 'On' : 'Bypassed', () => { fx.on = !fx.on; rebuild(); }, fx.on ? 'primary' : '')));
  if (fx.type === 'eq') body.append(canvas);
  if (fx.type === 'comp') body.append(meter);
  if (fx.type === 'pitch') body.append(el('p', 'For one voice. Always runs before the other plugins. Set your song’s key, then press Play.'));
  for (const [key, label, min, max, step, , unit, options] of def.params) {
    if (options) {
      const pick = el('select');
      pick.append(...options.map((name, i) => new Option(name, i)));
      pick.value = s[key];
      pick.onchange = () => { s[key] = Number(pick.value); rebuild(); };
      const wrap = el('label', label, null, 'param'); wrap.append(pick); body.append(wrap);
      continue;
    }
    const wrap = el('label', label, null, 'param'), out = el('output', `${s[key]} ${unit}`);
    const input = Object.assign(el('input'), { type: 'range', min, max, step });
    input.value = s[key];
    input.oninput = () => {
      s[key] = Number(input.value); out.textContent = `${s[key]} ${unit}`;
      units.get(fx)?.set(s); markChanged(); curve();
    };
    if (fx.type === 'pitch') input.onchange = rebuild;
    wrap.append(out, input); body.append(wrap);
  }
  body.append(row(el('button', 'Reset to default', () => { fx.settings = defaults(fx.type); units.get(fx)?.set(fx.settings); rebuild(); }, 'grow')));
  function curve() {
    if (fx.type !== 'eq') return;
    const unit = def.make(Engine.context()); unit.set(s);
    const w = canvas.width = 320, h = canvas.height = 110, g = canvas.getContext('2d');
    const hz = Float32Array.from({ length: w }, (_, i) => 20 * 1000 ** (i / w)), total = new Float32Array(w).fill(1);
    const mag = new Float32Array(w), phase = new Float32Array(w);
    for (const f of unit.filters) { f.getFrequencyResponse(hz, mag, phase); mag.forEach((m, i) => { total[i] *= m; }); }
    g.strokeStyle = '#2e2e36'; g.strokeRect(0, h / 2, w, 0);
    g.strokeStyle = '#8b5cf6'; g.lineWidth = 2; g.beginPath();
    total.forEach((m, i) => g.lineTo(i, h / 2 - Math.max(-24, Math.min(24, 20 * Math.log10(m))) * (h / 48)));
    g.stroke();
  }
  curve();
  (function meters() {
    if (fx.type !== 'comp' || !meter.isConnected) return;
    const unit = Engine.playing && fx.on && units.get(fx);
    let peak = 0;
    if (unit) { const d = new Float32Array(unit.input.fftSize); unit.input.getFloatTimeDomainData(d); for (const v of d) peak = Math.max(peak, Math.abs(v)); }
    meter.textContent = unit ? `Input ${peak ? (20 * Math.log10(peak)).toFixed(0) : '−∞'} dB, gain reduction ${unit.comp.reduction.toFixed(1)} dB` : 'Press Play to see levels.';
    requestAnimationFrame(meters);
  })();
}
$('fxPlay').onclick = async () => { await (Engine.playing ? pause() : play()); updateUI(); };
