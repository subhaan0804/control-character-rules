const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT_DIR, createChromeMock, loadScriptsInContext } = require("./helpers/chrome-mock");

class PopupElement {
  constructor(tagName, doc, attrs = {}) {
    this.tagName = tagName.toUpperCase();
    this._doc = doc;
    this.attributes = { ...attrs };
    this.id = attrs.id || "";
    this.name = attrs.name || "";
    this.type = attrs.type || "";
    this.value = attrs.value !== undefined ? String(attrs.value) : "";
    this.checked = Object.prototype.hasOwnProperty.call(attrs, "checked");
    this.disabled = Object.prototype.hasOwnProperty.call(attrs, "disabled");
    this.open = Object.prototype.hasOwnProperty.call(attrs, "open");
    this.className = attrs.class || "";
    this.title = attrs.title || "";
    this.placeholder = attrs.placeholder || "";
    this._datasetStore = {};
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this._datasetStore[camel] = v;
      }
    }
    this.dataset = new Proxy(this._datasetStore, {
      set: (target, prop, val) => {
        target[prop] = String(val);
        const kebab = "data-" + String(prop).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
        this.attributes[kebab] = String(val);
        return true;
      }
    });
    this.parentNode = null;
    this.childNodes = [];
    this._listeners = new Map();
    this._textContent = "";
    this.focused = false;
  }

  get classList() {
    const self = this;
    const getSet = () => new Set(self.className.split(/\s+/).filter(Boolean));
    return {
      contains: (c) => getSet().has(c),
      add: (...cs) => {
        const set = getSet();
        cs.forEach((c) => set.add(c));
        self.className = Array.from(set).join(" ");
      },
      remove: (...cs) => {
        const set = getSet();
        cs.forEach((c) => set.delete(c));
        self.className = Array.from(set).join(" ");
      },
      toggle: (c, force) => {
        const set = getSet();
        const shouldAdd = force === undefined ? !set.has(c) : Boolean(force);
        if (shouldAdd) set.add(c);
        else set.delete(c);
        self.className = Array.from(set).join(" ");
        return shouldAdd;
      }
    };
  }

  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === "id") this.id = String(v);
    if (k === "class") this.className = String(v);
    if (k === "type") this.type = String(v);
    if (k === "name") this.name = String(v);
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this._datasetStore[camel] = String(v);
    }
  }

  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }

  removeAttribute(k) {
    delete this.attributes[k];
  }

  hasAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k);
  }

  get textContent() {
    if (!this.childNodes.length) return this._textContent;
    return this.childNodes.map((c) => c.textContent).join("");
  }

  set textContent(val) {
    this.childNodes = [];
    this._textContent = String(val ?? "");
  }

  get innerHTML() {
    return this.textContent;
  }

  set innerHTML(val) {
    this.childNodes = [];
    this._textContent = String(val ?? "");
  }

  appendChild(child) {
    if (typeof child === "string") {
      child = this._doc.createTextNode(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  append(...items) {
    for (const item of items) {
      this.appendChild(item);
    }
  }

  remove() {
    if (this.parentNode) {
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx !== -1) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
  }

  reset() {
    const all = this.querySelectorAll("input, select, textarea");
    for (const el of all) {
      if (el.type === "checkbox" || el.type === "radio") {
        el.checked = Object.prototype.hasOwnProperty.call(el.attributes, "checked");
      } else {
        el.value = el.attributes.value || "";
      }
    }
  }

  focus() {
    this._doc.activeElement = this;
    this.focused = true;
  }

  click() {
    if (this.type === "checkbox") {
      this.checked = !this.checked;
      this.dispatchEvent({ type: "click" });
      this.dispatchEvent({ type: "change" });
      return;
    }
    this.dispatchEvent({ type: "click" });
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  dispatchEvent(evt) {
    const event = {
      ...evt,
      target: evt.target || this,
      currentTarget: this,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this._stopped = true;
      }
    };
    const set = this._listeners.get(event.type);
    if (set) {
      for (const fn of Array.from(set)) {
        fn(event);
      }
    }
    if (!event._stopped && this.parentNode && this.parentNode.dispatchEvent) {
      this.parentNode.dispatchEvent(event);
    }
  }

  _matchesSimple(sel) {
    if (sel === "*") return true;
    if (sel.startsWith("#")) return this.id === sel.slice(1);
    if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
    const attrMatch = sel.match(/^([a-z0-9*]*)\[([^=\]]+)(?:="([^"]*)")?\]$/i);
    if (attrMatch) {
      const [, tag, attrName, attrVal] = attrMatch;
      if (tag && tag !== "*" && this.tagName !== tag.toUpperCase()) return false;
      const actual = this.getAttribute(attrName);
      if (actual === null) return false;
      return attrVal === undefined ? true : actual === attrVal;
    }
    return this.tagName === sel.toUpperCase();
  }

  matches(selector) {
    return selector.split(",").some((part) => this._matchesSimple(part.trim()));
  }

  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType !== 9) {
      if (cur.matches && cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes || []) {
        if (child.tagName && child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

class PopupDocument extends PopupElement {
  constructor(html) {
    super("DOCUMENT", null);
    this._doc = this;
    this.nodeType = 9;
    this.activeElement = null;
    this._byId = new Map();
    this._parseHtml(html);
  }

  _parseHtml(html) {
    const stack = [this];
    const tagRegex = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z0-9-]+)([^>]*)>/g;
    let match;
    while ((match = tagRegex.exec(html)) !== null) {
      if (match[0].startsWith("<!--")) continue;
      const isClose = match[1] === "/";
      const tagName = match[2].toLowerCase();
      const rawAttrs = match[3] || "";
      const selfClosing = rawAttrs.trim().endsWith("/") || ["meta", "link", "input", "path", "circle"].includes(tagName);

      if (isClose) {
        for (let i = stack.length - 1; i > 0; i -= 1) {
          if (stack[i].tagName === tagName.toUpperCase()) {
            stack.length = i;
            break;
          }
        }
        continue;
      }

      const attrs = {};
      const attrRegex = /([a-zA-Z0-9:-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRegex.exec(rawAttrs)) !== null) {
        if (am[1] === "/") continue;
        attrs[am[1]] = am[2] !== undefined ? am[2] : "";
      }

      const el = new PopupElement(tagName, this, attrs);
      if (el.id) this._byId.set(el.id, el);
      stack[stack.length - 1].appendChild(el);
      if (!selfClosing) {
        stack.push(el);
      }
    }
  }

  getElementById(id) {
    return this._byId.get(id) || this.querySelector(`#${id}`);
  }

  createElement(tag) {
    return new PopupElement(tag, this);
  }

  createElementNS(_ns, tag) {
    return new PopupElement(tag, this);
  }

  createTextNode(text) {
    return {
      nodeType: 3,
      textContent: String(text),
      parentNode: null
    };
  }

  createDocumentFragment() {
    return {
      querySelector() {
        return null;
      }
    };
  }
}

function setupPopup(options = {}) {
  const html = fs.readFileSync(path.join(ROOT_DIR, "popup/popup.html"), "utf8");
  const doc = new PopupDocument(html);
  const chrome = createChromeMock(options);
  const ctx = loadScriptsInContext(["src/rules.js", "src/storage.js", "popup/popup.js"], {
    chrome,
    document: doc,
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    }
  });
  return { doc, chrome, ctx };
}

test("popup HTML, CSS, and manifest contain zero external CDN dependencies and meet accessibility baseline", () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "popup/popup.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT_DIR, "popup/popup.css"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "manifest.json"), "utf8"));

  assert.ok(!html.includes("cdnjs.cloudflare.com"), "Must not depend on external Font Awesome CDN");
  assert.ok(!html.includes("fonts.googleapis.com"), "Must not depend on external Google Fonts CDN");
  assert.equal(manifest.content_security_policy.extension_pages, "script-src 'self'; object-src 'self'");
  assert.ok(html.includes('<html lang="en">'));
  assert.ok(html.includes("<main"));
  assert.ok(!css.includes("#a3a3a3"));

  const doc = new PopupDocument(html);
  const inputs = doc.querySelectorAll("input, select, textarea");
  for (const input of inputs) {
    if (input.type === "radio" || input.type === "checkbox") continue;
    assert.ok(input.id, "Text inputs must have id");
    const label = doc.querySelector(`label[for="${input.id}"]`);
    assert.ok(label, `Input #${input.id} must have an associated <label for="${input.id}">`);
  }
});

test("popup handles chrome://extensions cleanly and shows existing rules", async () => {
  const { doc } = setupPopup({
    tabs: [{ id: 1, url: "chrome://extensions", active: true }],
    syncData: {
      schemaVersion: 2,
      rules: [
        {
          id: "r1",
          enabled: true,
          scope: { domainPattern: "github.com", routePattern: "" },
          find: { mode: "unicode", value: "\\x01" },
          replace: { value: "" }
        }
      ]
    }
  });

  await new Promise((r) => setTimeout(r, 30));

  assert.equal(doc.getElementById("siteCard").classList.contains("hidden"), true);
  assert.equal(doc.getElementById("unsupportedNotice").classList.contains("hidden"), false);
  assert.equal(doc.getElementById("rulesContainer").querySelectorAll(".rule-item").length, 1);
});

test("popup smart scan chips pre-fill form and validation preserves input on error", async () => {
  const { doc } = setupPopup({
    tabs: [{ id: 1, url: "https://github.com/org/repo", active: true }],
    grantedOrigins: ["https://github.com/*"],
    onTabSendMessage: async () => ({
      ok: true,
      found: ["\x01"],
      counts: { "\x01": 4 },
      totalCount: 4
    })
  });

  await new Promise((r) => setTimeout(r, 40));

  const scanButtons = doc.getElementById("foundCharsList").querySelectorAll("button");
  assert.equal(scanButtons.length, 1);
  assert.ok(scanButtons[0].textContent.includes("SOH"));
  assert.ok(scanButtons[0].textContent.includes("×4"));

  scanButtons[0].click();
  assert.equal(doc.getElementById("formView").classList.contains("hidden"), false);
  assert.equal(doc.getElementById("ruleDomain").value, "github.com");
  assert.equal(doc.getElementById("ruleFindValue").value, "\\x01");
  assert.ok(doc.getElementById("findPreview").textContent.includes("Start of Heading"));

  // Trigger validation error -> preserves Find value!
  doc.getElementById("ruleDomain").value = "";
  doc.getElementById("ruleForm").dispatchEvent({ type: "submit" });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(doc.getElementById("ruleFindValue").value, "\\x01");
  assert.equal(doc.getElementById("ruleDomain").getAttribute("aria-invalid"), "true");
  assert.equal(doc.getElementById("domainError").classList.contains("hidden"), false);
});

test("popup toggling a single rule updates state once, pause site is non-destructive, and edit preserves advanced fields", async () => {
  let setCount = 0;
  const { doc, chrome } = setupPopup({
    tabs: [{ id: 1, url: "https://github.com/org/repo/issues/1", active: true }],
    grantedOrigins: ["https://github.com/*"],
    syncData: {
      schemaVersion: 2,
      rules: [
        {
          id: "r1",
          enabled: true,
          scope: { domainPattern: "github.com", routePattern: "/org/*/issues/*" },
          targetSelector: "pre, code",
          find: { mode: "unicode", value: "\\x01" },
          replace: { value: "|" }
        }
      ]
    }
  });

  const origSet = chrome.storage.sync.set.bind(chrome.storage.sync);
  chrome.storage.sync.set = async (items) => {
    setCount += 1;
    return origSet(items);
  };

  await new Promise((r) => setTimeout(r, 40));

  const toggle = doc.getElementById("rulesContainer").querySelector('input[data-action="toggle-rule"]');
  assert.ok(toggle);
  setCount = 0;
  toggle.click();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(setCount, 1, "Rule toggle must write once");
  assert.equal(chrome._state.syncStore.rules[0].enabled, false);
  assert.ok(doc.getElementById("siteStatus").textContent.includes("Paused"));

  doc.getElementById("toggleSiteBtn").click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(chrome._state.syncStore.rules.length, 1);
  assert.equal(chrome._state.syncStore.rules[0].enabled, true);

  const editBtn = doc.getElementById("rulesContainer").querySelector('button[data-action="edit-rule"]');
  editBtn.click();
  assert.equal(doc.getElementById("ruleRoutePattern").value, "/org/*/issues/*");
  assert.equal(doc.getElementById("ruleTargetSelector").value, "pre, code");

  doc.getElementById("ruleReplaceValue").value = " ";
  doc.getElementById("ruleForm").dispatchEvent({ type: "submit" });
  await new Promise((r) => setTimeout(r, 40));

  const updated = chrome._state.syncStore.rules[0];
  assert.equal(updated.scope.routePattern, "/org/*/issues/*");
  assert.equal(updated.targetSelector, "pre, code");
  assert.equal(updated.replace.value, " ");
});

test("popup persists pendingRuleSubmission before permission prompt, quick-cleans in 1 click, and deletes safely without XSS", async () => {
  let pendingDuringPrompt = null;
  const { doc, chrome } = setupPopup({
    tabs: [{ id: 1, url: "https://example.com", active: true }],
    async onPermissionRequest() {
      pendingDuringPrompt = structuredClone(chrome._state.localStore.pendingRuleSubmission);
      return true;
    }
  });

  await new Promise((r) => setTimeout(r, 30));

  doc.getElementById("headerNewRuleBtn").click();
  doc.getElementById("ruleDomain").value = "example.com";
  doc.getElementById("ruleFindValue").value = "<img src=x onerror=alert(1)>";
  for (const r of doc.querySelectorAll('input[name="ruleMode"]')) {
    r.checked = r.value === "plain";
  }

  doc.getElementById("ruleForm").dispatchEvent({ type: "submit" });
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(pendingDuringPrompt);
  assert.equal(pendingDuringPrompt.rule.scope.domainPattern, "example.com");
  assert.equal(chrome._state.localStore.pendingRuleSubmission, undefined);
  assert.equal(chrome._state.syncStore.rules.length, 1);

  const deleteBtn = doc.getElementById("rulesContainer").querySelector('button[data-action="delete-rule"]');
  deleteBtn.click();
  const confirmBar = doc.getElementById("rulesContainer").querySelector(".confirm-bar");
  assert.ok(confirmBar);
  assert.equal(confirmBar.querySelectorAll("img").length, 0);

  confirmBar.querySelector(".btn-danger").click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(chrome._state.syncStore.rules.length, 0);

  // 1-click Strip controls button
  doc.getElementById("quickCleanBtn").click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(chrome._state.syncStore.rules.length, 1);
  assert.equal(chrome._state.syncStore.rules[0].find.mode, "regex");
});
