/* JM Pitch: offline tuning for one voice. YIN detection + PSOLA resynthesis. */
const SCALES = [[0,1,2,3,4,5,6,7,8,9,10,11], [0,2,4,5,7,9,11], [0,2,3,5,7,8,10]];
const HOP = 256;

// Pitch period in samples for every HOP (0 = breath, consonant or silence)
function detectPitch(x, rate) {
  const step = Math.round(rate / 11025), y = new Float32Array(Math.floor(x.length / step));
  for (let i = 0; i < y.length; i++) for (let j = 0; j < step; j++) y[i] += x[i * step + j] / step;
  const sr = rate / step, min = Math.floor(sr / 900), max = Math.ceil(sr / 70), size = 384;
  const d = new Float32Array(max + 2), out = new Float32Array(Math.ceil(x.length / HOP));
  for (let f = 0; f < out.length; f++) {
    const at = Math.max(0, Math.min(y.length - size - max - 2, Math.round(f * HOP / step - (size + max) / 2)));
    let sum = 0, energy = 0;
    for (let i = 0; i < size; i++) energy += y[at + i] ** 2;
    if (!(energy / size > 1e-5)) continue;
    for (let lag = 1; lag <= max + 1; lag++) {
      let v = 0;
      for (let i = 0; i < size; i++) v += (y[at + i] - y[at + i + lag]) ** 2;
      sum += v; d[lag] = sum ? v * lag / sum : 1;
    }
    for (let lag = Math.max(2, min); lag <= max; lag++) {
      if (d[lag] > 0.15) continue;
      while (lag < max && d[lag + 1] < d[lag]) lag++;
      const a = d[lag - 1], b = d[lag], c = d[lag + 1], bend = a - 2 * b + c;
      out[f] = (lag + (bend ? (a - c) / (2 * bend) : 0)) * step;
      break;
    }
  }
  return out;
}

function tuneSamples(x, rate, s) {
  const periods = detectPitch(x, rate), ratios = new Float32Array(periods.length).fill(1);
  const notes = SCALES[s.scale].map((n) => (n + s.key) % 12);
  let shift = 0, note = null, held = 0;
  periods.forEach((T, f) => {
    if (!T) { shift = 0; note = null; return; }
    const midi = 69 + 12 * Math.log2(rate / T / 440);
    let best = 0, gap = 99;
    for (let n = Math.floor(midi) - 3; n <= midi + 4; n++) {
      // stay on the current note unless another is clearly closer
      const dist = Math.abs(n - midi) - (n === note ? 0.2 : 0);
      if (notes.includes(((n % 12) + 12) % 12) && dist < gap) { gap = dist; best = n; }
    }
    held = best === note ? held + HOP / rate : 0; note = best;
    const ms = s.retune + (held > 0.15 ? s.humanize * 4 : 0);
    const k = ms ? Math.exp(-HOP / rate / (ms / 1000)) : 0;
    shift = (best - midi) + (shift - (best - midi)) * k;
    ratios[f] = 2 ** (shift * s.strength / 100 / 12);
  });

  // one mark per cycle, locked to the waveform peak so grains line up
  const marks = [], at = (i) => Math.min(periods.length - 1, Math.floor(i / HOP));
  for (let m = 0; m < x.length;) {
    const T = Math.round(periods[at(m)]) || HOP;
    let peak = m;
    if (periods[at(m)]) for (let i = Math.max(0, m - (T >> 3)); i <= m + (T >> 3) && i < x.length; i++) if (x[i] > x[peak] || peak >= x.length) peak = i;
    marks.push(peak); m = peak + T;
  }

  const out = new Float32Array(x.length), weight = new Float32Array(x.length);
  let n = 0;
  for (let t = 0; t < x.length;) {
    const voiced = periods[at(t)], T = Math.round(voiced) || HOP;
    while (n + 1 < marks.length && Math.abs(marks[n + 1] - t) <= Math.abs(marks[n] - t)) n++;
    const from = voiced ? marks[n] : Math.round(t), to = Math.round(t);
    for (let i = -T; i < T; i++) {
      const w = 0.5 + 0.5 * Math.cos(Math.PI * i / T), a = from + i, b = to + i;
      if (a >= 0 && a < x.length && b >= 0 && b < x.length) { out[b] += x[a] * w; weight[b] += w; }
    }
    t += voiced ? voiced / ratios[at(t)] : T;
  }
  return out.map((v, i) => (weight[i] > 0.2 ? v / weight[i] : x[i]));
}

const tuned = new WeakMap(); // original audio -> { key, buffer }
const pitchOf = (track) => track.effects.find((f) => f.type === 'pitch' && f.on !== false);
const tuneKey = (fx) => JSON.stringify({ ...defaults('pitch'), ...fx.settings });
function sourceFor(track, buffer) {
  const fx = pitchOf(track), hit = tuned.get(buffer);
  return fx && hit?.key === tuneKey(fx) ? hit.buffer : buffer;
}
async function prepareTuning(ctx, tracks) {
  for (const track of tracks) {
    const fx = pitchOf(track);
    if (!fx) continue;
    const key = tuneKey(fx);
    for (const { buffer } of track.clips) {
      if (tuned.get(buffer)?.key === key) continue;
      setStatus(`Tuning ${track.name}…`);
      await new Promise((r) => setTimeout(r, 30)); // let the message appear
      const result = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
      for (let c = 0; c < buffer.numberOfChannels; c++) result.getChannelData(c).set(tuneSamples(buffer.getChannelData(c), buffer.sampleRate, JSON.parse(key)));
      tuned.set(buffer, { key, buffer: result });
      setStatus('Tuning done.');
    }
  }
}
