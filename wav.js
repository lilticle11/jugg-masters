/* WAV: turns an AudioBuffer into a 16-bit PCM .wav Blob. */
function encodeWav(buffer) {
  const channels = buffer.numberOfChannels;
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  const blockAlign = channels * 2;
  const dataSize = buffer.length * blockAlign;
  const view = new DataView(new ArrayBuffer(44 + dataSize));

  // If the mix is louder than full scale, turn it all down to avoid distortion
  let peak = 1;
  for (const channel of data) {
    for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
  }

  const text = (offset, str) =>
    [...str].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));

  text(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);                               // fmt chunk size
  view.setUint16(20, 1, true);                                // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * blockAlign, true);   // bytes per second
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);                               // bits per sample
  text(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < channels; c++) {
      const s = data[c][i] / peak;
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}
