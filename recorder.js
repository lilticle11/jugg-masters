/* RECORDER: microphone capture with MediaRecorder, plus a live level meter. */
const Recorder = {
  media: null,
  stream: null,
  chunks: [],
  analyser: null,
  source: null,
  samples: new Float32Array(2048),
  attempt: 0,

  // iOS 16.4+: 'play-and-record' while using the mic; 'playback' otherwise,
  // so the beat is audible even with the silent switch on.
  setSession(type) {
    try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* optional */ }
  },

  // Call directly from a tap so the permission prompt is allowed.
  // Resolves false if cancelled while waiting.
  async start(ctx) {
    if (!window.isSecureContext) throw new Error('The mic needs an https:// address (GitHub Pages is fine).');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw new Error('This browser cannot record. Open the page in Safari (update iOS if needed).');
    }
    const attempt = ++this.attempt;
    this.setSession('play-and-record');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (error) {
      this.setSession('playback');
      throw error;
    }
    if (attempt !== this.attempt) { // cancelled while the prompt was open
      stream.getTracks().forEach((t) => t.stop());
      this.setSession('playback');
      return false;
    }
    this.stream = stream;

    try {
      this.chunks = [];
      const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
        .find((t) => MediaRecorder.isTypeSupported?.(t));
      this.media = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      this.media.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The recorder did not start. Try again.')), 5000);
        this.media.onstart = () => { clearTimeout(timer); resolve(); };
        this.media.onerror = (e) => { clearTimeout(timer); reject(e.error || new Error('Recorder failed.')); };
        this.media.start();
      });
    } catch (error) {
      this.release();
      throw error;
    }

    // Level meter only: never connected to the speakers
    // The meter is optional, so a failure here must not stop the recording
    try {
      this.source = ctx.createMediaStreamSource(stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.source.connect(this.analyser);
    } catch (error) {
      console.warn('Live waveform unavailable', error);
      this.analyser = null;
    }
    return true;
  },

  cancel() { this.attempt++; },

  level() {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    return this.samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
  },

  release() {
    this.source?.disconnect();
    this.source = this.analyser = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.setSession('playback');
  },

  // Resolves with the recording as a Blob
  stop() {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        const blob = new Blob(this.chunks, { type: this.media.mimeType || this.chunks[0]?.type });
        this.release();
        resolve(blob);
      };
      const timer = setTimeout(finish, 4000);
      this.media.onstop = finish;
      if (this.media.state === 'inactive') finish();
      else this.media.stop();
    });
  },
};
