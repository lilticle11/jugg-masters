/* EFFECTS: Jugg Masters plugins. track.effects = [{ type, on, settings }]
 * To add one: give it a name, params and make(ctx) -> { input, output, set(settings) }. */
// param: [key, label, min, max, step, default, unit]
const node = (ctx, kind, props = {}) => {
  const n = ctx[`create${kind}`]();
  for (const [k, v] of Object.entries(props)) n[k].value = v;
  return n;
};
const db = (v) => 10 ** (v / 20);

const EFFECTS = {
  pitch: {
    name: 'JM Pitch',
    params: [['key', 'Key', 0, 11, 1, 0, '', ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']], ['scale', 'Scale', 0, 2, 1, 1, '', ['Chromatic','Major','Minor']],
      ['retune', 'Retune speed (0 is robotic)', 0, 400, 5, 80, 'ms'], ['humanize', 'Humanize', 0, 100, 1, 30, '%'], ['strength', 'Correction strength', 0, 100, 1, 100, '%']],
    make(ctx) { const n = ctx.createGain(); return { input: n, output: n, set() {} }; }, // tuned in pitch.js
  },
  eq: {
    name: 'JM EQ',
    params: [['cut', 'Low cut', 20, 400, 5, 80, 'Hz'],
      ...[['l', 'Low', 60, 600, 200], ['m', 'Mid', 300, 5000, 1500], ['h', 'High', 2000, 14000, 8000]].flatMap(([k, n, a, b, f]) => [
        [`${k}f`, `${n} frequency`, a, b, 10, f, 'Hz'], [`${k}g`, `${n} gain`, -15, 15, 0.5, 0, 'dB'], [`${k}q`, `${n} Q`, 0.3, 8, 0.1, 1, '']])],
    make(ctx) {
      // shelves ignore Q in Web Audio, so all three bands are peaking filters
      const f = ['highpass', 'peaking', 'peaking', 'peaking'].map((type) => Object.assign(ctx.createBiquadFilter(), { type }));
      f.reduce((a, b) => (a.connect(b), b));
      return { input: f[0], output: f[3], filters: f, set(s) {
        f[0].frequency.value = s.cut;
        ['l', 'm', 'h'].forEach((k, i) => { f[i + 1].frequency.value = s[`${k}f`]; f[i + 1].gain.value = s[`${k}g`]; f[i + 1].Q.value = s[`${k}q`]; });
      } };
    },
  },
  comp: {
    name: 'JM Compressor',
    params: [['threshold', 'Threshold', -60, 0, 1, -20, 'dB'], ['ratio', 'Ratio', 1, 20, 0.5, 3, ':1'], ['attack', 'Attack', 1, 100, 1, 10, 'ms'],
      ['release', 'Release', 20, 800, 10, 150, 'ms'], ['makeup', 'Makeup gain', 0, 18, 0.5, 0, 'dB']],
    make(ctx) {
      const input = ctx.createAnalyser(), c = ctx.createDynamicsCompressor(), output = ctx.createGain();
      input.connect(c).connect(output);
      return { input, output, comp: c, set(s) {
        c.threshold.value = s.threshold; c.ratio.value = s.ratio; c.attack.value = s.attack / 1000;
        c.release.value = s.release / 1000; c.knee.value = 6;
        // browsers add their own makeup gain; cancel it so only yours applies
        output.gain.value = db(s.makeup + 0.6 * s.threshold * (1 - 1 / s.ratio));
      } };
    },
  },
  reverb: {
    name: 'JM Reverb',
    params: [['decay', 'Room decay', 0.2, 5, 0.1, 1.5, 's'], ['pre', 'Pre-delay', 0, 150, 5, 20, 'ms'], ['damp', 'Damping', 0, 95, 5, 50, '%'], ['mix', 'Wet/dry', 0, 100, 1, 20, '%']],
    make(ctx) {
      const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
      const pre = ctx.createDelay(0.2), room = ctx.createConvolver();
      input.connect(dry).connect(output);
      input.connect(pre).connect(room).connect(wet).connect(output);
      let made = '';
      return { input, output, set(s) {
        pre.delayTime.value = s.pre / 1000; wet.gain.value = s.mix / 100; dry.gain.value = 1 - s.mix / 100;
        if (made === `${s.decay},${s.damp}`) return;
        made = `${s.decay},${s.damp}`;
        const ir = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * s.decay), ctx.sampleRate);
        let seed = 1; // fixed noise, so export matches playback
        for (let c = 0; c < 2; c++) {
          const d = ir.getChannelData(c);
          for (let i = 0, last = 0; i < d.length; i++) {
            seed = (seed * 16807) % 2147483647;
            last += (1 - s.damp / 100) * (seed / 1073741824 - 1 - last);
            d[i] = last * 0.001 ** (i / d.length);
          }
        }
        room.buffer = ir;
      } };
    },
  },
  delay: {
    name: 'JM Delay',
    params: [['time', 'Delay time', 20, 1000, 5, 300, 'ms'], ['feedback', 'Feedback', 0, 85, 1, 30, '%'], ['mix', 'Wet/dry', 0, 100, 1, 25, '%'],
      ['sync', 'Sync: 0 off, 1 1/4, 2 1/8, 3 dotted 1/8', 0, 3, 1, 0, ''], ['bpm', 'Tempo (used by sync)', 60, 200, 1, 120, 'BPM']],
    make(ctx) {
      const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), back = ctx.createGain();
      const line = ctx.createDelay(1.5);
      input.connect(dry).connect(output);
      input.connect(line).connect(wet).connect(output);
      line.connect(back).connect(line);
      return { input, output, set(s) {
        line.delayTime.value = s.sync ? (60 / s.bpm) * [1, 0.5, 0.75][s.sync - 1] : s.time / 1000;
        back.gain.value = s.feedback / 100; wet.gain.value = s.mix / 100; dry.gain.value = 1 - s.mix / 100;
      } };
    },
  },
  clean: {
    name: 'JM Clean',
    params: [['threshold', 'Gate threshold', -80, -10, 1, -50, 'dB'], ['attack', 'Gate attack', 1, 50, 1, 5, 'ms'], ['release', 'Gate release', 20, 500, 10, 120, 'ms'],
      ['frequency', 'De-ess frequency', 3000, 10000, 100, 6000, 'Hz'], ['amount', 'De-ess intensity', 0, 100, 1, 40, '%']],
    make(ctx) {
      const n = new AudioWorkletNode(ctx, 'jm-clean', { outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      return { input: n, output: n, set(s) { for (const k in s) n.parameters.get(k).value = s[k]; } };
    },
  },
};

const loadedFx = new WeakMap();
function loadFx(ctx) {
  if (!loadedFx.has(ctx)) {
    loadedFx.set(ctx, ctx.audioWorklet?.addModule('gate-worklet.js?v=6')
      .catch((e) => console.error('JM Clean unavailable', e)) ?? Promise.resolve());
  }
  return loadedFx.get(ctx);
}

const defaults = (type) => Object.fromEntries(EFFECTS[type].params.map((p) => [p[0], p[5]]));
const units = new WeakMap(); // effect on a track -> its live audio nodes

function buildEffectChain(ctx, track, source) {
  return track.effects.reduce((previous, fx) => {
    if (fx.on === false || !EFFECTS[fx.type]) return previous;
    try {
      const unit = EFFECTS[fx.type].make(ctx);
      unit.set({ ...defaults(fx.type), ...fx.settings });
      previous.connect(unit.input);
      units.set(fx, unit);
      return unit.output;
    } catch (e) { console.error(e); setStatus(`${EFFECTS[fx.type].name} is not supported on this phone.`, true); return previous; }
  }, source);
}
