/* LIBRARY: the start screen, opening and saving projects, and leaving the studio. */
let project = null;     // { id, name } of the project in the studio
let revision = 0;       // goes up with every change
let savedRevision = 0;  // revision at the last save
let opening = false;
let saving = false;
let menuProject = null;

const inStudio = () => !$('studio').hidden;
const unsaved = () => revision !== savedRevision;

function markChanged() {
  revision++;
  showSaveState();
}

function showSaveState() {
  $('saveBtn').textContent = saving ? 'Saving' : unsaved() ? 'Save' : 'Saved';
  $('saveBtn').classList.toggle('primary', unsaved());
  $('saveBtn').disabled = saving || mode !== 'idle' || importing;
}

function libraryMessage(message, isError = false) {
  $('libraryStatus').textContent = message;
  $('libraryStatus').classList.toggle('error', isError);
}

/* ---------- Library screen ---------- */

async function renderLibrary() {
  try {
    const projects = await Storage.list();
    $('projects').replaceChildren(...projects.map(createProjectRow));
    libraryMessage(projects.length ? '' : 'No projects yet. Tap + to make your first song.');
  } catch (error) {
    console.error(error);
    libraryMessage('Could not open saved projects. Private browsing can block saving.', true);
  }
}

function createProjectRow(info) {
  const row = document.createElement('div');
  row.className = 'project';
  row.innerHTML = `
    <button class="open">
      <span class="art">${ICONS.beat}</span>
      <span class="text"><strong></strong><small></small></span>
    </button>
    <button class="more" aria-label="Project options">•••</button>`;
  const date = new Date(info.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  row.querySelector('strong').textContent = info.name;
  row.querySelector('small').textContent = `${info.tracks} track${info.tracks === 1 ? '' : 's'} • ${date}`;
  row.querySelector('.open').onclick = () => openProject(info);
  row.querySelector('.more').onclick = () => {
    menuProject = info;
    $('projectTitle').textContent = info.name;
    $('projectDialog').showModal();
  };
  return row;
}

/* ---------- Entering and leaving the studio ---------- */

function showStudio(info, tracks) {
  project = { id: info.id, name: info.name };
  resetStudio(tracks);
  revision = savedRevision = 0;
  $('projectName').value = project.name;
  $('library').hidden = true;
  $('studio').hidden = false;
  history.pushState({ studio: true }, ''); // lets the back swipe be caught
  renderTracks();
  showSaveState();
}

function newProject() {
  if (opening) return;
  Engine.unlock();
  const when = new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  showStudio({ id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, name: `Untitled ${when}` }, []);
  setStatus('New project. Import a beat or tap ● to record.');
}

async function openProject(info) {
  if (opening) return;
  opening = true;
  Engine.unlock();
  libraryMessage(`Opening ${info.name}…`);
  try {
    const content = await Storage.load(info.id);
    if (!content) throw new Error('This project’s audio is missing.');
    const buffers = [];
    for (const data of content.audio) {
      const buffer = await Engine.decode(data.slice(0)); // decoding uses up its copy
      sourceAudio.set(buffer, data);
      buffers.push(buffer);
    }
    const tracks = content.tracks.map((track) => ({
      ...track,
      effects: track.effects || [],
      clips: track.clips.map(({ audio, ...clip }) => ({ ...clip, buffer: buffers[audio] })),
    }));
    showStudio(info, tracks);
    libraryMessage('');
    setStatus(`Opened ${info.name}`);
  } catch (error) {
    console.error(error);
    libraryMessage(`Could not open that project: ${error.message}`, true);
  }
  opening = false;
}

// Resolves true when the project is safely stored
async function saveProject() {
  if (saving || mode !== 'idle' || importing) {
    setStatus('Finish what is in progress, then save.', true);
    return false;
  }
  saving = true;
  showSaveState();
  const savingRevision = revision;
  let ok = false;
  try {
    const audio = [];
    const seen = new Map(); // each piece of audio is stored once
    const indexOf = async (buffer) => {
      if (!seen.has(buffer)) {
        const data = sourceAudio.get(buffer) || await encodeWav(buffer).arrayBuffer();
        seen.set(buffer, audio.push(data) - 1);
      }
      return seen.get(buffer);
    };
    const tracks = [];
    for (const track of Engine.tracks) {
      const clips = [];
      for (const { buffer, ...clip } of track.clips) clips.push({ ...clip, audio: await indexOf(buffer) });
      tracks.push({ ...track, clips });
    }
    await Storage.save(
      { id: project.id, name: project.name, updated: Date.now(), tracks: tracks.length },
      { id: project.id, tracks, audio },
    );
    navigator.storage?.persist?.().catch(() => {}); // ask the phone to keep it
    savedRevision = savingRevision;
    setStatus(`Saved “${project.name}”`);
    ok = true;
  } catch (error) {
    console.error(error);
    setStatus(error?.name === 'QuotaExceededError'
      ? 'Not enough space to save. Delete old projects or free up storage.'
      : `Could not save: ${error?.message || 'unknown error'}`, true);
  }
  saving = false;
  showSaveState();
  return ok;
}

function showLibrary() {
  Engine.stop();
  resetStudio([]); // frees the audio from memory
  project = null;
  revision = savedRevision = 0;
  $('studio').hidden = true;
  $('library').hidden = false;
  if (history.state?.studio) history.back();
  renderLibrary();
}

async function leaveStudio() {
  if (mode === 'arming') cancelArming();
  if (mode === 'recording') await finishTake();
  if (mode !== 'idle' || importing || saving) return setStatus('One moment, still working…');
  if (!unsaved()) return showLibrary();
  Engine.pause();
  updateUI();
  $('leaveError').textContent = '';
  $('leaveDialog').showModal();
}

/* ---------- Wiring ---------- */

$('newBtn').onclick = newProject;
$('libraryBtn').onclick = () => { renderLibrary(); $('projects').scrollTo({ top: 0, behavior: 'smooth' }); };
$('backBtn').onclick = leaveStudio;
$('saveBtn').onclick = saveProject;
$('projectName').onchange = (event) => {
  project.name = event.target.value.trim() || project.name;
  event.target.value = project.name;
  markChanged();
};

$('leaveSave').onclick = async () => {
  if (await saveProject()) {
    $('leaveDialog').close();
    showLibrary();
  } else {
    $('leaveError').textContent = $('status').textContent;
  }
};
$('leaveAnyway').onclick = () => { $('leaveDialog').close(); showLibrary(); };

$('renameProject').onclick = async () => {
  $('projectDialog').close();
  const name = prompt('Project name', menuProject.name)?.trim();
  if (!name) return;
  await Storage.rename({ ...menuProject, name }).catch((e) => libraryMessage(e.message, true));
  renderLibrary();
};
$('deleteProject').onclick = async () => {
  $('projectDialog').close();
  if (!confirm(`Delete “${menuProject.name}”? This cannot be undone.`)) return;
  await Storage.remove(menuProject.id).catch((e) => libraryMessage(e.message, true));
  renderLibrary();
};

// Browser back button or back swipe
window.addEventListener('popstate', () => {
  if (!inStudio()) return;
  history.pushState({ studio: true }, '');
  document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
  leaveStudio();
});
// Closing or reloading (desktop and Android; iPhone Safari shows no warning)
window.addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault(); });

history.replaceState(null, '');
renderLibrary();
