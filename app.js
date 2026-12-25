/* APP: connects the screen to the Engine and Recorder. */
const $ = (id) => document.getElementById(id);

let selectedId = null;
let mode = 'idle';       // 'idle' | 'arming' | 'recording' | 'saving'
let take = null;         // the recording in progress
let importing = false;
let importTarget = null; // track the file picker was opened for
let editingId = null;    // track shown in the track sheet
let pxPerSecond = 50;
let drag = null;         // timeline scrub in progress
const lanes = new Map(); // track id -> canvas
const peakCache = new WeakMap();
const undoStack = [];
const redoStack = [];
const sourceAudio = new WeakMap(); // decoded buffer -> original file bytes, for saving

const PEAKS_PER_SECOND = 100;
const COLORS = ['#f4483c', '#b14bff', '#2f95f5', '#14c6d1', '#f25cc1', '#f5a623'];
const colorOf = (track) => COLORS[(track.id - 1) % COLORS.length];
const ICONS = {
  vocal: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  beat: '<svg viewBox="0 0 24 24"><circle cx="7" cy="18" r="3"/><circle cx="18" cy="16" r="3"/><path d="M10 18V5l11-2v13"/></svg>',
};

function setStatus(message, isError = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', isError);
}

function showError(error) {
  console.error(error);
  const messages = {
    NotAllowedError: 'Microphone blocked. In Safari open the page menu → Website Settings → Microphone → Allow, then reload.',
    NotFoundError: 'No microphone found.',
    NotReadableError: 'The microphone is in use. End any call or other recording app, then try again.',
  };
  setStatus(messages[error?.name] || error?.message || 'Something went wrong. Try again.', true);
}

