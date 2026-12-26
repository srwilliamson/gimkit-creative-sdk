# Gimkit Creative SDK — Build from a script

A browser extension with one job: in the Gimkit Creative **editor** it adds a button beside
Gimkit's own **+** button (top right, same look, a `>_` instead of the plus). The button opens
a panel where you paste a `.gkc` script — or a JSON map — and build the map from it.

## Load it

1. Chrome → `chrome://extensions` → turn on **Developer mode**.
2. **Load unpacked** → pick this folder.
3. Open one of your maps in the Creative editor. The `>_` button is next to the **+**.

After the files here change, press ↻ on the extension's card and reload the editor tab.

## Use it

1. Click `>_`, paste a script into the box (or click **Example**).
2. **Check** says what the script would do and lists mistakes with their line.
3. **Build** (or Ctrl+Enter) checks, builds, and saves the map. The log shows each step.

- Building the same script again changes nothing: what is already there is kept.
- A game must not be running; the status line says when one is.
- The button is only there on a map you can edit. It goes away while Gimkit's own Add panel is
  open, as the **+** does, and comes back with it.
- What you type in the box stays in the box: the editor's hotkeys do not see it.
- The box is remembered across reloads.

The language: `docs/LANGUAGE.md` in the SDK. Every device and option: `docs/DEVICES.md`.

## Where it comes from

`gkc-builder.js` is the [gimkit-creative-sdk](https://github.com/srwilliamson/gimkit-creative-sdk)
built as one script. To make this folder again after the SDK changed, in the SDK's folder:

    node scripts/build-extension.mjs --unpacked <this folder>
