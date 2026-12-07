# Control Character Rules (CharRules)

A Chrome extension (Manifest V3) for finding, replacing, or stripping invisible control characters on selected websites using domain-scoped rules.

## Features

- **Domain & Wildcard Scoping:** Match exact hosts (`github.com`) or subdomains (`*.example.com`), with optional URL path wildcards (`/issues/*`) and CSS selector filters (`pre, code`).
- **Three Match Modes:**
  - **Escape:** Decode escape sequences such as `\x01`, `\u200B`, `\u{1F600}`, `\0`, `\n`, `\r`, and `\t`.
  - **Exact:** Match literal text strings.
  - **Regex:** Match JavaScript regular expressions with configurable `g`, `i`, `m`, and `u` flags.
- **Page Scanner:** Scan the active tab for hidden control and zero-width characters (excluding standard HTML formatting whitespace) and pre-fill a rule with one click.
- **Dynamic DOM & SPA Support:** Runs at `document_start` with a `MutationObserver` covering text nodes, `<input>`/`<textarea>` values, iframes, open Shadow DOM, and SPA route transitions.
- **Local & Synced:** All processing happens locally in the browser. Rules sync across Chrome profiles via `chrome.storage.sync`, and host permissions are requested per domain only when needed.

## Installation

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the repository root folder.

## Usage

1. Navigate to any `http://` or `https://` page and open the **CharRules** popup.
2. Use **Strip controls** for a quick rule that removes non-printable C0 control characters (preserving tabs and newlines), or click **+ Add rule** to configure a custom pattern.
3. Grant the site permission prompt when requested so the content script can run on that domain.
4. Use **Scan** to detect hidden characters on the current page, or pause/resume rules per site or globally at any time.

## Testing

Requires Node.js (tested on Node 26 using the built-in `node:test` runner):

```sh
node --test tests/*.test.js
```

## Project Structure

```text
├── manifest.json         # Manifest V3 configuration and CSP
├── background.js         # Content script registration, SPA navigation, permission handoff
├── src/
│   ├── rules.js          # Domain/route matching, escape decoding, rule compilation
│   ├── storage.js        # Serialized chrome.storage.sync and pending submission helpers
│   └── content-script.js # DOM observer, Shadow DOM traversal, page scanner
├── popup/
│   ├── popup.html        # Extension popup markup
│   ├── popup.css         # Popup styles
│   └── popup.js          # Popup state and interactions
└── tests/                # Unit and integration tests (rules, storage, background, DOM, UI)
```

## License

This project is open-source. See the repository for license details.
