# Jugg Masters

A small browser DAW. No installs, no build step.

## Run it (computer)

1. Unzip and open a terminal in the `jugg-masters` folder.
2. Run `python3 -m http.server 8000` (on Windows: `py -m http.server 8000`).
3. Open http://localhost:8000 in Chrome, Edge, Firefox or Safari and allow the microphone.

Double-clicking `index.html` may work, but browsers handle the mic more reliably on localhost.
To use it on a phone, upload the folder to an https host such as GitHub Pages or Netlify.

## Use it

1. **Import beat**
2. Put on headphones (otherwise the mic records the beat too)
3. **Record**, then **End take**
4. Drag clips to line them up, set volumes, mute (M) or solo (S)
5. **Export WAV**

Shortcuts: Space = play/pause, R = record.

If vocals sound late, raise **Mic delay fix**; if early, lower it. It applies to new takes.

## Files

| File | What it does |
|---|---|
| index.html | Page layout |
| style.css | Look and theme (colors at the top) |
| app.js | Buttons and timeline |
| engine.js | Tracks, playback, mixdown |
| recorder.js | Microphone |
| effects.js | Where new effects and presets go |
| wav.js | WAV export |

## Current limits

- Projects are not saved; export before closing the page.
- No clip trimming, undo or effects yet.
- Auto-Tune will need an AudioWorklet (pitch detection and shifting), which requires
  localhost or https. It is a bigger step than reverb or EQ.
