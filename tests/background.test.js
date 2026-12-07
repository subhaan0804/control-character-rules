const test = require("node:test");
const assert = require("node:assert/strict");
const { createChromeMock, loadScriptsInContext } = require("./helpers/chrome-mock");

test("background registers wildcard content scripts, injects matching tabs with ports, and avoids false URL matches", async () => {
  const chrome = createChromeMock({
    syncData: {
      schemaVersion: 2,
      rules: [
        {
          id: "r1",
          enabled: true,
          scope: { domainPattern: "*.example.com", routePattern: "" },
          find: { mode: "unicode", value: "\\x01" },
          replace: { value: "" }
        }
      ]
    },
    grantedOrigins: ["https://*.example.com/*", "http://*.example.com/*"],
    tabs: [
      { id: 1, url: "https://example.com/dashboard", active: true },
      { id: 2, url: "https://app.example.com:8443/logs", active: false },
      { id: 3, url: "https://evil.com/https://sub.example.com/path", active: false },
      { id: 4, url: "chrome://extensions", active: false }
    ]
  });

  loadScriptsInContext(["background.js"], { chrome });
  // Let initial async sync settle
  await new Promise((r) => setTimeout(r, 30));

  const registered = await chrome.scripting.getRegisteredContentScripts();
  assert.equal(registered.length, 1);
  assert.equal(registered[0].allFrames, true, "Should support iframes on matching domains");

  const injectedTabIds = chrome._state.executedScripts.map((s) => s.target.tabId);
  assert.ok(injectedTabIds.includes(1), "Wildcard *.example.com must inject into apex example.com tab");
  assert.ok(injectedTabIds.includes(2), "Must inject into subdomain tab with port :8443");
  assert.ok(!injectedTabIds.includes(3), "Must NOT inject into evil.com containing fake domain in path");
  assert.ok(!injectedTabIds.includes(4), "Must NOT inject into chrome:// tab");
});

test("background notifies existing content script on SPA URL change via tabs.onUpdated", async () => {
  const chrome = createChromeMock({
    syncData: {
      schemaVersion: 2,
      rules: [
        {
          id: "r1",
          enabled: true,
          scope: { domainPattern: "github.com", routePattern: "/org/*/issues/*" },
          find: { mode: "unicode", value: "\\x01" },
          replace: { value: "" }
        }
      ]
    },
    grantedOrigins: ["https://github.com/*", "http://github.com/*"],
    tabs: [{ id: 10, url: "https://github.com/org/repo", active: true }]
  });

  loadScriptsInContext(["background.js"], { chrome });
  await new Promise((r) => setTimeout(r, 30));

  await chrome.tabs.onUpdated.dispatch(10, { url: "https://github.com/org/repo/issues/1" }, { id: 10, url: "https://github.com/org/repo/issues/1" });
  await new Promise((r) => setTimeout(r, 30));

  const urlChangeMsgs = chrome._state.sentTabMessages.filter((m) => m.tabId === 10 && m.message?.type === "ccr-url-changed");
  assert.ok(urlChangeMsgs.length >= 1, "tabs.onUpdated with changeInfo.url must notify content script via ccr-url-changed");
});

test("background finalizes pendingRuleSubmission when permission is granted after popup closes", async () => {
  const chrome = createChromeMock({
    localData: {
      pendingRuleSubmission: {
        rule: {
          id: "pending-1",
          enabled: true,
          scope: { domainPattern: "slack.com", routePattern: "" },
          targetSelector: "*",
          find: { mode: "unicode", value: "\\x01", flags: "" },
          replace: { value: "" }
        },
        editingRuleId: null,
        origins: ["https://slack.com/*", "http://slack.com/*"],
        createdAt: Date.now()
      }
    },
    tabs: [{ id: 5, url: "https://slack.com/client", active: true }]
  });

  loadScriptsInContext(["background.js"], { chrome });
  await new Promise((r) => setTimeout(r, 30));

  // Simulate user clicking Allow on Chrome permission prompt after popup closed
  await chrome.permissions.request({ origins: ["https://slack.com/*", "http://slack.com/*"] });
  await new Promise((r) => setTimeout(r, 40));

  const savedRules = chrome._state.syncStore.rules || [];
  assert.equal(savedRules.length, 1, "Pending rule must be saved automatically when permission is granted");
  assert.equal(savedRules[0].id, "pending-1");
  assert.equal(chrome._state.localStore.pendingRuleSubmission, undefined);
});
