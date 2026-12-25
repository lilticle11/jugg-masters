/*
 * EFFECTS: the place to add reverb, delay, EQ, Auto-Tune and presets.
 *
 * Every track plays through:  source -> [effects] -> volume -> output
 * Live playback AND WAV export both call buildEffectChain(), so anything
 * you add here is heard in both.
 *
 * An effect is a function (audioContext, settings) that returns
 * { input, output } made of Web Audio nodes. Example:
 *
 *   EFFECTS.lowCut = (ctx, settings) => {
 *     const filter = ctx.createBiquadFilter();
 *     filter.type = 'highpass';
 *     filter.frequency.value = settings.frequency ?? 90;
 *     return { input: filter, output: filter };
 *   };
 *
 * Then switch it on for a track:
 *   track.effects.push({ type: 'lowCut', settings: { frequency: 100 } });
 *
 * A preset is just a saved list of those objects.
 */
const EFFECTS = {};

// Connects `source` through the track's effects and returns the last node.
function buildEffectChain(ctx, track, source) {
  return track.effects.reduce((previous, { type, settings }) => {
    const effect = EFFECTS[type](ctx, settings);
    previous.connect(effect.input);
    return effect.output;
  }, source);
}
