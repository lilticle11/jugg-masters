/* RECORDER: microphone capture with MediaRecorder. */
const Recorder = {
  media: null,
  stream: null,
  chunks: [],

  // Resolves once the recorder is actually running
  async start() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw new Error('Recording needs a modern browser on https or localhost.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      // Voice-call processing hurts vocals, so turn it off
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.chunks = [];
    this.media = new MediaRecorder(this.stream);
    this.media.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    await new Promise((resolve) => {
      this.media.onstart = resolve;
      this.media.start();
    });
  },

  // Resolves with the recorded audio as a Blob
  stop() {
    return new Promise((resolve) => {
      this.media.onstop = () => {
        this.stream.getTracks().forEach((t) => t.stop()); // releases the mic
        resolve(new Blob(this.chunks, { type: this.media.mimeType }));
      };
      this.media.stop();
    });
  },
};
