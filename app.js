/* APP: connects the screen to the Engine and Recorder. */
const $ = (id) => document.getElementById(id);

let selectedId = null;
let mode = 'idle';       // 'idle' | 'arming' | 'recording' | 'saving'
let take = null;         // the recording in progress
let importing = false;
let importTarget = null; // track the file picker was opened for
let viewLength = 8;      // seconds shown across the screen
const views = new Map(); // track id -> { canvas, playhead }
const peakCache = new WeakMap();

const PEAKS_PER_SECOND = 100;

function setStatus(message, isError = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', isError);
}

function showError(error) {
  console.error(error);
  const messages = {
    NotAllowedError: 'Microphone blocked. In Safari tap "aA" or the page menu → Website Settings → Microphone → Allow, then reload.',
    NotFoundError: 'No microphone found.',
    NotReadableError: 'The microphone is in use. End any call or other recording app, then try again.',
  };
  setStatus(messages[error?.name] || error?.message || 'Something went wrong. Try again.', true);
}

const formatTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const selected = () => Engine.tracks.find((t) => t.id === selectedId);
const songTime = () => (take ? take.position : 0) +
  (take ? Math.max(0, Engine.ctx.currentTime - Engine.startedAt) : Engine.currentTime);

const trackCounts = { vocal: 0, beat: 0 };

function newTrack(type) {
  const count = ++trackCounts[type];
  return Engine.addTrack(type, `${type === 'vocal' ? 'Vocal' : 'Beat'} ${count}`);
}

/* ---------- Waveforms ---------- */

// Summarise each file once so redraws stay fast
function peaksFor(buffer) {
  if (!peakCache.has(buffer)) {
    const data = buffer.getChannelData(0);
    const size = buffer.sampleRate / PEAKS_PER_SECOND;
    const peaks = new Float32Array(Math.ceil(data.length / size));
    for (let i = 0; i < data.length; i++) {
      const p = Math.floor(i / size);
      peaks[p] = Math.max(peaks[p], Math.abs(data[i]));
    }
    peakCache.set(buffer, peaks);
  }
  return peakCache.get(buffer);
}

function drawTrack(track) {
  const view = views.get(track.id);
  if (!view) return;
  const { canvas } = view;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  const g = canvas.getContext('2d');
  const pxPerSecond = canvas.width / viewLength;
  const bar = (x, peak) => {
    const height = Math.max(ratio, Math.min(1, peak) * canvas.height);
    g.fillRect(x, (canvas.height - height) / 2, 1, height);
  };

  for (const clip of track.clips) {
    const peaks = peaksFor(clip.buffer);
    const left = Math.floor(clip.start * pxPerSecond);
    const width = Math.max(1, Math.round(clip.duration * pxPerSecond));
    g.fillStyle = 'rgba(139, 92, 246, .2)';
    g.fillRect(left, 0, width, canvas.height);
    g.fillStyle = '#c4b5fd';
    for (let x = 0; x < width; x++) {
      const from = Math.floor((clip.offset + x / pxPerSecond) * PEAKS_PER_SECOND);
      const to = Math.max(from + 1, Math.floor((clip.offset + (x + 1) / pxPerSecond) * PEAKS_PER_SECOND));
      let peak = 0;
      for (let i = from; i < to && i < peaks.length; i++) peak = Math.max(peak, peaks[i]);
      bar(left + x, peak);
    }
  }

  // Live waveform of the take being recorded
  if (take?.track === track) {
    g.fillStyle = '#f0414f';
    for (const [time, level] of take.levels) {
      for (let x = 0; x < Math.max(2, pxPerSecond / 50); x++) bar(Math.floor(time * pxPerSecond) + x, level);
    }
  }
}

const drawAll = () => Engine.tracks.forEach(drawTrack);

function fitLength() {
  viewLength = Math.max(8, Engine.duration);
  $('seek').max = viewLength;
  $('length').textContent = formatTime(Engine.duration);
}

/* ---------- Track list ---------- */

