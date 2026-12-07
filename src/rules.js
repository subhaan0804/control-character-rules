(() => {
  if (globalThis.CCRules) {
    return;
  }

  const VALID_FIND_MODES = new Set(["plain", "unicode", "regex"]);
  const ALLOWED_REGEX_FLAGS = new Set(["g", "i", "m", "u"]);
  const DISPLAY_INVISIBLE_CHAR_REGEX = /[\u0000-\u001f\u007f-\u009f\u00a0\u00ad\u200b-\u200f\u2028-\u202f\u2060\ufeff]/gu;
  const SCAN_INVISIBLE_CHAR_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202f\u2060\ufeff]/gu;

  const CHAR_DESCRIPTIONS = {
    0x0000: { short: "NUL", name: "Null byte" },
    0x0001: { short: "SOH", name: "Start of Heading" },
    0x0002: { short: "STX", name: "Start of Text" },
    0x0003: { short: "ETX", name: "End of Text" },
    0x0004: { short: "EOT", name: "End of Transmission" },
    0x0005: { short: "ENQ", name: "Enquiry" },
    0x0006: { short: "ACK", name: "Acknowledge" },
    0x0007: { short: "BEL", name: "Bell" },
    0x0008: { short: "BS", name: "Backspace" },
    0x0009: { short: "TAB", name: "Horizontal Tab" },
    0x000a: { short: "LF", name: "Line Feed (Newline)" },
    0x000b: { short: "VT", name: "Vertical Tab" },
    0x000c: { short: "FF", name: "Form Feed" },
    0x000d: { short: "CR", name: "Carriage Return" },
    0x000e: { short: "SO", name: "Shift Out" },
    0x000f: { short: "SI", name: "Shift In" },
    0x001b: { short: "ESC", name: "Escape" },
    0x001c: { short: "FS", name: "File Separator" },
    0x001d: { short: "GS", name: "Group Separator" },
    0x001e: { short: "RS", name: "Record Separator" },
    0x001f: { short: "US", name: "Unit Separator" },
    0x007f: { short: "DEL", name: "Delete" },
    0x0085: { short: "NEL", name: "Next Line" },
    0x00a0: { short: "NBSP", name: "Non-Breaking Space" },
    0x00ad: { short: "SHY", name: "Soft Hyphen" },
    0x200b: { short: "ZWSP", name: "Zero-Width Space" },
    0x200c: { short: "ZWNJ", name: "Zero-Width Non-Joiner" },
    0x200d: { short: "ZWJ", name: "Zero-Width Joiner" },
    0x200e: { short: "LRM", name: "Left-to-Right Mark" },
    0x200f: { short: "RLM", name: "Right-to-Left Mark" },
    0x2028: { short: "LS", name: "Line Separator" },
    0x2029: { short: "PS", name: "Paragraph Separator" },
    0x2060: { short: "WJ", name: "Word Joiner" },
    0xfeff: { short: "BOM", name: "Byte Order Mark / ZWNBSP" }
  };

  function ensureString(value) {
    if (typeof value === "string") {
      return value;
    }
    if (value == null) {
      return "";
    }
    return String(value);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function generateId() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
    return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function isValidHostname(hostname) {
    if (!hostname) {
      return false;
    }

    if (hostname === "localhost") {
      return true;
    }

    if (!/^[a-z0-9.-]+$/u.test(hostname) || hostname.includes("..")) {
      return false;
    }

    const labels = hostname.split(".");

    for (const label of labels) {
      if (!label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) {
        return false;
      }
    }

    return true;
  }

  function normalizeDomainPattern(rawValue) {
    let value = ensureString(rawValue).trim().toLowerCase();
    if (!value) {
      return "";
    }

    const hasWildcard = value.startsWith("*.");
    if (hasWildcard) {
      value = value.slice(2);
      if (!value || value.includes("://") || value.startsWith(".")) {
        return "";
      }
    }

    if (value.includes("://")) {
      try {
        value = new URL(value).hostname.toLowerCase();
      } catch (_error) {
        return "";
      }
    }

    value = value.split("/")[0].split("?")[0].split("#")[0].trim();
    if (!value) {
      return "";
    }

    if (value.includes(":")) {
      try {
        value = new URL(`https://${value}`).hostname.toLowerCase();
      } catch (_error) {
        return "";
      }
    }

    if (value.startsWith(".")) {
      value = value.slice(1);
    }

    if (value.endsWith(".")) {
      value = value.slice(0, -1);
    }

    if (!isValidHostname(value)) {
      return "";
    }

    return hasWildcard ? `*.${value}` : value;
  }

  function domainPatternToMatchPattern(rawPattern) {
    const domainPattern = normalizeDomainPattern(rawPattern);
    if (!domainPattern) {
      return "";
    }
    return `*://${domainPattern}/*`;
  }

  function normalizeRoutePattern(rawValue) {
    let routePattern = ensureString(rawValue).trim();
    if (!routePattern) {
      return "";
    }

    if (routePattern.includes("://")) {
      try {
        const parsedUrl = new URL(routePattern);
        routePattern = `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`;
      } catch (_error) {
        return "";
      }
    }

    if (!routePattern.startsWith("/")) {
      routePattern = `/${routePattern}`;
    }

    return routePattern;
  }

  function normalizeSelector(rawValue) {
    const selector = ensureString(rawValue).trim();
    return selector || "*";
  }

  function isValidSelector(rawSelector) {
    const selector = normalizeSelector(rawSelector);

    if (selector === "*") {
      return true;
    }

    if (typeof document === "undefined") {
      return true;
    }

    try {
      document.createDocumentFragment().querySelector(selector);
      return true;
    } catch (_error) {
      return false;
    }
  }

  function normalizeFindMode(rawMode) {
    const mode = ensureString(rawMode).trim().toLowerCase();
    return VALID_FIND_MODES.has(mode) ? mode : "plain";
  }

  function normalizeRegexFlags(rawFlags) {
    const flags = ensureString(rawFlags).toLowerCase();
    const seen = new Set();
    let normalized = "";

    for (const flag of flags) {
      if (!ALLOWED_REGEX_FLAGS.has(flag) || seen.has(flag)) {
        continue;
      }
      seen.add(flag);
      normalized += flag;
    }

    return normalized;
  }

  function hasUnsupportedRegexFlags(rawFlags) {
    const flags = ensureString(rawFlags).toLowerCase();
    for (const flag of flags) {
      if (!ALLOWED_REGEX_FLAGS.has(flag)) {
        return true;
      }
    }
    return false;
  }

  function escapeRegexLiteral(value) {
    return ensureString(value).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  }

  function wildcardPatternToRegex(pattern, flags = "") {
    const source = ensureString(pattern)
      .split("*")
      .map((segment) => escapeRegexLiteral(segment))
      .join(".*");

    return new RegExp(`^${source}$`, flags);
  }

  function domainMatches(rawHostname, rawDomainPattern) {
    const hostname = ensureString(rawHostname).trim().toLowerCase();
    const domainPattern = normalizeDomainPattern(rawDomainPattern);

    if (!hostname || !domainPattern) {
      return false;
    }

    if (domainPattern.startsWith("*.")) {
      const wildcardBase = domainPattern.slice(2);
      return hostname === wildcardBase || hostname.endsWith(`.${wildcardBase}`);
    }

    return hostname === domainPattern;
  }

  function routeMatches(rawRoute, rawRoutePattern) {
    const route = ensureString(rawRoute);
    const routePattern = normalizeRoutePattern(rawRoutePattern);

    if (!routePattern) {
      return true;
    }

    return wildcardPatternToRegex(routePattern).test(route);
  }

  function decodeEscapedText(rawValue) {
    const value = ensureString(rawValue);
    let output = "";

    for (let index = 0; index < value.length; index += 1) {
      const currentChar = value[index];

      if (currentChar !== "\\") {
        output += currentChar;
        continue;
      }

      if (index + 1 >= value.length) {
        output += "\\";
        break;
      }

      const marker = value[index + 1];
      index += 1;

      if (marker === "n") {
        output += "\n";
        continue;
      }

      if (marker === "r") {
        output += "\r";
        continue;
      }

      if (marker === "t") {
        output += "\t";
        continue;
      }

      if (marker === "0") {
        output += "\0";
        continue;
      }

      if (marker === "b") {
        output += "\b";
        continue;
      }

      if (marker === "f") {
        output += "\f";
        continue;
      }

      if (marker === "v") {
        output += "\v";
        continue;
      }

      if (marker === "\\") {
        output += "\\";
        continue;
      }

      if (marker === "u") {
        if (value[index + 1] === "{") {
          const endBraceIndex = value.indexOf("}", index + 2);
          if (endBraceIndex === -1) {
            throw new Error("Unterminated \\u{...} escape.");
          }

          const codePointHex = value.slice(index + 2, endBraceIndex);
          if (!/^[0-9a-fA-F]{1,6}$/u.test(codePointHex)) {
            throw new Error("Invalid \\u{...} escape.");
          }

          const codePoint = Number.parseInt(codePointHex, 16);
          if (codePoint > 0x10ffff) {
            throw new Error("Unicode code point out of range.");
          }

          output += String.fromCodePoint(codePoint);
          index = endBraceIndex;
          continue;
        }

        const codeUnitHex = value.slice(index + 1, index + 5);
        if (!/^[0-9a-fA-F]{4}$/u.test(codeUnitHex)) {
          throw new Error("Invalid \\uXXXX escape.");
        }

        output += String.fromCharCode(Number.parseInt(codeUnitHex, 16));
        index += 4;
        continue;
      }

      if (marker === "x") {
        const byteHex = value.slice(index + 1, index + 3);
        if (!/^[0-9a-fA-F]{2}$/u.test(byteHex)) {
          throw new Error("Invalid \\xXX escape.");
        }

        output += String.fromCharCode(Number.parseInt(byteHex, 16));
        index += 2;
        continue;
      }

      output += `\\${marker}`;
    }

    return output;
  }

  function normalizeRuleInput(rawRule, options = {}) {
    const source = rawRule && typeof rawRule === "object" ? rawRule : {};
    const scopeSource = source.scope && typeof source.scope === "object" ? source.scope : {};
    const findSource = source.find && typeof source.find === "object" ? source.find : {};
    const replaceSource = source.replace && typeof source.replace === "object" ? source.replace : {};
    const timestamp = nowIso();
    const touchTimestamps = options.touchTimestamps === true;

    const normalized = {
      id: ensureString(source.id).trim() || generateId(),
      enabled: source.enabled !== false,
      scope: {
        domainPattern: normalizeDomainPattern(scopeSource.domainPattern ?? source.domainPattern),
        routePattern: normalizeRoutePattern(scopeSource.routePattern ?? source.routePattern)
      },
      targetSelector: normalizeSelector(source.targetSelector),
      find: {
        mode: normalizeFindMode(findSource.mode ?? source.findMode),
        value: ensureString(findSource.value ?? source.findValue),
        flags: ""
      },
      replace: {
        value: ensureString(replaceSource.value ?? source.replaceValue)
      },
      createdAt: ensureString(source.createdAt).trim(),
      updatedAt: ensureString(source.updatedAt).trim()
    };

    if (normalized.find.mode === "regex") {
      normalized.find.flags = normalizeRegexFlags(findSource.flags ?? source.findFlags);
    }

    if (!normalized.createdAt || touchTimestamps) {
      normalized.createdAt = timestamp;
    }

    if (!normalized.updatedAt || touchTimestamps) {
      normalized.updatedAt = timestamp;
    }

    return normalized;
  }

  function createRule(rawRule) {
    return normalizeRuleInput(rawRule, { touchTimestamps: true });
  }

  function touchRule(rawRule, updates = {}) {
    const source = rawRule && typeof rawRule === "object" ? rawRule : {};
    const merged = {
      ...source,
      ...updates,
      scope: {
        ...(source.scope && typeof source.scope === "object" ? source.scope : {}),
        ...(updates.scope && typeof updates.scope === "object" ? updates.scope : {})
      },
      find: {
        ...(source.find && typeof source.find === "object" ? source.find : {}),
        ...(updates.find && typeof updates.find === "object" ? updates.find : {})
      },
      replace: {
        ...(source.replace && typeof source.replace === "object" ? source.replace : {}),
        ...(updates.replace && typeof updates.replace === "object" ? updates.replace : {})
      },
      createdAt: source.createdAt
    };

    const normalized = normalizeRuleInput(merged);
    normalized.createdAt = ensureString(source.createdAt).trim() || normalized.createdAt;
    normalized.updatedAt = nowIso();
    return normalized;
  }

  function validateRule(rawRule, options = {}) {
    const requireAll = options.requireAll !== false;
    const checkSelector = options.checkSelector !== false;
    const normalized = normalizeRuleInput(rawRule);
    const errors = {};

    if (!normalized.scope.domainPattern && requireAll) {
      errors.domainPattern = "Domain pattern is required.";
    }

    if (!normalized.find.value && requireAll) {
      errors.findValue = "Find value is required.";
    }

    if (normalized.find.mode === "regex") {
      const rawFlags =
        rawRule && rawRule.find && Object.prototype.hasOwnProperty.call(rawRule.find, "flags")
          ? rawRule.find.flags
          : rawRule?.findFlags;

      if (hasUnsupportedRegexFlags(rawFlags)) {
        errors.findFlags = "Only g, i, m, u regex flags are supported.";
      }

      if (normalized.find.value) {
        try {
          new RegExp(normalized.find.value, normalized.find.flags);
        } catch (error) {
          errors.findValue = `Invalid regex: ${error.message}`;
        }
      }
    }

    if (normalized.find.mode === "unicode" && normalized.find.value) {
      try {
        decodeEscapedText(normalized.find.value);
      } catch (error) {
        errors.findValue = `Invalid unicode escaped text: ${error.message}`;
      }
    }

    if (normalized.find.mode === "unicode" && normalized.replace.value) {
      try {
        decodeEscapedText(normalized.replace.value);
      } catch (error) {
        errors.replaceValue = `Invalid replacement escaped text: ${error.message}`;
      }
    }

    if (checkSelector && !isValidSelector(normalized.targetSelector)) {
      errors.targetSelector = "Invalid CSS selector syntax.";
    }

    return {
      valid: Object.keys(errors).length === 0,
      errors,
      normalized
    };
  }

  function matchesRuleUrl(rawRule, urlString) {
    const rule = normalizeRuleInput(rawRule);
    if (!rule.enabled || !rule.scope.domainPattern) {
      return false;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(urlString);
    } catch (_error) {
      return false;
    }

    if (!domainMatches(parsedUrl.hostname, rule.scope.domainPattern)) {
      return false;
    }

    const route = `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`;
    return routeMatches(route, rule.scope.routePattern);
  }

  function getMatchingRulesForUrl(rawRules, urlString) {
    const rules = Array.isArray(rawRules) ? rawRules : [];
    return rules
      .map((rule) => normalizeRuleInput(rule))
      .filter((rule) => matchesRuleUrl(rule, urlString));
  }

  function createSelectorMatcher(selector) {
    if (selector === "*") {
      return () => true;
    }

    return (element) => {
      if (!element) {
        return false;
      }

      try {
        return Boolean(element.closest(selector));
      } catch (_error) {
        return false;
      }
    };
  }

  function compileRule(rawRule) {
    const validation = validateRule(rawRule, { requireAll: true, checkSelector: true });
    if (!validation.valid) {
      return null;
    }

    const rule = validation.normalized;
    const selectorMatches = createSelectorMatcher(rule.targetSelector);

    if (rule.find.mode === "regex") {
      const regex = new RegExp(rule.find.value, rule.find.flags);
      const replacement = rule.replace.value;

      return {
        ...rule,
        selectorMatches,
        applyText(inputText) {
          regex.lastIndex = 0;
          return inputText.replace(regex, replacement);
        }
      };
    }

    let needle = rule.find.value;
    let replacement = rule.replace.value;

    if (rule.find.mode === "unicode") {
      needle = decodeEscapedText(needle);
      replacement = decodeEscapedText(replacement);
    }

    if (!needle) {
      return null;
    }

    return {
      ...rule,
      selectorMatches,
      applyText(inputText) {
        if (!inputText.includes(needle)) {
          return inputText;
        }
        return inputText.split(needle).join(replacement);
      }
    };
  }

  function compileRulesForUrl(rawRules, urlString) {
    const compiledRules = [];

    for (const rule of getMatchingRulesForUrl(rawRules, urlString)) {
      const compiledRule = compileRule(rule);
      if (compiledRule) {
        compiledRules.push(compiledRule);
      }
    }

    return compiledRules;
  }

  function sanitizeRulesForStorage(rawRules) {
    const rules = Array.isArray(rawRules) ? rawRules : [];
    const sanitizedRules = [];
    const seenRuleIds = new Set();

    for (const rawRule of rules) {
      const rule = normalizeRuleInput(rawRule);

      if (!rule.scope.domainPattern || !rule.find.value) {
        continue;
      }

      if (rule.find.mode === "regex") {
        try {
          new RegExp(rule.find.value, rule.find.flags);
        } catch (_error) {
          continue;
        }
      }

      if (rule.find.mode === "unicode") {
        try {
          decodeEscapedText(rule.find.value);
          decodeEscapedText(rule.replace.value);
        } catch (_error) {
          continue;
        }
      }

      if (!isValidSelector(rule.targetSelector)) {
        rule.targetSelector = "*";
      }

      while (seenRuleIds.has(rule.id)) {
        rule.id = generateId();
      }

      seenRuleIds.add(rule.id);
      sanitizedRules.push(rule);
    }

    return sanitizedRules;
  }

  function groupRulesByDomain(rawRules) {
    const grouped = new Map();

    for (const rule of sanitizeRulesForStorage(rawRules)) {
      const domainPattern = rule.scope.domainPattern;
      if (!grouped.has(domainPattern)) {
        grouped.set(domainPattern, []);
      }
      grouped.get(domainPattern).push(rule);
    }

    return Array.from(grouped.entries())
      .sort(([leftDomain], [rightDomain]) => leftDomain.localeCompare(rightDomain))
      .map(([domainPattern, rules]) => ({ domainPattern, rules }));
  }

  function domainPatternCoversDomain(targetDomainPattern, coveragePattern) {
    const target = normalizeDomainPattern(targetDomainPattern);
    const coverage = normalizeDomainPattern(coveragePattern);

    if (!target || !coverage) {
      return false;
    }

    if (target === coverage) {
      return true;
    }

    if (!coverage.startsWith("*.")) {
      return false;
    }

    const coverageBase = coverage.slice(2);

    if (target.startsWith("*.")) {
      const targetBase = target.slice(2);
      return targetBase === coverageBase || targetBase.endsWith(`.${coverageBase}`);
    }

    return target === coverageBase || target.endsWith(`.${coverageBase}`);
  }

  function isRuleDomainCoveredByAllowlist(domainPattern, allowlist) {
    const list = Array.isArray(allowlist) ? allowlist : [];
    return list.some((allowlistPattern) => domainPatternCoversDomain(domainPattern, allowlistPattern));
  }

  function isHostnameAllowlisted(hostname, allowlist) {
    const list = Array.isArray(allowlist) ? allowlist : [];
    return list.some((allowlistPattern) => domainMatches(hostname, allowlistPattern));
  }

  function formatCodeEscape(codePoint) {
    if (codePoint <= 0xff) {
      return `\\x${codePoint.toString(16).toUpperCase().padStart(2, "0")}`;
    }
    return `\\u${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
  }

  function describeCharacter(char) {
    const str = ensureString(char);
    if (!str) {
      return null;
    }
    const codePoint = str.codePointAt(0);
    const info = CHAR_DESCRIPTIONS[codePoint];
    const escape = formatCodeEscape(codePoint);
    if (info) {
      return {
        codePoint,
        escape,
        short: info.short,
        name: info.name,
        label: `${info.short} (${escape})`
      };
    }
    if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f)) {
      return {
        codePoint,
        escape,
        short: escape,
        name: `Control character U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`,
        label: escape
      };
    }
    return null;
  }

  function escapeControlCharsForDisplay(value, maxLength = 100) {
    const escaped = ensureString(value).replace(
      DISPLAY_INVISIBLE_CHAR_REGEX,
      (match) => `\\u${match.codePointAt(0).toString(16).padStart(4, "0")}`
    );

    if (escaped.length <= maxLength) {
      return escaped;
    }

    return `${escaped.slice(0, maxLength - 1)}…`;
  }

  globalThis.CCRules = Object.freeze({
    ALLOWED_REGEX_FLAGS: Array.from(ALLOWED_REGEX_FLAGS),
    DISPLAY_INVISIBLE_CHAR_REGEX,
    SCAN_INVISIBLE_CHAR_REGEX,
    createRule,
    decodeEscapedText,
    describeCharacter,
    domainMatches,
    domainPatternToMatchPattern,
    escapeControlCharsForDisplay,
    generateId,
    getMatchingRulesForUrl,
    groupRulesByDomain,
    isHostnameAllowlisted,
    isRuleDomainCoveredByAllowlist,
    isValidSelector,
    matchesRuleUrl,
    normalizeDomainPattern,
    normalizeFindMode,
    normalizeRegexFlags,
    normalizeRoutePattern,
    normalizeRuleInput,
    normalizeSelector,
    routeMatches,
    sanitizeRulesForStorage,
    touchRule,
    validateRule,
    wildcardPatternToRegex,
    compileRule,
    compileRulesForUrl
  });
})();