const formatTime = (s) => {
  const tenths = Math.floor(s * 10);
  return `${String(Math.floor(tenths / 600)).padStart(2, '0')}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
};
const selected = () => Engine.tracks.find((t) => t.id === selectedId);
const songTime = () => mode === 'recording'
  ? take.position + Math.max(0, Engine.ctx.currentTime - Engine.startedAt)
  : Engine.currentTime;

const trackCounts = { vocal: 0, beat: 0 };

function newTrack(type) {
  const count = ++trackCounts[type];
  return Engine.addTrack(type, `${type === 'vocal' ? 'Vocal' : 'Beat'} ${count}`);
}

/* ---------- Undo and redo ---------- */

// Clip lists are never changed in place, so a snapshot is just references
const snapshot = () => Engine.tracks.map((track) => ({ track, clips: track.clips }));

function checkpoint(state = snapshot()) {
  undoStack.push(state);
  redoStack.length = 0;
  markChanged();
}

async function travel(from, to) {
  if (mode !== 'idle' || importing || !from.length) return;
  Engine.unlock();
  const wasPlaying = Engine.playing;
  Engine.pause();
  to.push(snapshot());
  markChanged();
  Engine.tracks = from.pop().map(({ track, clips }) => Object.assign(track, { clips }));
  if (!selected()) selectedId = null;
  renderTracks();
  if (wasPlaying) await Engine.play().catch(showError);
  updateUI();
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

// The playhead sits at the left of the timeline. While recording it moves
// right so you can see the audio you have just captured.
const anchor = () => (mode === 'recording' ? $('ruler').clientWidth * 0.7 : 0);

function prepare(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  return { g, width, height };
}

function drawRuler(left) {
  const { g, width, height } = prepare($('ruler'));
  const step = [1, 2, 5, 10, 30, 60].find((s) => s * pxPerSecond >= 45) || 60;
  g.font = '11px ui-monospace, Menlo, monospace';
  const first = Math.max(0, Math.floor(left / step) * step);
  for (let t = first; t < left + width / pxPerSecond; t += step / 4) {
    const x = (t - left) * pxPerSecond;
    const major = Math.abs(t / step - Math.round(t / step)) < 0.01;
    g.fillStyle = '#55555f';
    g.fillRect(x, major ? 6 : height - 12, 1, height);
    g.fillStyle = '#9a98a6';
    if (major) g.fillText(formatTime(t).slice(0, 5), x + 4, 16);
  }
}

function drawLane(track, left) {
  const canvas = lanes.get(track.id);
  if (!canvas) return;
  const { g, width, height } = prepare(canvas);
  const color = colorOf(track);
  const bar = (x, peak) => {
    const size = Math.max(1, Math.min(1, peak) * (height - 14));
    g.fillRect(x, (height - size) / 2, 1, size);
  };
  g.globalAlpha = Engine.gainFor(track) ? 1 : 0.35; // dim muted tracks

  for (const clip of track.clips) {
    const x = (clip.start - left) * pxPerSecond;
    const w = Math.max(2, clip.duration * pxPerSecond);
    if (x > width || x + w < 0) continue;
    g.fillStyle = `${color}55`;
    g.beginPath();
    if (g.roundRect) g.roundRect(x, 4, w, height - 8, 8);
    else g.rect(x, 4, w, height - 8);
    g.fill();

    const peaks = peaksFor(clip.buffer);
    g.fillStyle = color;
    for (let px = Math.max(0, Math.floor(-x)); px < Math.min(w, width - x); px++) {
      const from = Math.floor((clip.offset + px / pxPerSecond) * PEAKS_PER_SECOND);
      const to = Math.max(from + 1, Math.floor((clip.offset + (px + 1) / pxPerSecond) * PEAKS_PER_SECOND));
      let peak = 0;
      for (let i = from; i < to && i < peaks.length; i++) peak = Math.max(peak, peaks[i]);
      bar(x + px, peak);
    }
  }

  // Live waveform of the take being recorded
  if (take?.track === track) {
    g.fillStyle = '#ff5663';
    for (const [time, level] of take.levels) {
      const x = (time - left) * pxPerSecond;
      for (let i = 0; i < Math.max(2, pxPerSecond / 50); i++) bar(x + i, level);
    }
  }
}

function drawAll() {
  const left = songTime() - anchor() / pxPerSecond;
  drawRuler(left);
  Engine.tracks.forEach((track) => drawLane(track, left));
  const laneStart = $('ruler').offsetLeft;
  $('playhead').style.left = `${laneStart + anchor()}px`;
}

/* ---------- Tracks ---------- */

function createRow(track) {
  const row = document.createElement('section');
  row.className = 'track';
  row.dataset.id = track.id;
  row.style.setProperty('--color', colorOf(track));
  row.classList.toggle('selected', track.id === selectedId);
  row.innerHTML = `
    <div class="head">
      <button class="arm" aria-label="Select to record">${ICONS[track.type]}</button>
      <div class="info">
        <button class="title"><span></span></button>
        <button class="chip" aria-label="Track mix and options"></button>
      </div>
    </div>
    <canvas class="lane scrub"></canvas>`;
  const find = (s) => row.querySelector(s);
  find('.title span').textContent = track.name;
  find('.chip').textContent = track.muted ? 'Muted'
    : track.solo ? 'Solo' : `Mix ${Math.round(track.volume * 100)}%`;
  const fx = document.createElement('button');
  fx.className = 'fx';
  fx.textContent = track.effects.length ? `FX ${track.effects.length}` : 'FX';
  fx.onclick = () => openFx(track);
  find('.info').append(fx);
  find('.arm').onclick = find('.title').onclick = () => { selectedId = track.id; renderTracks(); };
  find('.chip').onclick = () => openTrack(track);
  makeScrubbable(find('.lane'));
  lanes.set(track.id, find('.lane'));
  return row;
}

function renderTracks() {
  const scroll = document.querySelector('main').scrollTop;
  lanes.clear();
  $('tracks').replaceChildren(...Engine.tracks.map(createRow));
  document.querySelector('main').scrollTop = scroll;
  updateUI();
}

// Volume, mute, solo and name for one track
function mixStrip(track) {
  const strip = document.createElement('div');
  strip.className = 'strip';
  strip.style.setProperty('--color', colorOf(track));
  strip.innerHTML = `
    <div class="row">
      <input class="name" aria-label="Track name" maxlength="60">
      <button class="mute" aria-label="Mute">M</button>
      <button class="solo" aria-label="Solo">S</button>
    </div>
    <label class="volume">Vol <input type="range" min="0" max="150"><span></span></label>`;
  const find = (s) => strip.querySelector(s);
  const changed = () => { markChanged(); Engine.updateGains(take?.track.id); renderTracks(); };

  find('.name').value = track.name;
  find('.name').onchange = (e) => {
    track.name = e.target.value.trim() || track.name;
    e.target.value = track.name;
    markChanged();
    renderTracks();
  };

  for (const [key, property] of [['mute', 'muted'], ['solo', 'solo']]) {
    const button = find(`.${key}`);
    const show = () => {
      button.classList.toggle('on', track[property]);
      button.setAttribute('aria-pressed', track[property]);
    };
    show();
    button.onclick = () => { track[property] = !track[property]; show(); changed(); };
  }

  const slider = find('.volume input');
  const readout = find('.volume span');
  slider.value = Math.round(track.volume * 100);
  readout.textContent = `${slider.value}%`;
  slider.oninput = () => {
    track.volume = slider.value / 100;
    readout.textContent = `${slider.value}%`;
    changed();
  };
  return strip;
}

function openTrack(track) {
  editingId = track.id;
  $('trackMix').replaceChildren(mixStrip(track));
  $('trackDialog').showModal();
  document.activeElement.blur(); // don't pop up the keyboard
}

const editing = () => Engine.tracks.find((t) => t.id === editingId);

// Changes to audio reschedule playback so it stays in sync
async function edit(change) {
  if (mode !== 'idle') return setStatus('Finish recording first.', true);
  checkpoint();
  change();
  renderTracks();
  try { await Engine.seek(Engine.currentTime); } catch (error) { showError(error); }
  updateUI();
}

/* ---------- Scrubbing ---------- */

// Drag the ruler or a lane sideways to move through the song
function makeScrubbable(element) {
  element.onpointerdown = (down) => {
    if (mode !== 'idle') return;
    drag = { element, x: down.clientX, time: Engine.currentTime, moved: false, resume: false };
    element.setPointerCapture(down.pointerId);
  };
  element.onpointermove = (move) => {
    if (drag?.element !== element) return;
    const dx = move.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 6) return;
    if (!drag.moved) { drag.moved = true; drag.resume = Engine.playing; Engine.pause(); }
    Engine.position = Math.min(Engine.duration, Math.max(0, drag.time - dx / pxPerSecond));
    updateUI();
  };
  element.onpointerup = element.onpointercancel = () => {
    if (drag?.element !== element) return;
    const { resume } = drag;
    drag = null;
    if (resume) play();
  };
}

function updateUI() {
  const busy = mode !== 'idle';
  document.body.classList.toggle('recording', mode === 'recording');
  $('recordBtn').classList.toggle('arming', mode === 'arming');
  $('recordBtn').setAttribute('aria-label',
    { idle: 'Record', arming: 'Cancel', recording: 'Finish take', saving: 'Saving' }[mode]);
  $('recordBtn').disabled = mode === 'saving';
  $('playBtn').classList.toggle('playing', Engine.playing);
  $('playBtn').setAttribute('aria-label', Engine.playing ? 'Pause' : 'Play');
  for (const id of ['importBtn', 'addBtn', 'mixerBtn']) $(id).disabled = busy || importing;
  $('exportBtn').disabled = busy || importing || Engine.duration === 0;
  $('restartBtn').disabled = busy;
  $('undoBtn').disabled = busy || importing || !undoStack.length;
  $('redoBtn').disabled = busy || importing || !redoStack.length;
  $('time').textContent = formatTime(songTime());
  showSaveState();
  drawAll();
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

    const before = snapshot();
    if (!track) {
      track = newTrack('vocal');
      selectedId = track.id;
    }
    const position = Engine.position;
    await Engine.play();
    Engine.updateGains(track.id); // don't play the old take while re-recording it
    take = { track, before, position, leadIn: Math.max(0, Engine.startedAt - recorderStartedAt), levels: [] };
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
  const { track, before, position, leadIn } = take;
  mode = 'saving';
  Engine.pause();
  setStatus('Saving take…');
  updateUI();
  try {
    const blob = await Recorder.stop();
    if (!blob.size) throw new Error('No sound was captured. Check the mic and try again.');
    const bytes = await blob.arrayBuffer();
    const buffer = await Engine.decode(bytes.slice(0));
    sourceAudio.set(buffer, bytes);
    const delay = Math.max(0, Number($('latency').value) || 0) / 1000;
    if (!Engine.addClip(track, buffer, position - leadIn - delay)) {
      throw new Error('That take was too short to keep.');
    }
    checkpoint(before);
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
    const buffer = await Engine.decode(data.slice(0)).catch(() => {
      throw new Error(`Could not read "${file.name}". Use an unprotected MP3, WAV or M4A.`);
    });

    sourceAudio.set(buffer, data);

    let track = Engine.tracks.includes(importTarget) ? importTarget : null;
    if (track?.clips.length && !confirm(`Replace the audio on "${track.name}"?`)) {
      setStatus('Import cancelled.');
    } else {
      const name = file.name.replace(/\.[^.]+$/, '');
      checkpoint();
      if (!track) track = Engine.addTrack('beat', name);
      else if (track.type === 'beat') track.name = name;
      track.clips = [];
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

// Clears everything before a project is opened or closed
function resetStudio(tracks) {
  Engine.stop();
  Engine.tracks = tracks;
  Engine.nextId = Math.max(0, ...tracks.map((t) => t.id)) + 1;
  for (const type of ['vocal', 'beat']) trackCounts[type] = tracks.filter((t) => t.type === type).length;
  undoStack.length = redoStack.length = 0;
  selectedId = null;
  take = null;
  mixFile = null;
  $('tracks').replaceChildren();
  lanes.clear();
}

/* ---------- Wiring ---------- */

$('playBtn').onclick = () => (Engine.playing || mode !== 'idle' ? pause() : play());
$('stopBtn').onclick = stop;
$('restartBtn').onclick = restart;
$('recordBtn').onclick = record;
$('undoBtn').onclick = () => travel(undoStack, redoStack);
$('redoBtn').onclick = () => travel(redoStack, undoStack);
$('importBtn').onclick = () => pickFile(null);
$('exportBtn').onclick = exportMix;
$('settingsBtn').onclick = () => $('settingsDialog').showModal();
$('closeExport').onclick = () => $('exportDialog').close();
$('shareBtn').onclick = () => navigator.share({ files: [mixFile] })
  .catch((error) => error.name !== 'AbortError' && showError(error));
for (const button of document.querySelectorAll('.close')) {
  button.onclick = () => button.closest('dialog').close();
}

$('mixerBtn').onclick = () => {
  $('mixerList').replaceChildren(...Engine.tracks.map(mixStrip));
  if (!Engine.tracks.length) $('mixerList').textContent = 'No tracks yet.';
  $('mixerDialog').showModal();
  document.activeElement.blur();
};

$('earlierBtn').onclick = () => edit(() => Engine.nudge(editing(), -0.05));
$('laterBtn').onclick = () => edit(() => Engine.nudge(editing(), 0.05));
$('loadBtn').onclick = () => {
  const track = editing();
  $('trackDialog').close(); // the file picker can't open from behind a sheet
  pickFile(track);
};
$('clearBtn').onclick = () => {
  const track = editing();
  $('trackDialog').close();
  if (track.clips.length) edit(() => { track.clips = []; });
};
$('deleteBtn').onclick = () => {
  const track = editing();
  $('trackDialog').close();
  if (!confirm(`Delete "${track.name}"?`)) return;
  edit(() => {
    Engine.removeTrack(track.id);
    Engine.updateGains();
    if (selectedId === track.id) selectedId = null;
  });
};

$('zoom').oninput = () => { pxPerSecond = Number($('zoom').value); drawAll(); };
makeScrubbable($('ruler'));

$('addBtn').onclick = () => $('addDialog').showModal();
$('addDialog').onclick = (event) => {
  const type = event.target.dataset.type;
  if (type === undefined) return;
  $('addDialog').close();
  if (!type) return;
  checkpoint();
  const track = newTrack(type);
  selectedId = track.id;
  renderTracks();
  document.querySelector(`[data-id="${track.id}"]`).scrollIntoView({ block: 'nearest' });
};

// Any tap re-wakes audio that iOS has paused
for (const type of ['touchend', 'click']) {
  document.addEventListener(type, () => { try { Engine.unlock(); } catch (e) { showError(e); } }, true);
}

// Keyboard shortcuts when testing on a computer
document.addEventListener('keydown', (event) => {
  if (!inStudio() || event.target.matches('input, button') || event.repeat || event.metaKey || event.ctrlKey) return;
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

Recorder.setSession('playback');
try {
  $('latency').value = localStorage.getItem('micDelay') ?? 100;
  $('latency').onchange = () => localStorage.setItem('micDelay', $('latency').value);
} catch { /* storage unavailable */ }

tick();
