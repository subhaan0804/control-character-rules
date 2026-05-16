# Control Character Rules (CharRules)

A professional Chrome extension for developers, DevOps engineers, and data professionals to instantly reveal, replace, or strip invisible control characters from websites with precision.

---

## 🚀 Core Features

### 🛠️ Precision Rule Engine
- **Domain-Scoped Rules**: Create independent configurations for specific websites (e.g., GitHub, SAP, Slack).
- **Multiple Match Modes**:
  - **Plain Text**: Match literal characters.
  - **Unicode Escape**: Target specific sequences like `\u0001` or `\x01`.
  - **Regex (Regular Expressions)**: Build powerful patterns for complex character stripping.
- **Selector Targeting**: Apply rules globally (`*`) or target specific CSS selectors (e.g., `code`, `pre`, `textarea`).

### ⚡ Technical Performance
- **Zero-Latency Injection**: Rules are injected early to catch characters before the page finishes rendering.
- **Mutation Detection**: Throttled `MutationObserver` ensures dynamically loaded content (AJAX, SPA navigations) is always processed without impacting performance.
- **SPA Ready**: Automatically re-applies rules on `pushState`, `replaceState`, and `popstate` events.
- **Chrome Sync**: Your rules and allowlist persist across all your Chrome browsers.

### 🔒 Privacy & Security
- **Local Execution**: All processing happens entirely within your browser. No data ever leaves your device.
- **No Analytics/Tracking**: We don't track your browsing or your rules.
- **Manifest V3**: Built on the latest, most secure extension architecture.

---

## 🔮 Future Roadmap (Upcoming Updates)

The following features are currently in development or planned:

- **Preset Rule Templates**: Ready-to-use configurations for GitHub, Slack, SAP, Oracle, AWS, and more.
- **Smart Auto-Detection**: Automatically scan pages for hidden characters and suggest relevant rules.
- **Visual Highlighting**: Toggle a "ghost mode" to see exactly where invisible characters are hiding before you replace them.
- **Import/Export**: Easily back up or share your rule sets as JSON files.
- **Context Menu Integration**: Create rules instantly by right-clicking on selected text.
- **Rule Cloning**: Duplicate existing rules to quickly adapt them for different domains.
- **Community Marketplace**: Discover and share rule templates with other professionals.
- **Keyboard Shortcuts**: Quickly toggle rules or open the dashboard with hotkeys.

---

## 🛠️ Installation & Setup

1. **Download**: Clone or download this repository.
2. **Load Extension**:
   - Go to `chrome://extensions` in your browser.
   - Enable **Developer mode** (top-right).
   - Click **Load unpacked** and select the project folder.
3. **Add a Domain**:
   - Open the extension popup.
   - Enter a domain (e.g., `github.com`) in the **Allowlist**.
   - Grant the necessary host permissions.
4. **Create a Rule**:
   - Select your domain from the dropdown.
   - Define what to find and what to replace it with.
   - Hit **Save Rule** and watch the magic happen.

---

## 📂 Project Architecture

```text
├── popup/           # Extension UI (Dashboard)
├── src/
│   ├── rules.js     # Rule compilation & matching logic
│   ├── storage.js   # Chrome Sync wrappers
│   └── content-script.js # DOM manipulation & MutationObserver
├── docs/            # Research & Market Analysis
└── manifest.json    # Extension configuration
```

---

## 📄 License

This project is open-source. See the repository for license details.

