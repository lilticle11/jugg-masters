// Noise gate, then split-band de-esser
registerProcessor('jm-clean', class extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [['threshold', -50], ['attack', 5], ['release', 120], ['frequency', 6000], ['amount', 40]]
      .map(([name, defaultValue]) => ({ name, defaultValue, automationRate: 'k-rate' }));
  }
  constructor() { super(); this.env = 0; this.gain = 0; this.ess = 0; this.low = []; }
  process([input], [output], p) {
    if (!input.length) return true;
    const coef = (ms) => Math.exp(-1 / (sampleRate * ms / 1000));
    const open = 10 ** (p.threshold[0] / 20), att = coef(p.attack[0]), rel = coef(p.release[0]);
    const k = 1 - Math.exp(-2 * Math.PI * p.frequency[0] / sampleRate);
    const fall = coef(60), amount = p.amount[0] / 100;
    for (let i = 0; i < input[0].length; i++) {
      let level = 0;
      for (const ch of input) level = Math.max(level, Math.abs(ch[i]));
      this.env = Math.max(level, this.env * fall);
      const target = this.env > open ? 1 : 0, c = target > this.gain ? att : rel;
      this.gain = target + (this.gain - target) * c;
      let high = 0;
      input.forEach((ch, n) => {
        this.low[n] = (this.low[n] || 0) + k * (ch[i] - (this.low[n] || 0));
        high = Math.max(high, Math.abs(ch[i] - this.low[n]));
      });
      this.ess = Math.max(high, this.ess * 0.995);
      const cut = this.ess > 0.05 ? 1 - amount * (1 - 0.05 / this.ess) : 1;
      input.forEach((ch, n) => { output[n][i] = (this.low[n] + (ch[i] - this.low[n]) * cut) * this.gain; });
    }
    return true;
  }
});