function createCard(track) {
  const card = document.createElement('section');
  card.className = 'track';
  card.dataset.id = track.id;
  card.innerHTML = `
    <div class="row">
      <input class="name" aria-label="Track name" maxlength="60">
      <button class="mute" aria-label="Mute">M</button>
      <button class="solo" aria-label="Solo">S</button>
    </div>
    <div class="row">
      <button class="arm"></button>
      <button class="more" aria-label="Track options">•••</button>
    </div>
    <div class="lane"><canvas></canvas><div class="playhead"></div><div class="hint"></div></div>
    <label class="volume">Vol <input type="range" min="0" max="150"><span></span></label>
    <div class="tools" hidden>
      <button class="earlier">◀ Nudge 50 ms</button>
      <button class="later">Nudge 50 ms ▶</button>
      <button class="load">Import audio</button>
      <button class="undo">Undo last take</button>
      <button class="clear">Clear audio</button>
      <button class="delete">Delete track</button>
    </div>`;
  const find = (s) => card.querySelector(s);
  const isSelected = track.id === selectedId;
  card.classList.toggle('selected', isSelected);

  find('.name').value = track.name;
  find('.name').onchange = (e) => {
    track.name = e.target.value.trim() || track.name;
    e.target.value = track.name;
  };
  const kind = track.type === 'vocal' ? '🎙 Vocal' : '🎵 Instrumental';
  find('.arm').textContent = `${kind} · ${isSelected ? '● Selected' : 'Select to record'}`;
  find('.arm').onclick = () => { selectedId = track.id; renderTracks(); };
  find('.hint').textContent = track.clips.length || take?.track === track ? '' : 'Empty track';

  for (const [key, property] of [['mute', 'muted'], ['solo', 'solo']]) {
    const button = find(`.${key}`);
    button.classList.toggle('on', track[property]);
    button.setAttribute('aria-pressed', track[property]);
    button.onclick = () => {
      track[property] = !track[property];
      button.classList.toggle('on', track[property]);
      button.setAttribute('aria-pressed', track[property]);
      Engine.updateGains(take?.track.id);
    };
  }

  const slider = find('.volume input');
  const readout = find('.volume span');
  slider.value = Math.round(track.volume * 100);
  readout.textContent = `${slider.value}%`;
  slider.oninput = () => {
    track.volume = slider.value / 100;
    readout.textContent = `${slider.value}%`;
    Engine.updateGains(take?.track.id);
  };

  find('.more').onclick = () => { find('.tools').hidden = !find('.tools').hidden; };

  // Changes to audio reschedule playback so it stays in sync
  const edit = async (change) => {
    if (mode !== 'idle') return setStatus('Finish recording first.', true);
    change();
    fitLength();
    drawAll();
    find('.hint').textContent = track.clips.length ? '' : 'Empty track';
    try { await Engine.seek(Engine.currentTime); } catch (error) { showError(error); }
  };
  const nudge = (seconds) => edit(() => { Engine.nudge(track, seconds); track.history = []; });
  find('.earlier').onclick = () => nudge(-0.05);
  find('.later').onclick = () => nudge(0.05);
  find('.load').onclick = () => pickFile(track);
  find('.undo').onclick = () => edit(() => {
    if (!track.history.length) return setStatus('Nothing to undo on this track.');
    track.clips = track.history.pop();
  });
  find('.clear').onclick = () => {
    if (track.clips.length && confirm(`Clear all audio on "${track.name}"?`)) {
      edit(() => { track.history.push(track.clips); track.clips = []; });
    }
  };
  find('.delete').onclick = () => {
    if (mode !== 'idle') return setStatus('Finish recording first.', true);
    if (!confirm(`Delete "${track.name}"?`)) return;
    Engine.removeTrack(track.id);
    Engine.updateGains();
    if (selectedId === track.id) selectedId = null;
    renderTracks();
  };

  find('.lane').onclick = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    seek((event.clientX - box.left) / box.width * viewLength);
  };

  views.set(track.id, { canvas: find('canvas'), playhead: find('.playhead') });
  return card;
}

function renderTracks() {
  const scroll = document.querySelector('main').scrollTop;
  views.clear();
  $('tracks').replaceChildren(...Engine.tracks.map(createCard));
  document.querySelector('main').scrollTop = scroll;
  fitLength();
  drawAll();
  updateUI();
}

function updateUI() {
  const busy = mode !== 'idle';
  document.body.classList.toggle('recording', mode === 'recording');
  $('recordBtn').querySelector('small').textContent =
    { idle: 'Record', arming: 'Cancel', recording: 'Finish', saving: 'Saving' }[mode];
  $('recordBtn').disabled = mode === 'saving';
  for (const id of ['importBtn', 'addBtn']) $(id).disabled = busy || importing;
  $('exportBtn').disabled = busy || importing || Engine.duration === 0;
  for (const id of ['playBtn', 'restartBtn', 'seek']) $(id).disabled = busy;

  const time = mode === 'recording' ? songTime() : Engine.currentTime;
  $('time').textContent = formatTime(time);
  $('seek').value = time;
  for (const view of views.values()) {
    view.playhead.style.left = `${Math.min(100, time / viewLength * 100)}%`;
  }
}

