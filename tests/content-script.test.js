const test = require("node:test");
const assert = require("node:assert/strict");
const { createChromeMock, loadScriptsInContext } = require("./helpers/chrome-mock");
const { MockDocument, createMutationObserverClass } = require("./helpers/dom-mock");

function setupContentScript({ url = "https://example.com/app", rules = [], readyState = "complete" } = {}) {
  const doc = new MockDocument();
  doc.readyState = readyState;
  const chrome = createChromeMock({
    syncData: { schemaVersion: 2, rules }
  });
  const MutationObserver = createMutationObserverClass(doc);

  const location = new URL(url);
  const listeners = new Map();

  const ctx = loadScriptsInContext(["src/rules.js", "src/storage.js", "src/content-script.js"], {
    chrome,
    document: doc,
    MutationObserver,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    location,
    history: { pushState() {}, replaceState() {} },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    requestAnimationFrame(cb) {
      return setTimeout(() => cb(Date.now()), 0);
    },
    requestIdleCallback(cb) {
      return setTimeout(() => cb({ timeRemaining: () => 50 }), 0);
    }
  });

  return { doc, chrome, ctx };
}

test("content-script replaces C0, C1, NBSP, and zero-width characters in text nodes and inputs", async () => {
  const rules = [
    {
      id: "r1",
      enabled: true,
      scope: { domainPattern: "example.com", routePattern: "" },
      targetSelector: "*",
      find: { mode: "unicode", value: "\\x01" },
      replace: { value: "|" }
    },
    {
      id: "r2",
      enabled: true,
      scope: { domainPattern: "example.com", routePattern: "" },
      targetSelector: "*",
      find: { mode: "unicode", value: "\\u00a0" },
      replace: { value: " " }
    },
    {
      id: "r3",
      enabled: true,
      scope: { domainPattern: "example.com", routePattern: "" },
      targetSelector: "*",
      find: { mode: "unicode", value: "\\u200b" },
      replace: { value: "" }
    }
  ];

  const { doc } = setupContentScript({ rules });
  const div = doc.createElement("div");
  const t1 = doc.createTextNode("Order\x01123");
  const t2 = doc.createTextNode("\u00a0"); // whitespace-only NBSP node!
  const t3 = doc.createTextNode("hi\u200bthere");
  const textarea = doc.createElement("textarea", { value: "raw\x01val" });
  div.appendChild(t1);
  div.appendChild(t2);
  div.appendChild(t3);
  div.appendChild(textarea);
  doc.body.appendChild(div);

  await new Promise((r) => setTimeout(r, 120));

  assert.equal(t1.nodeValue, "Order|123");
  assert.equal(t2.nodeValue, " ", "Whitespace-only text node with NBSP must still be replaced");
  assert.equal(t3.nodeValue, "hithere");
  assert.equal(textarea.value, "raw|val");
});

test("content-script processes focused input once it blurs (focusout)", async () => {
  const rules = [
    {
      id: "r1",
      enabled: true,
      scope: { domainPattern: "example.com", routePattern: "" },
      find: { mode: "unicode", value: "\\x01" },
      replace: { value: "|" }
    }
  ];

  const { doc } = setupContentScript({ rules });
  const input = doc.createElement("input", { value: "abc\x01def" });
  doc.body.appendChild(input);
  doc.activeElement = input;

  await new Promise((r) => setTimeout(r, 100));
  assert.equal(input.value, "abc\x01def", "Should not mutate while user is actively focused/typing");

  doc.activeElement = null;
  doc.dispatchEvent({ type: "focusout", target: input });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(input.value, "abc|def", "Must process input value after blur/focusout");
});

test("content-script handles open Shadow DOM elements", async () => {
  const rules = [
    {
      id: "r1",
      enabled: true,
      scope: { domainPattern: "example.com", routePattern: "" },
      find: { mode: "unicode", value: "\\x01" },
      replace: { value: "|" }
    }
  ];

  const { doc } = setupContentScript({ rules });
  const host = doc.createElement("my-widget");
  const shadow = host.attachShadow();
  const shadowText = doc.createTextNode("shadow\x01data");
  shadow.appendChild(shadowText);
  doc.body.appendChild(host);

  await new Promise((r) => setTimeout(r, 120));
  assert.equal(shadowText.nodeValue, "shadow|data", "Must traverse and replace inside open Shadow DOM");
});

test("content-script responds to ccr-url-changed from background on SPA route changes", async () => {
  const rules = [
    {
      id: "r1",
      enabled: true,
      scope: { domainPattern: "example.com", routePattern: "/issues/*" },
      find: { mode: "unicode", value: "\\x01" },
      replace: { value: "|" }
    }
  ];

  const { doc, chrome, ctx } = setupContentScript({ url: "https://example.com/home", rules });
  const t = doc.createTextNode("A\x01B");
  doc.body.appendChild(t);

  await new Promise((r) => setTimeout(r, 100));
  assert.equal(t.nodeValue, "A\x01B", "Should not apply on /home");

  // Simulate SPA navigation to /issues/42
  ctx.location.href = "https://example.com/issues/42";
  ctx.location.pathname = "/issues/42";
  await chrome.runtime.onMessage.sendMessage({ type: "ccr-url-changed", url: "https://example.com/issues/42" });

  await new Promise((r) => setTimeout(r, 120));
  assert.equal(t.nodeValue, "A|B", "Must re-evaluate route rules and apply on ccr-url-changed");
});

test("ccr-scan-page ignores normal HTML newlines/tabs and detects real hidden control/zero-width chars", async () => {
  const { doc, chrome } = setupContentScript({ rules: [] });

  const layout = doc.createElement("div");
  layout.appendChild(doc.createTextNode("\n  \t  \n")); // Normal HTML formatting
  const p = doc.createElement("p");
  p.appendChild(doc.createTextNode("Hello\x01World\u200B!"));
  layout.appendChild(p);
  doc.body.appendChild(layout);

  await new Promise((r) => setTimeout(r, 50));

  const scanRes = await chrome.runtime.onMessage.sendMessage({ type: "ccr-scan-page" });
  assert.equal(scanRes.ok, true);
  assert.ok(scanRes.found.includes("\x01"), "Must detect SOH \\x01");
  assert.ok(scanRes.found.includes("\u200B"), "Must detect zero-width space \\u200B");
  assert.ok(!scanRes.found.includes("\n"), "Must NOT flag normal HTML formatting newline \\n");
  assert.ok(!scanRes.found.includes("\t"), "Must NOT flag normal HTML formatting tab \\t");
});
