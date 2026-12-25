/*
 * EFFECTS: the place to add reverb, delay, EQ, Auto-Tune and presets.
 *
 * Every track plays through:  clips -> [effects] -> volume -> output
 * Live playback AND WAV export both use buildEffectChain().
 *
 * An effect is a function (audioContext, settings) returning { input, output }:
 *
 *   EFFECTS.lowCut = (ctx, settings) => {
 *     const filter = ctx.createBiquadFilter();
 *     filter.type = 'highpass';
 *     filter.frequency.value = settings.frequency ?? 90;
 *     return { input: filter, output: filter };
 *   };
 *
 * Switch it on with: track.effects.push({ type: 'lowCut', settings: {} });
 */
const EFFECTS = {};

function buildEffectChain(ctx, track, source) {
  return track.effects.reduce((previous, { type, settings }) => {
    const effect = EFFECTS[type](ctx, settings);
    previous.connect(effect.input);
    return effect.output;
  }, source);
}
