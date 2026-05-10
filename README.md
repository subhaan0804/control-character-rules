# Control Character Rules (Chrome Extension)
Control Character Rules is a Manifest V3 Chrome extension that reveals or replaces hidden characters (including control chars such as `\u0001`) on selected websites using user-defined rules.

## Key features
- Domain/route scoped rule engine.
- Find modes:
  - Plain text
  - Unicode escape / raw character (`\u0001`, `\x01`, pasted chars)
  - Regex (`g`, `i`, `m`, `u` flags only)
- Target selector per rule (`*`, `td`, `p`, etc.).
- Dynamic page support using a single throttled `MutationObserver`.
- Local-only processing, persisted in `chrome.storage.sync`.
- Domain allowlist with permission requests per domain pattern.

## Project structure
- `manifest.json` - extension manifest (MV3)
- `background.js` - keeps content script registration synced with allowlist
- `src/rules.js` - rule normalization/validation/matching/compilation
- `src/storage.js` - sync storage wrappers and schema handling
- `src/content-script.js` - efficient text-node replacement pipeline
- `popup/popup.html` - popup UI
- `popup/popup.css` - popup styles
- `popup/popup.js` - popup behavior (add/list/toggle/delete)

## Load as unpacked extension
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this folder.

## How it works
1. Add a domain to **Domain allowlist**.
2. Create rules for that domain.
3. Edit, toggle, or delete rules in the popup.
4. Rules are applied automatically even on dynamically loaded content.

## Robust Engine
- **Early Injection**: Script starts monitoring mutations immediately on page load.
- **Mutation Buffering**: Ensures no DOM changes are missed while rules are loading from storage.
- **Throttled Processing**: Efficiently handles high-frequency DOM mutations.
- **SPA Support**: Automatically re-applies rules on `pushState` and `popstate` navigations.

## Privacy model
- No backend.
- No remote code.
- No network transmission of page content.
- Settings are stored in `chrome.storage.sync`.

## Publish readiness
See:
- `docs/web-store-publish-checklist.txt`
- `docs/privacy-policy-template.txt`
