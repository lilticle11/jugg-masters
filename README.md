# Jugg Masters

A mobile multitrack recorder. Plain HTML, CSS and JavaScript; works on GitHub Pages.

## Update your repository

Upload all files from this folder to the top level of your repository (Add file → Upload files),
replacing the old ones, and commit. Wait a few minutes, then reload. Export old work first.

## Use it

- **Import Beat** adds an instrumental track (MP3, WAV, M4A).
- **+ Add Track** adds a vocal or instrumental track.
- **Select to record** chooses the track, then tap ●. Tap ● again (or Stop / Pause) to finish.
- Recording over existing audio replaces only the overlapping part. **••• → Undo last take** reverts it.
- **•••** also has nudge, import, clear and delete. Tap a name to rename. Tap a waveform to seek.

Projects are not saved. Export before closing or reloading.

## Files

index.html (layout), style.css (theme), app.js (screen), engine.js (tracks and mixing),
recorder.js (mic), effects.js (add effects here), wav.js (export).
When you change a script, raise the `?v=` number in index.html so phones load the new copy.

## iPhone checklist

1. Import an MP3, WAV and M4A from Files, including one from iCloud Drive.
2. Allow the mic; also try denying it and check the message.
3. With wired headphones, clap along to a beat. Play back and adjust Mic delay fix.
4. Record on two tracks and play everything together.
5. Try with the silent switch on, and with Bluetooth headphones.
6. Lock the phone mid-recording and take a call; check the app recovers.
7. Export, then save to Files and play the WAV.
8. Try a full-length song with 6+ tracks.
