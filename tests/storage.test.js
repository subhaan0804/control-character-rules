const test = require("node:test");
const assert = require("node:assert/strict");
const { createChromeMock, loadScriptsInContext } = require("./helpers/chrome-mock");

test("CCStorage migrates v1 state, removes allowlist, and supports CRUD", async () => {
  const chrome = createChromeMock({
    syncData: {
      schemaVersion: 1,
      allowlist: ["example.com"],
      rules: [
        {
          id: "r1",
          enabled: true,
          domainPattern: "example.com",
          findMode: "unicode",
          findValue: "\\x01",
          replaceValue: "|"
        }
      ]
    }
  });

  const ctx = loadScriptsInContext(["src/rules.js", "src/storage.js"], { chrome });
  const { CCStorage } = ctx;

  const state = await CCStorage.getState();
  assert.equal(state.schemaVersion, 2);
  assert.equal(state.rules.length, 1);
  assert.equal(chrome._state.syncStore.allowlist, undefined);

  const added = await CCStorage.addRule({
    scope: { domainPattern: "github.com", routePattern: "/issues/*" },
    targetSelector: "pre",
    find: { mode: "unicode", value: "\\x02" },
    replace: { value: "" },
    enabled: true
  });
  assert.equal(added.ok, true);
  assert.equal(added.rules.length, 2);

  const toggled = await CCStorage.setRuleEnabled(added.rule.id, false);
  assert.equal(toggled.ok, true);
  assert.equal(toggled.rule.enabled, false);

  const updated = await CCStorage.updateRule({
    id: added.rule.id,
    scope: { domainPattern: "github.com", routePattern: "/issues/*" },
    targetSelector: "code",
    find: { mode: "unicode", value: "\\x03" },
    replace: { value: " " },
    enabled: true
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.rule.targetSelector, "code");
  assert.equal(updated.rule.scope.routePattern, "/issues/*");

  const deleted = await CCStorage.deleteRule(added.rule.id);
  assert.equal(deleted.ok, true);
  assert.equal(deleted.rules.length, 1);
});

test("CCStorage concurrent addRule calls do not overwrite each other", async () => {
  const chrome = createChromeMock();
  const ctx = loadScriptsInContext(["src/rules.js", "src/storage.js"], { chrome });
  const { CCStorage } = ctx;

  const [res1, res2, res3] = await Promise.all([
    CCStorage.addRule({ scope: { domainPattern: "a.com" }, find: { mode: "plain", value: "\x01" }, replace: { value: "" } }),
    CCStorage.addRule({ scope: { domainPattern: "b.com" }, find: { mode: "plain", value: "\x02" }, replace: { value: "" } }),
    CCStorage.addRule({ scope: { domainPattern: "c.com" }, find: { mode: "plain", value: "\x03" }, replace: { value: "" } })
  ]);

  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.equal(res3.ok, true);

  const allRules = await CCStorage.getRules();
  assert.equal(allRules.length, 3, "All 3 concurrent addRule calls must persist without lost updates");
});
