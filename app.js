/* APP: connects the buttons and timeline to the Engine and Recorder. */
const $ = (id) => document.getElementById(id);

let pxPerSecond = Number($('zoom').value);
let take = null;   // info about the recording in progress
let busy = false;  // blocks double clicks while audio is starting or saving
let takeCount = 0;

const setStatus = (message) => { $('status').textContent = message; };
const panelWidth = () => document.querySelector('.ruler-row .panel').offsetWidth;

const formatTime = (s) =>
  `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/* ---------- Drawing ---------- */

function render() {
  const visibleWidth = $('scroller').clientWidth - panelWidth();
  const seconds = Math.max(Engine.duration + 10, visibleWidth / pxPerSecond);
  const laneWidth = Math.ceil(seconds * pxPerSecond);
  $('timeline').style.width = `${panelWidth() + laneWidth}px`;

  renderRuler(seconds);
  $('tracks').replaceChildren(...Engine.tracks.map(createTrackRow));
  $('empty').hidden = Engine.tracks.length > 0;
  updateButtons();
  updatePlayhead();
}

function renderRuler(seconds) {
  const step = [1, 2, 5, 10, 30, 60].find((s) => s * pxPerSecond >= 60) || 60;
  const ticks = [];
  for (let t = 0; t < seconds; t += step) {
    const tick = document.createElement('div');
    tick.className = 'tick';
    tick.style.left = `${t * pxPerSecond}px`;
    tick.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    ticks.push(tick);
  }
  $('ruler').replaceChildren(...ticks);
}

function createTrackRow(track) {
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = `
    <div class="panel">
      <div class="track-top">
        <span class="track-name"></span>
        <button class="mute" title="Mute">M</button>
        <button class="solo" title="Solo">S</button>
        <button class="delete" title="Delete track">✕</button>
      </div>
      <label class="volume">Vol
        <input type="range" min="0" max="150">
        <span></span>
      </label>
    </div>
    <div class="lane"><div class="clip"><canvas></canvas></div></div>`;

  const find = (selector) => row.querySelector(selector);
  find('.track-name').textContent = track.name; // textContent: file names are not HTML
  find('.track-name').title = track.name;

  for (const key of ['mute', 'solo']) {
    const property = key === 'mute' ? 'muted' : 'solo';
    const button = find(`.${key}`);
    button.classList.toggle('on', track[property]);
    button.onclick = () => {
      track[property] = !track[property];
      button.classList.toggle('on', track[property]);
      Engine.updateGains();
    };
  }

  find('.delete').onclick = () => {
    if (!confirm(`Delete "${track.name}"?`)) return;
    Engine.removeTrack(track.id);
    Engine.updateGains();
    render();
  };

  const slider = find('.volume input');
  const readout = find('.volume span');
  slider.value = Math.round(track.volume * 100);
  readout.textContent = `${slider.value}%`;
  slider.oninput = () => {
    track.volume = slider.value / 100;
    readout.textContent = `${slider.value}%`;
    Engine.updateGains();
  };

  const clip = find('.clip');
  clip.style.left = `${track.start * pxPerSecond}px`;
  clip.style.width = `${track.buffer.duration * pxPerSecond}px`;
  drawWaveform(find('canvas'), track.buffer);
  makeDraggable(clip, track);
  return row;
}

function drawWaveform(canvas, buffer) {
  // Browsers limit canvas size; CSS stretches it for very long clips
  canvas.width = Math.max(1, Math.min(8000, Math.round(buffer.duration * pxPerSecond)));
  canvas.height = 86;
  const g = canvas.getContext('2d');
  const data = buffer.getChannelData(0);
  const perPixel = data.length / canvas.width;
  const middle = canvas.height / 2;
  g.fillStyle = '#c4b5fd';

  for (let x = 0; x < canvas.width; x++) {
    let peak = 0;
    const end = Math.min(data.length, (x + 1) * perPixel);
    for (let i = Math.floor(x * perPixel); i < end; i++) {
      peak = Math.max(peak, Math.abs(data[i]));
    }
    const height = Math.max(1, peak * canvas.height);
    g.fillRect(x, middle - height / 2, 1, height);
  }
}

// Drag a clip left or right to line it up
function makeDraggable(clip, track) {
  clip.onpointerdown = (down) => {
    if (take) return;
    const originalStart = track.start;
    clip.setPointerCapture(down.pointerId);

    clip.onpointermove = (move) => {
      const delta = (move.clientX - down.clientX) / pxPerSecond;
      // Always keep at least half a second on screen
      const min = Math.min(originalStart, 0.5 - track.buffer.duration, 0);
      track.start = Math.max(min, originalStart + delta);
      clip.style.left = `${track.start * pxPerSecond}px`;
    };

    clip.onpointerup = clip.onpointercancel = async () => {
      clip.onpointermove = clip.onpointerup = clip.onpointercancel = null;
      if (track.start === originalStart) return;
      await Engine.seek(Engine.currentTime); // reschedules if playing
      render();
    };
  };
}

function updateButtons() {
  $('playBtn').textContent = Engine.playing ? '❚❚ Pause' : '▶ Play';
  $('recordBtn').textContent = take ? '■ End take' : '● Record';
  $('recordBtn').classList.toggle('active', Boolean(take));
  $('exportBtn').disabled = busy || Boolean(take) || Engine.tracks.length === 0;
  $('fileInput').disabled = Boolean(take);
}

function updatePlayhead() {
  const time = Engine.currentTime;
  $('playhead').style.left = `${panelWidth() + time * pxPerSecond}px`;
  // Hide it when it scrolls underneath the track controls
  $('playhead').hidden = time * pxPerSecond < $('scroller').scrollLeft;
  $('time').textContent = formatTime(time);
}

// Runs every screen frame to move the playhead
function tick() {
  if (Engine.playing) {
    if (!take && Engine.currentTime >= Engine.duration) {
      Engine.stop();
      updateButtons();
    }
    updatePlayhead();

    // Follow the playhead
    const scroller = $('scroller');
    const x = Engine.currentTime * pxPerSecond;
    if (x > scroller.scrollLeft + scroller.clientWidth - panelWidth() - 40) {
      scroller.scrollLeft = x - 40;
    }
  }
  requestAnimationFrame(tick);
}

/* ---------- Actions ---------- */

// Prevents two audio actions from overlapping
async function guard(action) {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (error) {
    console.error(error);
    setStatus(error.name === 'NotAllowedError'
      ? 'Microphone blocked. Allow it in your browser settings and try again.'
      : `Something went wrong: ${error.message}`);
  } finally {
    busy = false;
    updateButtons();
    updatePlayhead();
  }
}

const togglePlay = () => guard(async () => {
  if (take) return finishTake();
  if (Engine.playing) return Engine.pause();
  if (!Engine.tracks.length) return setStatus('Import a beat or record something first.');
  if (Engine.position >= Engine.duration) Engine.position = 0;
  await Engine.play();
});

const stop = () => guard(async () => {
  if (take) await finishTake();
  Engine.stop();
  $('scroller').scrollLeft = 0;
});

const toggleRecord = () => guard(async () => {
  if (take) return finishTake();

  await Engine.init();
  Engine.pause();
  setStatus('Waiting for microphone…');
  await Recorder.start();
  const recorderStartedAt = Engine.ctx.currentTime;
  const position = Engine.position;
  await Engine.play();

  take = {
    position,
    // Audio captured before the beat started gets shifted off the front
    leadIn: Engine.startedAt - recorderStartedAt,
  };
  setStatus('Recording… press End take, Pause or Stop when done.');
});

async function finishTake() {
  const { position, leadIn } = take;
  Engine.pause();
  setStatus('Saving take…');
  try {
    const blob = await Recorder.stop();
    const buffer = await Engine.ctx.decodeAudioData(await blob.arrayBuffer());
    const delay = Math.max(0, Number($('latency').value) || 0) / 1000;
    Engine.addTrack(`Vocal ${++takeCount}`, buffer, position - leadIn - delay);
    setStatus('Take saved. Drag the clip if it needs lining up.');
  } finally {
    take = null;
    render();
  }
}

$('fileInput').onchange = (event) => guard(async () => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = ''; // lets you pick the same file again
  setStatus(`Loading ${file.name}…`);
  await Engine.init();
  const buffer = await Engine.ctx.decodeAudioData(await file.arrayBuffer())
    .catch(() => { throw new Error('This browser can’t read that file. Try MP3 or WAV.'); });
  const wasPlaying = Engine.playing;
  Engine.pause();
  Engine.addTrack(file.name.replace(/\.[^.]+$/, ''), buffer);
  if (wasPlaying) await Engine.play();
  render();
  setStatus('Beat loaded. Press Record to lay down vocals.');
});

$('exportBtn').onclick = () => guard(async () => {
  if (!Engine.tracks.length) return;
  await Engine.init();
  setStatus('Exporting…');
  const url = URL.createObjectURL(encodeWav(await Engine.renderMix()));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'jugg-masters-mix.wav';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  setStatus('Exported jugg-masters-mix.wav');
});

$('playBtn').onclick = togglePlay;
$('stopBtn').onclick = stop;
$('recordBtn').onclick = toggleRecord;

$('zoom').oninput = () => {
  pxPerSecond = Number($('zoom').value);
  render();
};

// Click the ruler or an empty part of a lane to move the playhead
$('timeline').onclick = (event) => {
  const lane = event.target.closest('.lane, .tick');
  if (!lane || event.target.closest('.clip') || take) return;
  const laneLeft = $('ruler').getBoundingClientRect().left;
  guard(() => Engine.seek((event.clientX - laneLeft) / pxPerSecond));
};

document.addEventListener('keydown', (event) => {
  if (event.target.matches('input, button') || event.repeat) return;
  if (event.code === 'Space') { event.preventDefault(); togglePlay(); }
  if (event.code === 'KeyR' && !event.ctrlKey && !event.metaKey) toggleRecord();
});

$('scroller').onscroll = updatePlayhead;
window.onresize = render;
// Tracks live in memory only, so warn before the page is closed
window.onbeforeunload = (e) => { if (Engine.tracks.length) e.preventDefault(); };

render();
tick();
