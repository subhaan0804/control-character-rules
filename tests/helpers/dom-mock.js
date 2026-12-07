class MockNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
    this.isConnected = true;
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  appendChild(child) {
    if (child.parentNode) {
      const idx = child.parentNode.childNodes.indexOf(child);
      if (idx !== -1) child.parentNode.childNodes.splice(idx, 1);
    }
    child.parentNode = this;
    child.isConnected = this.isConnected;
    this.childNodes.push(child);
    if (this._ownerDoc) {
      child._setOwnerDoc?.(this._ownerDoc);
      this._ownerDoc._notifyMutations([{ type: "childList", target: this, addedNodes: [child] }]);
    }
    return child;
  }
  _setOwnerDoc(doc) {
    this._ownerDoc = doc;
    this.isConnected = doc ? true : false;
    for (const c of this.childNodes) {
      c._setOwnerDoc?.(doc);
    }
    if (this.shadowRoot) {
      this.shadowRoot._setOwnerDoc(doc);
    }
  }
}

class MockTextNode extends MockNode {
  constructor(value = "") {
    super(3);
    this._nodeValue = String(value);
  }
  get nodeValue() {
    return this._nodeValue;
  }
  set nodeValue(val) {
    this._nodeValue = String(val);
    if (this._ownerDoc) {
      this._ownerDoc._notifyMutations([{ type: "characterData", target: this }]);
    }
  }
}

class MockElement extends MockNode {
  constructor(tagName, attrs = {}) {
    super(1);
    this.tagName = tagName.toUpperCase();
    this.attributes = { ...attrs };
    this.value = attrs.value || "";
    this.readOnly = Boolean(attrs.readOnly);
    this.type = attrs.type || "";
    this.isContentEditable = Boolean(attrs.isContentEditable);
    this.className = attrs.class || "";
    this.id = attrs.id || "";
    this.shadowRoot = null;
    this._listeners = new Map();
  }
  get classList() {
    const self = this;
    return {
      contains: (c) => self.className.split(/\s+/).filter(Boolean).includes(c),
      add: (...cs) => {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cs.forEach((c) => set.add(c));
        self.className = Array.from(set).join(" ");
      },
      remove: (...cs) => {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cs.forEach((c) => set.delete(c));
        self.className = Array.from(set).join(" ");
      }
    };
  }
  matchesSelector(selector) {
    const parts = selector.split(",").map((s) => s.trim()).filter(Boolean);
    return parts.some((sel) => {
      if (sel === "*") return true;
      if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
      if (sel.startsWith("#")) return this.id === sel.slice(1);
      if (sel.startsWith("[contenteditable")) {
        const ce = this.attributes.contenteditable;
        if (sel.includes("=''")) return ce === "";
        if (sel.includes("='true'")) return ce === "true";
        if (sel.includes("='plaintext-only'")) return ce === "plaintext-only";
        return ce !== undefined;
      }
      return this.tagName.toLowerCase() === sel.toLowerCase();
    });
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matchesSelector(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  attachShadow() {
    this.shadowRoot = new MockShadowRoot(this);
    if (this._ownerDoc) this.shadowRoot._setOwnerDoc(this._ownerDoc);
    return this.shadowRoot;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  dispatchEvent(evt) {
    const set = this._listeners.get(evt.type);
    if (set) {
      for (const fn of set) fn(evt);
    }
  }
}

class MockShadowRoot extends MockNode {
  constructor(host) {
    super(11); // DOCUMENT_FRAGMENT_NODE
    this.host = host;
  }
}

class MockDocument extends MockNode {
  constructor() {
    super(9);
    this._ownerDoc = this;
    this.readyState = "complete";
    this.activeElement = null;
    this._observers = new Set();
    this._listeners = new Map();
    this.documentElement = new MockElement("html");
    this.documentElement._setOwnerDoc(this);
    this.body = new MockElement("body");
    this.documentElement.appendChild(this.body);
  }
  createTextNode(val) {
    return new MockTextNode(val);
  }
  createElement(tag, attrs = {}) {
    return new MockElement(tag, attrs);
  }
  createDocumentFragment() {
    return {
      querySelector() {
        return null;
      }
    };
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  dispatchEvent(evt) {
    const set = this._listeners.get(evt.type);
    if (set) {
      for (const fn of Array.from(set)) fn(evt);
    }
  }
  _notifyMutations(mutations) {
    for (const obs of this._observers) {
      obs._receive(mutations);
    }
  }
  createTreeWalker(root, whatToShow, filter) {
    const nodes = [];
    const visit = (node) => {
      for (const child of node.childNodes || []) {
        const isText = child.nodeType === 3;
        const isElem = child.nodeType === 1;
        const showMatch =
          ((whatToShow & 4) && isText) ||
          ((whatToShow & 1) && isElem);

        let decision = 1; // FILTER_ACCEPT
        if (showMatch && filter?.acceptNode) {
          decision = filter.acceptNode(child);
        } else if (!showMatch) {
          decision = 3; // FILTER_SKIP
        }

        if (decision === 1) {
          nodes.push(child);
        }
        if (decision !== 2) { // not FILTER_REJECT
          visit(child);
        }
      }
    };
    visit(root);
    let idx = -1;
    return {
      nextNode() {
        idx += 1;
        return idx < nodes.length ? nodes[idx] : null;
      }
    };
  }
}

function createMutationObserverClass(doc) {
  return class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._targets = [];
      this._pending = [];
      this._scheduled = false;
    }
    observe(target) {
      this._targets.push(target);
      doc._observers.add(this);
    }
    disconnect() {
      this._targets = [];
      doc._observers.delete(this);
    }
    _receive(mutations) {
      if (!this._targets.length) return;
      this._pending.push(...mutations);
      if (!this._scheduled) {
        this._scheduled = true;
        queueMicrotask(() => {
          this._scheduled = false;
          const batch = this._pending.splice(0);
          if (batch.length && this._targets.length) {
            this._cb(batch, this);
          }
        });
      }
    }
  };
}

module.exports = {
  MockDocument,
  MockElement,
  MockTextNode,
  createMutationObserverClass
};
