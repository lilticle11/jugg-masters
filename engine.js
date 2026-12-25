/*
 * ENGINE: tracks, playback and mixing. No page code here.
 *
 * track = { id, name, type: 'vocal'|'beat', clips, volume, muted, solo, effects }
 * clip  = { buffer, start, offset, duration }   (all times in seconds)
 */
const Engine = {
  ctx: null,
  tracks: [],
  playing: false,
  position: 0,      // playhead while not playing
  startedAt: 0,     // audio-clock time when playback began
  nodes: new Map(), // track id -> { gain, sources }
  nextId: 1,

  context() {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('This browser does not support Web Audio.');
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  },

  // iOS only starts audio from inside a tap. Call this directly in tap handlers.
  // It must NOT be awaited: outside a tap, resume() may never finish.
  unlock() {
    const ctx = this.context();
    if (ctx.state === 'running') return;
    ctx.resume().catch(() => {});
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, 22050);
    silent.connect(ctx.destination);
    silent.start();
  },

  // Waits (with a time limit) for the context to be running
  async ready() {
    const ctx = this.context();
    for (let i = 0; i < 40 && ctx.state !== 'running'; i++) {
      ctx.resume().catch(() => {});
      await new Promise((r) => setTimeout(r, 50));
    }
    if (ctx.state !== 'running') throw new Error('Audio is paused by the phone. Tap Play again.');
  },

  // Works on a suspended context, so it is safe outside a tap
  decode(arrayBuffer) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Reading the audio took too long.')), 60000);
      const done = (fn) => (value) => { clearTimeout(timer); fn(value); };
      // Callback form also covers older Safari
      const promise = this.context().decodeAudioData(arrayBuffer, done(resolve), done(reject));
      promise?.catch(() => {});
    });
  },

  addTrack(type, name) {
    const track = {
      id: this.nextId++, type, name, clips: [],
      volume: 0.8, muted: false, solo: false, effects: [],
    };
    this.tracks.push(track);
    return track;
  },

  removeTrack(id) {
    this.stopTrack(id);
    this.tracks = this.tracks.filter((t) => t.id !== id);
  },

  // Adds audio to a track. Like a real DAW "punch-in", it replaces
  // whatever it overlaps and keeps the rest.
  addClip(track, buffer, start) {
    const offset = Math.max(0, -start);
    const clip = { buffer, start: Math.max(0, start), offset, duration: buffer.duration - offset };
    if (clip.duration <= 0) return null;
    const end = clip.start + clip.duration;
    const kept = [];
    for (const old of track.clips) {
      const oldEnd = old.start + old.duration;
      if (old.start < clip.start) {
        kept.push({ ...old, duration: Math.min(oldEnd, clip.start) - old.start });
      }
      if (oldEnd > end) {
        const cut = Math.max(0, end - old.start);
        kept.push({ ...old, start: old.start + cut, offset: old.offset + cut, duration: old.duration - cut });
      }
    }
    track.clips = [...kept, clip];
    return clip;
  },

  // Moves all audio on a track earlier (negative) or later
  nudge(track, seconds) {
    track.clips = track.clips.map((clip) => {
      const start = clip.start + seconds;
      const trim = Math.max(0, -start);
      return { ...clip, start: Math.max(0, start), offset: clip.offset + trim, duration: clip.duration - trim };
    }).filter((clip) => clip.duration > 0);
  },

  get duration() {
    return Math.max(0, ...this.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
  },

  get currentTime() {
    if (!this.playing) return this.position;
    return this.position + Math.max(0, this.ctx.currentTime - this.startedAt);
  },

  gainFor(track) {
    const anySolo = this.tracks.some((t) => t.solo);
    return track.muted || (anySolo && !track.solo) ? 0 : track.volume;
  },

  updateGains(silentId) {
    for (const track of this.tracks) {
      const node = this.nodes.get(track.id);
      if (node) node.gain.gain.value = track.id === silentId ? 0 : this.gainFor(track);
    }
  },

  // Used by live playback and export
  scheduleTrack(ctx, track, when, from) {
    const bus = ctx.createGain();
    const gain = ctx.createGain();
    gain.gain.value = this.gainFor(track);
    buildEffectChain(ctx, track, bus).connect(gain);
    gain.connect(ctx.destination);

    const sources = [];
    for (const clip of track.clips) {
      const skip = Math.max(0, from - clip.start);
      if (skip >= clip.duration) continue;
      const source = ctx.createBufferSource();
      source.buffer = sourceFor(track, clip.buffer);
      source.connect(bus);
      source.start(when + Math.max(0, clip.start - from), clip.offset + skip, clip.duration - skip);
      sources.push(source);
    }
    return { gain, sources };
  },

  async play() {
    await this.ready();
    await loadFx(this.ctx);
    await prepareTuning(this.ctx, this.tracks);
    if (this.playing) return;
    // One shared start time keeps every track in sync
    this.startedAt = this.ctx.currentTime + 0.1;
    this.playing = true;
    for (const track of this.tracks) {
      this.nodes.set(track.id, this.scheduleTrack(this.ctx, track, this.startedAt, this.position));
    }
  },

  stopTrack(id) {
    const node = this.nodes.get(id);
    if (!node) return;
    node.sources.forEach((s) => s.stop());
    node.gain.disconnect();
    this.nodes.delete(id);
  },

  pause() {
    if (!this.playing) return;
    this.position = this.currentTime;
    this.playing = false;
    [...this.nodes.keys()].forEach((id) => this.stopTrack(id));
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

  async renderMix() {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const rate = 44100;
    const offline = new Offline(2, Math.ceil((this.duration + (this.tracks.some((t) => t.effects.length) ? 6 : 0)) * rate), rate);
    await loadFx(offline);
    await prepareTuning(offline, this.tracks);
    this.tracks.forEach((track) => this.scheduleTrack(offline, track, 0, 0));
    return offline.startRendering();
  },
};
