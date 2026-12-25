# Jugg Masters

A mobile multitrack recorder. Plain HTML, CSS and JavaScript; works on GitHub Pages.

## Update your repository

Upload all files from this folder to the top level of your repository (Add file → Upload files),
replacing the old ones, and commit. Wait a few minutes, then reload. Export old work first.

## Use it

- The app opens on your **library**. Tap **+** to start a new project.
- In the studio, **Save** stores the project on this phone. The back arrow returns to the library.
- Projects live only in this browser. Clearing website data deletes them, and iPhone Safari may
  also clear them if you don't visit for a while. Export songs you care about.

- The **note +** button (bottom right of the timeline) adds an instrumental track (MP3, WAV, M4A).
- **+** adds a vocal or instrumental track.
- Tap a track's name or icon to select it, then tap the red button to record. Tap it again to finish.
- The **Mix** button on a track has volume, mute, solo, rename, nudge, import, clear and delete.
- Drag the timeline sideways to move through the song. Zoom and mic delay are under the gear.
- Undo and redo cover takes, imports, edits, and adding or deleting tracks.


## Files

index.html (layout), style.css (theme), app.js (screen), engine.js (tracks and mixing),
recorder.js (mic),
storage.js (saved projects), library.js (start screen), effects.js (add effects here), wav.js (export).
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
