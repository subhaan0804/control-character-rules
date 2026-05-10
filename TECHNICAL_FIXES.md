# Technical Fixes & Architecture Improvements

This document outlines the major technical challenges encountered during the development of the Control Character Rules extension and the robust solutions implemented to resolve them.

---

## 1. Initial Load Consistency (The "Reload" Issue)

### **Problem**
Rules would occasionally fail to apply on the very first visit to a page, requiring a manual reload to activate.
- **Root Cause**: A race condition during initialization. The content script fetched rules from `chrome.storage.sync` asynchronously. During this fetch window, the browser was already parsing the DOM and firing mutations. Because the rules weren't "ready," these early mutations were discarded.

### **Solution: Mutation Buffering**
- **Immediate Observation**: The `MutationObserver` now starts immediately at `document_start`, even before the rules are loaded.
- **The Buffer**: All mutations detected during the "Readying" phase are stored in a `mutationBuffer`.
- **Draining**: Once rules are compiled, the script performs a "draining" pass where it processes every mutation in the buffer before switching to live monitoring.
- **Failsafe Scan**: A 500ms delayed scan was added to catch content rendered by late-booting frameworks (like Alpine.js or React) that might overwrite initial replacements.

---

## 2. Background Script Concurrency (Duplicate ID Error)

### **Problem**
The browser console reported: `Error: Duplicate script ID 'ccr-content-script'`.
- **Root Cause**: When a user quickly added a domain and then a rule, `syncContentScriptRegistration` was called multiple times in parallel. Since `unregisterContentScripts` is asynchronous, the second call would attempt to register the same ID before the first call had finished unregistering it.

### **Solution: Concurrency Locking**
- **Atomic Sync**: Implemented an `isSyncing` flag and a `pendingSync` queue in `background.js`.
- **Sequential Execution**: If a registration sync is requested while one is already in progress, it is queued and executed immediately after the current one completes, ensuring Chrome never sees overlapping registration attempts for the same ID.

---

## 3. Dynamic Input & Textarea Support

### **Problem**
Control characters inside `<input>` or `<textarea>` elements (especially those used for data display or marked as `readonly`) were not being replaced.
- **Root Cause**: These tags were historically excluded to prevent cursor-jumping issues during user typing. Furthermore, their content resides in the `.value` property rather than child text nodes.

### **Solution: Attribute & Value Tracking**
- **Exclusion Removal**: `INPUT` and `TEXTAREA` were removed from the global exclusion list.
- **Specialized Handling**: Added `applyRulesToElementValue` which targets the `.value` property specifically.
- **Attribute Monitoring**: Updated the `MutationObserver` configuration:
  ```javascript
  observer.observe(target, {
    attributes: true,
    attributeFilter: ["value"], // Only watch for value changes
    subtree: true,
    childList: true,
    characterData: true
  });
  ```
- **Focus Safety**: Added logic to skip processing if an element is currently being typed in (unless it is `readonly`), protecting the user's cursor position and undo history.

---

## 4. SPA & Navigation Robustness

### **Problem**
On Single Page Applications (SPAs), navigating between sub-pages didn't always trigger a rule re-scan.
- **Solution**: Enhanced the URL change detection by patching `history.pushState` and `history.replaceState` and listening to `popstate`. 
- **Concurrency Fix**: Refactored `refreshCompiledRules` to handle overlapping calls. If a URL change is detected while rules are still refreshing from a previous change, the script now intelligently queues a subsequent refresh to ensure the final state matches the final URL.

---

## 5. Diagnostic Logging System

### **Implementation**
To help with future troubleshooting, a prefixed logging system was added:
- `[CCR] Rules refreshed`: Confirms rules are loaded and lists them by selector and mode.
- `[CCR] Applying replacement`: Logs whenever a change is actually made to the DOM, including the tag name and length change.
- `[CCR] Selector MISMATCH`: A debug-level log that triggers if a rule *finds* its target text but is blocked because the CSS selector doesn't match the parent element.

---

## Summary of Current State
The extension now operates with a "Gapless" architecture:
1. **Listen Early** (`document_start`)
2. **Buffer Everything** (Initialization phase)
3. **Scan Everywhere** (Text nodes + Input values)
4. **React Fast** (Throttled mutations + SPA hooks)
