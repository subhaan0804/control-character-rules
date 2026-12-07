const test = require("node:test");
const assert = require("node:assert/strict");
const { loadScriptsInContext } = require("./helpers/chrome-mock");

function loadRules(extra = {}) {
  const ctx = loadScriptsInContext(["src/rules.js"], extra);
  return ctx.CCRules;
}

test("normalizeDomainPattern handles domains, URLs, ports, wildcards, and rejects invalid patterns", () => {
  const CCRules = loadRules();

  assert.equal(CCRules.normalizeDomainPattern("Example.COM"), "example.com");
  assert.equal(CCRules.normalizeDomainPattern("https://sub.example.com:8443/path?x=1#y"), "sub.example.com");
  assert.equal(CCRules.normalizeDomainPattern("*.example.com/foo"), "*.example.com");
  assert.equal(CCRules.normalizeDomainPattern("localhost:3000"), "localhost");
  assert.equal(CCRules.normalizeDomainPattern("127.0.0.1:8080"), "127.0.0.1");
  assert.equal(CCRules.normalizeDomainPattern("example.com."), "example.com");

  // Invalid or tricky inputs
  assert.equal(CCRules.normalizeDomainPattern(""), "");
  assert.equal(CCRules.normalizeDomainPattern("*."), "");
  assert.equal(CCRules.normalizeDomainPattern("*"), "");
  assert.equal(CCRules.normalizeDomainPattern("*.https://example.com"), "");
  assert.equal(CCRules.normalizeDomainPattern("bad..example.com"), "");
  assert.equal(CCRules.normalizeDomainPattern("-bad.com"), "");
  assert.equal(CCRules.normalizeDomainPattern("foo.*.example.com"), "");
});

test("domainMatches handles exact and wildcard apex/subdomain matching", () => {
  const CCRules = loadRules();

  assert.equal(CCRules.domainMatches("example.com", "example.com"), true);
  assert.equal(CCRules.domainMatches("sub.example.com", "example.com"), false);
  assert.equal(CCRules.domainMatches("example.com", "*.example.com"), true);
  assert.equal(CCRules.domainMatches("app.example.com", "*.example.com"), true);
  assert.equal(CCRules.domainMatches("deep.app.example.com", "*.example.com"), true);
  assert.equal(CCRules.domainMatches("notexample.com", "*.example.com"), false);
});

test("decodeEscapedText supports standard, unicode, hex, and control escapes", () => {
  const CCRules = loadRules();

  assert.equal(CCRules.decodeEscapedText("\\x01"), "\x01");
  assert.equal(CCRules.decodeEscapedText("\\u0001"), "\u0001");
  assert.equal(CCRules.decodeEscapedText("\\u{1}"), "\u0001");
  assert.equal(CCRules.decodeEscapedText("\\u{1F600}"), "😀");
  assert.equal(CCRules.decodeEscapedText("\\0\\n\\r\\t\\\\"), "\0\n\r\t\\");
  assert.equal(CCRules.decodeEscapedText("\\b\\f\\v"), "\b\f\v");
  assert.equal(CCRules.decodeEscapedText("\\\\x01"), "\\x01");

  assert.throws(() => CCRules.decodeEscapedText("\\x0"));
  assert.throws(() => CCRules.decodeEscapedText("\\u001"));
  assert.throws(() => CCRules.decodeEscapedText("\\u{123"));
  assert.throws(() => CCRules.decodeEscapedText("\\u{110000}"));
});

test("compileRule applies plain, unicode, and regex modes accurately", () => {
  const CCRules = loadRules();

  const plainRule = CCRules.compileRule({
    scope: { domainPattern: "example.com" },
    find: { mode: "plain", value: "\x01" },
    replace: { value: "|" }
  });
  assert.ok(plainRule);
  assert.equal(plainRule.applyText("A\x01B\x01C"), "A|B|C");

  const unicodeRule = CCRules.compileRule({
    scope: { domainPattern: "example.com" },
    find: { mode: "unicode", value: "\\x01" },
    replace: { value: "\\t" }
  });
  assert.ok(unicodeRule);
  assert.equal(unicodeRule.applyText("A\x01B"), "A\tB");

  const regexRule = CCRules.compileRule({
    scope: { domainPattern: "example.com" },
    find: { mode: "regex", value: "[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]", flags: "g" },
    replace: { value: "" }
  });
  assert.ok(regexRule);
  assert.equal(regexRule.applyText("line1\nline2\x01\x02\x7f"), "line1\nline2");

  // Regex replacement escapes like \n or \t or |
  const regexEscapeReplace = CCRules.compileRule({
    scope: { domainPattern: "example.com" },
    find: { mode: "regex", value: "([A-Z]+)\\x01", flags: "g" },
    replace: { value: "$1|" }
  });
  assert.ok(regexEscapeReplace);
  assert.equal(regexEscapeReplace.applyText("ID\x01123"), "ID|123");
});

test("validateRule catches invalid regex, invalid escapes, and invalid CSS selectors", () => {
  const CCRules = loadRules({
    document: {
      createDocumentFragment() {
        return {
          querySelector(sel) {
            if (sel.includes("[invalid")) {
              throw new SyntaxError("Invalid selector");
            }
            return null;
          }
        };
      }
    }
  });

  const badRegex = CCRules.validateRule({
    scope: { domainPattern: "example.com" },
    find: { mode: "regex", value: "[unclosed", flags: "g" }
  });
  assert.equal(badRegex.valid, false);
  assert.ok(badRegex.errors.findValue);

  const badFlags = CCRules.validateRule({
    scope: { domainPattern: "example.com" },
    find: { mode: "regex", value: "a", flags: "gx" }
  });
  assert.equal(badFlags.valid, false);
  assert.ok(badFlags.errors.findFlags);

  const badSelector = CCRules.validateRule({
    scope: { domainPattern: "example.com" },
    targetSelector: "div[invalid",
    find: { mode: "plain", value: "a" }
  });
  assert.equal(badSelector.valid, false);
  assert.ok(badSelector.errors.targetSelector);
});

test("compileRulesForUrl filters by enabled, domain, and route pattern", () => {
  const CCRules = loadRules();

  const rules = [
    {
      id: "r1",
      enabled: true,
      scope: { domainPattern: "*.github.com", routePattern: "/org/*/issues/*" },
      find: { mode: "unicode", value: "\\x01" },
      replace: { value: "" }
    },
    {
      id: "r2",
      enabled: false,
      scope: { domainPattern: "github.com", routePattern: "" },
      find: { mode: "unicode", value: "\\x02" },
      replace: { value: "" }
    }
  ];

  const matched = CCRules.compileRulesForUrl(rules, "https://github.com/org/repo/issues/42?tab=1");
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, "r1");

  const unmatched = CCRules.compileRulesForUrl(rules, "https://github.com/org/repo/pulls");
  assert.equal(unmatched.length, 0);
});