/* ---------- Transport ---------- */

async function play() {
  if (mode !== 'idle') return;
  Engine.unlock();
  if (!Engine.duration) return setStatus('Nothing to play yet. Import a beat or record.');
  if (!Engine.playing && Engine.position >= Engine.duration - 0.01) Engine.position = 0;
  try { await Engine.play(); setStatus('Playing'); } catch (error) { showError(error); }
  updateUI();
}

function pause() {
  if (mode === 'arming') return cancelArming();
  if (mode === 'recording') return finishTake();
  Engine.pause();
  updateUI();
}

async function stop() {
  if (mode === 'arming') cancelArming();
  if (mode === 'recording') await finishTake();
  Engine.stop();
  updateUI();
}

async function restart() {
  if (mode !== 'idle') return;
  Engine.unlock();
  Engine.stop();
  await play();
  updateUI();
}

async function seek(seconds) {
  if (mode !== 'idle') return;
  Engine.unlock();
  try { await Engine.seek(Math.min(seconds, viewLength)); } catch (error) { showError(error); }
  updateUI();
}

/* ---------- Recording ---------- */

function cancelArming() {
  Recorder.cancel();
  mode = 'idle';
  setStatus('Recording cancelled.');
  updateUI();
}

async function record() {
  if (mode === 'recording') return finishTake();
  if (mode === 'arming') return cancelArming();
  if (mode !== 'idle' || importing) return;

  let track = selected();
  if (track?.type === 'beat' && track.clips.length) {
    return setStatus('A beat track is selected. Select or add a vocal track first.', true);
  }

  mode = 'arming';
  setStatus('Allow the microphone if your phone asks…');
  updateUI();
  try {
    Engine.unlock();
    Engine.pause();
    // No awaits before this line: iOS needs the tap for the mic prompt
    const started = await Recorder.start(Engine.context());
    if (!started) return;
    const recorderStartedAt = Engine.ctx.currentTime;

    if (!track) {
      track = newTrack('vocal');
      selectedId = track.id;
    }
    const position = Engine.position;
    await Engine.play();
    Engine.updateGains(track.id); // don't play the old take while re-recording it
    take = { track, position, leadIn: Math.max(0, Engine.startedAt - recorderStartedAt), levels: [] };
    mode = 'recording';
    renderTracks();
    document.querySelector(`[data-id="${track.id}"]`).scrollIntoView({ block: 'nearest' });
    setStatus(`● Recording on ${track.name}`);
  } catch (error) {
    if (Recorder.stream) await Recorder.stop();
    Engine.pause();
    mode = 'idle';
    showError(error);
    updateUI();
  }
}

async function finishTake() {
  if (mode !== 'recording') return;
  const { track, position, leadIn } = take;
  mode = 'saving';
  Engine.pause();
  setStatus('Saving take…');
  updateUI();
  try {
    const blob = await Recorder.stop();
    if (!blob.size) throw new Error('No sound was captured. Check the mic and try again.');
    const buffer = await Engine.decode(await blob.arrayBuffer());
    const delay = Math.max(0, Number($('latency').value) || 0) / 1000;
    if (!Engine.addClip(track, buffer, position - leadIn - delay)) {
      throw new Error('That take was too short to keep.');
    }
    Engine.position = position; // back to where the take began, ready to listen
    setStatus(`Take saved on ${track.name}. Press Play to hear it.`);
  } catch (error) {
    showError(error);
  }
  take = null;
  mode = 'idle';
  renderTracks();
}

/* ---------- Import and export ---------- */

function pickFile(track) {
  if (mode !== 'idle' || importing) return;
  Engine.unlock();
  importTarget = track;
  $('fileInput').value = '';
  $('fileInput').click();
}

