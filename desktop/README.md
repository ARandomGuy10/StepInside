# Step Inside for Mac

The viewer as a Mac app, with Claude inside.

- **The same viewer as the website.** The app builds the repository's own code with Vite and shows
  `studio.html` in its window, served from inside the app (`app://stepinside/`), so nothing listens on
  the network. It opens straight on the home you had open last (Design D the first time); File › All
  Homes lists the others.
- **Your homes are files on your Mac.** Keep saves the home to `~/Documents/Step Inside/Homes/<home>.json`.
  Pictures (Z, or the camera button), tour videos, the PDF and layout files go straight into
  `Pictures`, `Videos`, `Drawings` and `Layouts` next to it, with no save dialog. Settings (units, saved
  views, notes, prices, your own pieces) are in `~/Library/Application Support/Step Inside/settings.json`.
- **Ask Claude (⌘K).** Type what should change: "make the master bedroom calmer", "add a reading chair
  by the window", "move the gym wall out 2 ft". Claude changes the home on screen through the same edits
  the panel uses, so Undo takes a change back and Keep or Discard works as for your own changes.
- **Claude sees what you see.** Attach, drop or paste a photo of a room, a sofa or a tile you like, or take
  one: an iPhone near the Mac shows up as a camera (Continuity Camera). Claude can also look at the view on
  screen, so "what isn't working in this room?" gets a designer's answer, and "this wall" means the wall
  under the pointer.
- **Design options side by side.** "Give me three ideas for the lounge": Claude makes each one, and they sit
  side by side at the top of the view as pictures from the same spot. Click one to put it on the home; Undo
  or Original goes back; Pictures from here retakes them all from wherever you move the view.
- **Talk while you walk.** Hold Space (or the mic button), say what should change, let go. The Mac turns it
  into words with its own speech recognition, on the Mac where it can.
- **A home from a floor plan.** Attach a picture of a plan and ask Claude to build it: it reads the rooms,
  sizes, doors and windows, and the new home opens, listed with the others.
- **Your own furniture.** Furnish › Your own piece, from photos: photograph a real piece all round, and
  Apple's Object Capture makes a 3D model of it that joins My pieces. Needs Apple silicon.
- **Sharper Realistic light.** In the app the path tracer works at full Retina resolution and keeps
  refining for 1,000 passes instead of 400, for stills worth saving. The app also asks for the faster
  graphics chip on Macs that have two.

## Claude

The app uses the Claude Code installed on your Mac, signed in with your own Claude plan. It never
bundles Claude Code, never sees your password and needs no API key. To set it up once:

```bash
curl -fsSL https://claude.ai/install.sh | bash
claude auth login
```

Claude gets no shell, no files and none of your own Claude Code settings: only the home tools in
`src/assistant/specs.ts`, carried out on the page by `src/assistant/tools.ts`. It runs through
Anthropic's Agent SDK (`desktop/src/assistant.ts`); a conversation continues until you press New
conversation.

## Build it

On a Mac with Node 22 or newer, from the repository:

```bash
./scripts/mac-app.sh          # pull, install, build the .dmg and open it: drag Step Inside to Applications
./scripts/mac-app.sh --run    # or open the app straight from the code (quicker while trying changes)
```

The Swift helpers are built with the Mac's own compiler, from the Xcode command line tools
(`xcode-select --install`). Without them the app still builds; Talk and Your own piece then say how to get
them. Talk works in the installed app, not with `--run`: macOS asks the app itself for the microphone and
speech recognition, and the plain Electron that `--run` opens doesn't say what it needs them for.

The app is ad-hoc signed, not with an Apple Developer ID. A copy you build yourself opens normally; a copy
someone downloads is stopped the first time (System Settings › Privacy & Security › Open Anyway). Selling
it would need Apple's developer membership for signing and notarising.

By hand, in `desktop/`:

```bash
npm install
npm start              # build and open the app
npm run dev            # open it again without rebuilding the viewer
npm test               # the app's own tests (the viewer's are in the repository's npm test)
npm run package:mac    # the .dmg, in release/
```

## How it fits together

| File | What it does |
| --- | --- |
| `src/main.ts` | The window, the `app://` address, downloads into Documents, the menu |
| `src/preload.ts` | `window.stepInside` for the page (typed as `MacBridge` in `../src/mac.ts`) |
| `src/store.ts` | What the page keeps between visits, as files |
| `src/claude.ts` | Finds Claude Code (through the login shell's PATH) and whether it is signed in |
| `src/assistant.ts` | Runs Claude with the home tools; a tool call goes to the window and comes back with what happened |
| `src/native.ts` | Runs the Swift helpers: hold-to-talk and Object Capture |
| `native/listen.swift` | Hold-to-talk: the Mac's speech recognition, as JSON lines |
| `native/capture.swift` | Object Capture: a folder of photos into a `.usdz` model |
| `../src/assistant/` | The tools (`specs.ts`, `tools.ts`), the Ask Claude card (`panel.ts`), pictures and the camera (`pictures.ts`), design options (`options.ts`), talking (`voice.ts`) |
