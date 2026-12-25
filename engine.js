/*
 * ENGINE: holds the tracks and handles playback and mixing. No page code here.
 *
 * A track is { id, name, buffer, start, volume, muted, solo, effects }.
 * `start` is in seconds. It can be slightly negative after latency
 * correction, which simply skips the beginning of that clip.
 */
const Engine = {
  ctx: null,
  tracks: [],
  playing: false,
  position: 0,      // playhead (seconds) while not playing
  startedAt: 0,     // audio-clock time when playback began
  nodes: new Map(), // track id -> { source, gain }
  nextId: 1,

  // Browsers only allow audio after a click, so create the context lazily.
  async init() {
    this.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state !== 'running') await this.ctx.resume();
    return this.ctx;
  },

  addTrack(name, buffer, start = 0) {
    const track = {
      id: this.nextId++, name, buffer, start,
      volume: 0.8, muted: false, solo: false, effects: [],
    };
    this.tracks.push(track);
    return track;
  },

  removeTrack(id) {
    this.stopSource(id);
    this.tracks = this.tracks.filter((t) => t.id !== id);
  },

  get duration() {
    return Math.max(0, ...this.tracks.map((t) => t.start + t.buffer.duration));
  },

  get currentTime() {
    if (!this.playing) return this.position;
    return this.position + Math.max(0, this.ctx.currentTime - this.startedAt);
  },

  // Volume after mute and solo are applied
  gainFor(track) {
    const anySolo = this.tracks.some((t) => t.solo);
    return track.muted || (anySolo && !track.solo) ? 0 : track.volume;
  },

  updateGains() {
    for (const track of this.tracks) {
      const node = this.nodes.get(track.id);
      if (node) node.gain.gain.value = this.gainFor(track);
    }
  },

  // Shared by live playback and export. `when` is on the context's clock,
  // `from` is the timeline position to start at.
  scheduleTrack(ctx, track, when, from) {
    const offset = Math.max(0, from - track.start);
    if (offset >= track.buffer.duration) return null;

    const source = ctx.createBufferSource();
    source.buffer = track.buffer;
    const gain = ctx.createGain();
    gain.gain.value = this.gainFor(track);

    buildEffectChain(ctx, track, source).connect(gain);
    gain.connect(ctx.destination);
    source.start(when + Math.max(0, track.start - from), offset);
    return { source, gain };
  },

  async play() {
    await this.init();
    if (this.playing) return;
    this.startedAt = this.ctx.currentTime + 0.05; // small buffer so tracks start together
    this.playing = true;
    for (const track of this.tracks) {
      const node = this.scheduleTrack(this.ctx, track, this.startedAt, this.position);
      if (node) this.nodes.set(track.id, node);
    }
  },

  stopSource(id) {
    const node = this.nodes.get(id);
    if (!node) return;
    node.source.stop();
    node.gain.disconnect();
    this.nodes.delete(id);
  },

  pause() {
    if (!this.playing) return;
    this.position = this.currentTime;
    this.playing = false;
    [...this.nodes.keys()].forEach((id) => this.stopSource(id));
  },

  stop() {
    this.pause();
    this.position = 0;
  },

  async seek(seconds) {
    const wasPlaying = this.playing;
    this.pause();
    this.position = Math.max(0, seconds);
    if (wasPlaying) await this.play();
  },

  // Renders the whole mix faster than real time
  async renderMix() {
    const rate = this.ctx.sampleRate;
    const offline = new OfflineAudioContext(2, Math.ceil(this.duration * rate), rate);
    this.tracks.forEach((track) => this.scheduleTrack(offline, track, 0, 0));
    return offline.startRendering();
  },
};
