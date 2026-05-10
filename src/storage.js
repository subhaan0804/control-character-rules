(() => {
  if (globalThis.CCStorage) {
    return;
  }

  const KEY_SCHEMA_VERSION = "schemaVersion";
  const KEY_RULES = "rules";
  const KEY_ALLOWLIST = "allowlist";
  const CURRENT_SCHEMA_VERSION = 1;

  let initializationPromise = null;

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function stableStringify(value) {
    try {
      return JSON.stringify(value);
    } catch (_error) {
      return "";
    }
  }

  function normalizeAllowlist(rawAllowlist) {
    const allowlist = [];
    const seen = new Set();

    for (const entry of asArray(rawAllowlist)) {
      const domainPattern = CCRules.normalizeDomainPattern(entry);
      if (!domainPattern || seen.has(domainPattern)) {
        continue;
      }
      seen.add(domainPattern);
      allowlist.push(domainPattern);
    }

    return allowlist;
  }

  function sanitizeState(rawState) {
    const state = rawState && typeof rawState === "object" ? rawState : {};

    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      rules: CCRules.sanitizeRulesForStorage(state[KEY_RULES]),
      allowlist: normalizeAllowlist(state[KEY_ALLOWLIST])
    };
  }

  async function readRawState() {
    return chrome.storage.sync.get([KEY_SCHEMA_VERSION, KEY_RULES, KEY_ALLOWLIST]);
  }

  async function writeState(state) {
    await chrome.storage.sync.set({
      [KEY_SCHEMA_VERSION]: state.schemaVersion,
      [KEY_RULES]: state.rules,
      [KEY_ALLOWLIST]: state.allowlist
    });
  }

  async function initializeStorage() {
    const rawState = await readRawState();
    const sanitizedState = sanitizeState(rawState);

    const shouldWrite =
      rawState[KEY_SCHEMA_VERSION] !== CURRENT_SCHEMA_VERSION ||
      stableStringify(rawState[KEY_RULES]) !== stableStringify(sanitizedState.rules) ||
      stableStringify(rawState[KEY_ALLOWLIST]) !== stableStringify(sanitizedState.allowlist);

    if (shouldWrite) {
      await writeState(sanitizedState);
    }

    return sanitizedState;
  }

  function ensureInitialized() {
    if (!initializationPromise) {
      initializationPromise = initializeStorage().catch((error) => {
        initializationPromise = null;
        throw error;
      });
    }
    return initializationPromise;
  }

  async function getState() {
    await ensureInitialized();
    const rawState = await readRawState();
    return sanitizeState(rawState);
  }

  async function getRules() {
    const state = await getState();
    return state.rules;
  }

  async function getAllowlist() {
    const state = await getState();
    return state.allowlist;
  }

  async function setRules(rawRules) {
    try {
      await ensureInitialized();
      const state = await getState();
      state.rules = CCRules.sanitizeRulesForStorage(rawRules);
      await writeState(state);
      return { ok: true, rules: state.rules };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to save rules." };
    }
  }

  async function addRule(rawRule) {
    try {
      await ensureInitialized();
      const validation = CCRules.validateRule(rawRule, { requireAll: true });
      if (!validation.valid) {
        return { ok: false, errors: validation.errors };
      }

      const state = await getState();
      const newRule = CCRules.createRule(validation.normalized);
      state.rules.push(newRule);
      state.rules = CCRules.sanitizeRulesForStorage(state.rules);
      await writeState(state);

      return { ok: true, rule: newRule, rules: state.rules };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to add rule." };
    }
  }

  async function setRuleEnabled(ruleId, enabled) {
    try {
      await ensureInitialized();
      const state = await getState();
      const index = state.rules.findIndex((rule) => rule.id === ruleId);

      if (index === -1) {
        return { ok: false, error: "Rule not found." };
      }

      state.rules[index] = CCRules.touchRule(state.rules[index], { enabled: Boolean(enabled) });
      await writeState(state);
      return { ok: true, rule: state.rules[index] };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to update rule state." };
    }
  }

  async function deleteRule(ruleId) {
    try {
      await ensureInitialized();
      const state = await getState();
      const nextRules = state.rules.filter((rule) => rule.id !== ruleId);

      if (nextRules.length === state.rules.length) {
        return { ok: false, error: "Rule not found." };
      }

      state.rules = nextRules;
      await writeState(state);
      return { ok: true, rules: state.rules };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to delete rule." };
    }
  }

  async function updateRule(rawRule) {
    try {
      await ensureInitialized();
      const validation = CCRules.validateRule(rawRule, { requireAll: true });
      if (!validation.valid) {
        return { ok: false, errors: validation.errors };
      }

      if (!rawRule.id) {
        return { ok: false, error: "Rule ID required for update." };
      }

      const state = await getState();
      const index = state.rules.findIndex((rule) => rule.id === rawRule.id);

      if (index === -1) {
        return { ok: false, error: "Rule not found." };
      }

      // Update rule while preserving ID and timestamp
      const updatedRule = {
        ...validation.normalized,
        id: rawRule.id,
        createdAt: state.rules[index].createdAt
      };
      
      state.rules[index] = CCRules.touchRule(updatedRule);
      await writeState(state);
      return { ok: true, rule: state.rules[index], rules: state.rules };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to update rule." };
    }
  }

  async function setAllowlist(rawAllowlist) {
    try {
      await ensureInitialized();
      const state = await getState();
      state.allowlist = normalizeAllowlist(rawAllowlist);
      await writeState(state);
      return { ok: true, allowlist: state.allowlist };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to update allowlist." };
    }
  }

  async function addAllowlistEntry(rawDomainPattern) {
    try {
      await ensureInitialized();
      const domainPattern = CCRules.normalizeDomainPattern(rawDomainPattern);

      if (!domainPattern) {
        return { ok: false, error: "Enter a valid domain pattern." };
      }

      const state = await getState();
      if (state.allowlist.includes(domainPattern)) {
        return { ok: true, added: false, allowlist: state.allowlist };
      }

      state.allowlist.push(domainPattern);
      await writeState(state);
      return { ok: true, added: true, allowlist: state.allowlist };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to add allowlist domain." };
    }
  }

  async function removeAllowlistEntry(rawDomainPattern) {
    try {
      await ensureInitialized();
      const domainPattern = CCRules.normalizeDomainPattern(rawDomainPattern);

      if (!domainPattern) {
        return { ok: false, error: "Invalid domain pattern." };
      }

      const state = await getState();
      const nextAllowlist = state.allowlist.filter((entry) => entry !== domainPattern);

      if (nextAllowlist.length === state.allowlist.length) {
        return { ok: false, error: "Domain pattern not found in allowlist." };
      }

      state.allowlist = nextAllowlist;
      await writeState(state);
      return { ok: true, allowlist: state.allowlist };
    } catch (error) {
      return { ok: false, error: error?.message || "Failed to remove allowlist domain." };
    }
  }

  globalThis.CCStorage = Object.freeze({
    CURRENT_SCHEMA_VERSION,
    addAllowlistEntry,
    addRule,
    deleteRule,
    getAllowlist,
    getRules,
    getState,
    initializeStorage: ensureInitialized,
    removeAllowlistEntry,
    setAllowlist,
    setRuleEnabled,
    setRules,
    updateRule
  });
})();
