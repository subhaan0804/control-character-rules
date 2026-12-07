(() => {
  if (globalThis.CCStorage) {
    return;
  }

  const KEY_SCHEMA_VERSION = "schemaVersion";
  const KEY_RULES = "rules";
  const KEY_PENDING_SUBMISSION = "pendingRuleSubmission";
  const CURRENT_SCHEMA_VERSION = 2;

  let initializationPromise = null;
  let writeQueue = Promise.resolve();

  function enqueueWrite(task) {
    const run = writeQueue.then(task, task);
    writeQueue = run.catch(() => {});
    return run;
  }

  function stableStringify(value) {
    try {
      return JSON.stringify(value);
    } catch (_error) {
      return "";
    }
  }

  function sanitizeState(rawState) {
    const state = rawState && typeof rawState === "object" ? rawState : {};

    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      rules: CCRules.sanitizeRulesForStorage(state[KEY_RULES])
    };
  }

  async function readRawState() {
    return chrome.storage.sync.get([KEY_SCHEMA_VERSION, KEY_RULES]);
  }

  async function writeState(state) {
    await chrome.storage.sync.set({
      [KEY_SCHEMA_VERSION]: state.schemaVersion,
      [KEY_RULES]: state.rules
    });
  }

  async function initializeStorage() {
    const rawState = await readRawState();
    const sanitizedState = sanitizeState(rawState);

    const shouldWrite =
      rawState[KEY_SCHEMA_VERSION] !== CURRENT_SCHEMA_VERSION ||
      stableStringify(rawState[KEY_RULES]) !== stableStringify(sanitizedState.rules);

    if (shouldWrite) {
      await writeState(sanitizedState);
      // Remove legacy allowlist key from storage on schema upgrade
      await chrome.storage.sync.remove("allowlist").catch(() => {});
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

  async function getUniqueDomains() {
    const state = await getState();
    const seen = new Set();
    for (const rule of state.rules) {
      if (rule.scope?.domainPattern) {
        seen.add(rule.scope.domainPattern);
      }
    }
    return Array.from(seen).sort();
  }

  async function setRules(rawRules) {
    return enqueueWrite(async () => {
      try {
        await ensureInitialized();
        const state = await getState();
        state.rules = CCRules.sanitizeRulesForStorage(rawRules);
        await writeState(state);
        return { ok: true, rules: state.rules };
      } catch (error) {
        return { ok: false, error: error?.message || "Failed to save rules." };
      }
    });
  }

  async function addRule(rawRule) {
    return enqueueWrite(async () => {
      try {
        await ensureInitialized();
        const validation = CCRules.validateRule(rawRule, { requireAll: true });
        if (!validation.valid) {
          return { ok: false, errors: validation.errors };
        }

        const state = await getState();
        if (rawRule?.id && state.rules.some((rule) => rule.id === rawRule.id)) {
          const existing = state.rules.find((rule) => rule.id === rawRule.id);
          return { ok: true, rule: existing, rules: state.rules, alreadyExists: true };
        }

        const newRule = CCRules.createRule(validation.normalized);
        state.rules.push(newRule);
        state.rules = CCRules.sanitizeRulesForStorage(state.rules);
        await writeState(state);

        return { ok: true, rule: newRule, rules: state.rules };
      } catch (error) {
        return { ok: false, error: error?.message || "Failed to add rule." };
      }
    });
  }

  async function setRuleEnabled(ruleId, enabled) {
    return enqueueWrite(async () => {
      try {
        await ensureInitialized();
        const state = await getState();
        const index = state.rules.findIndex((rule) => rule.id === ruleId);

        if (index === -1) {
          return { ok: false, error: "Rule not found." };
        }

        state.rules[index] = CCRules.touchRule(state.rules[index], { enabled: Boolean(enabled) });
        await writeState(state);
        return { ok: true, rule: state.rules[index], rules: state.rules };
      } catch (error) {
        return { ok: false, error: error?.message || "Failed to update rule state." };
      }
    });
  }

  async function deleteRule(ruleId) {
    return enqueueWrite(async () => {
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
    });
  }

  async function updateRule(rawRule) {
    return enqueueWrite(async () => {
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
    });
  }

  async function setPendingSubmission(payload) {
    if (!chrome.storage?.local) return;
    await chrome.storage.local.set({
      [KEY_PENDING_SUBMISSION]: {
        ...payload,
        createdAt: payload?.createdAt || Date.now()
      }
    });
  }

  async function getPendingSubmission() {
    if (!chrome.storage?.local) return null;
    const data = await chrome.storage.local.get(KEY_PENDING_SUBMISSION);
    return data?.[KEY_PENDING_SUBMISSION] || null;
  }

  async function clearPendingSubmission() {
    if (!chrome.storage?.local) return;
    await chrome.storage.local.remove(KEY_PENDING_SUBMISSION);
  }

  globalThis.CCStorage = Object.freeze({
    CURRENT_SCHEMA_VERSION,
    addRule,
    clearPendingSubmission,
    deleteRule,
    getPendingSubmission,
    getRules,
    getState,
    getUniqueDomains,
    initializeStorage: ensureInitialized,
    setPendingSubmission,
    setRuleEnabled,
    setRules,
    updateRule
  });
})();