$('fileInput').onchange = async () => {
  const file = $('fileInput').files[0];
  if (!file) return;
  importing = true;
  updateUI();
  setStatus(`Loading ${file.name}…`);
  try {
    if (!file.size) throw new Error('That file is empty. If it is in iCloud, download it in Files first.');
    const data = await file.arrayBuffer().catch(() => {
      throw new Error('Could not open the file. If it is in iCloud, download it in Files first.');
    });
    const buffer = await Engine.decode(data).catch(() => {
      throw new Error(`Could not read "${file.name}". Use an unprotected MP3, WAV or M4A.`);
    });

    let track = Engine.tracks.includes(importTarget) ? importTarget : null;
    if (track?.clips.length && !confirm(`Replace the audio on "${track.name}"?`)) {
      setStatus('Import cancelled.');
    } else {
      const name = file.name.replace(/\.[^.]+$/, '');
      if (!track) track = Engine.addTrack('beat', name);
      else if (track.type === 'beat') track.name = name;
      if (track.clips.length) { track.history.push(track.clips); track.clips = []; }
      Engine.addClip(track, buffer, 0);
      renderTracks();
      await Engine.seek(Engine.currentTime).catch(showError);
      setStatus(`Loaded ${file.name}`);
    }
  } catch (error) {
    showError(error);
  }
  importing = false;
  updateUI();
};

let mixUrl = null;
let mixFile = null;

async function exportMix() {
  if (mode !== 'idle' || !Engine.duration) return;
  Engine.unlock();
  Engine.pause();
  importing = true;
  updateUI();
  setStatus('Creating WAV…');
  try {
    const blob = encodeWav(await Engine.renderMix());
    URL.revokeObjectURL(mixUrl);
    mixUrl = URL.createObjectURL(blob);
    mixFile = new File([blob], 'jugg-masters-mix.wav', { type: 'audio/wav' });
    $('downloadLink').href = mixUrl;
    // Sharing needs its own tap, so offer it in a dialog
    $('shareBtn').hidden = !navigator.canShare?.({ files: [mixFile] });
    $('exportDialog').showModal();
    setStatus('WAV ready.');
  } catch (error) {
    showError(error);
  }
  importing = false;
  updateUI();
}

/* ---------- Wiring ---------- */

$('playBtn').onclick = play;
$('pauseBtn').onclick = pause;
$('stopBtn').onclick = stop;
$('restartBtn').onclick = restart;
$('recordBtn').onclick = record;
$('importBtn').onclick = () => pickFile(null);
$('exportBtn').onclick = exportMix;
$('seek').onchange = () => seek(Number($('seek').value));
$('closeExport').onclick = () => $('exportDialog').close();
$('shareBtn').onclick = () => navigator.share({ files: [mixFile] })
  .catch((error) => error.name !== 'AbortError' && showError(error));

$('addBtn').onclick = () => $('addDialog').showModal();
$('addDialog').onclick = (event) => {
  const type = event.target.dataset.type;
  if (type === undefined) return;
  $('addDialog').close();
  if (!type) return;
  const track = newTrack(type);
  selectedId = track.id;
  renderTracks();
  // A track added during playback joins in once it has audio
  document.querySelector(`[data-id="${track.id}"]`).scrollIntoView({ block: 'nearest' });
};

// Any tap re-wakes audio that iOS has paused
for (const type of ['touchend', 'click']) {
  document.addEventListener(type, () => { try { Engine.unlock(); } catch (e) { showError(e); } }, true);
}

// Keyboard shortcuts when testing on a computer
document.addEventListener('keydown', (event) => {
  if (event.target.matches('input, button, summary') || event.repeat || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Space') { event.preventDefault(); Engine.playing || mode !== 'idle' ? pause() : play(); }
  if (event.code === 'KeyR') record();
});

// Leaving the app: keep the take and stop the transport
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (mode === 'recording') finishTake();
  else { Engine.pause(); updateUI(); }
});

function tick() {
  if (mode === 'recording') {
    const time = songTime();
    take.levels.push([time, Recorder.level()]);
    if (time > viewLength - 1) { // grow the timeline as you record
      viewLength = time + 8;
      $('seek').max = viewLength;
      drawAll();
    } else {
      drawTrack(take.track);
    }
    if (Engine.ctx.state !== 'running') finishTake(); // phone call, Siri, etc.
    else setStatus(`● REC ${formatTime(Math.max(0, time - take.position))} on ${take.track.name}`);
    updateUI();
  } else if (Engine.playing) {
    if (Engine.ctx.state !== 'running') Engine.pause();
    else if (Engine.currentTime >= Engine.duration) { Engine.stop(); setStatus('Finished.'); }
    updateUI();
  }
  requestAnimationFrame(tick);
}

window.addEventListener('resize', drawAll);
window.addEventListener('beforeunload', (e) => { if (Engine.duration) e.preventDefault(); });

Recorder.setSession('playback');
try {
  $('latency').value = localStorage.getItem('micDelay') ?? 100;
  $('latency').onchange = () => localStorage.setItem('micDelay', $('latency').value);
} catch { /* storage unavailable */ }

renderTracks();
tick();
