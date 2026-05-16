(() => {
  const elements = {
    ruleForm: document.getElementById("ruleForm"),
    ruleDomain: document.getElementById("ruleDomain"),
    ruleMode: document.getElementById("ruleMode"),
    ruleFindValue: document.getElementById("ruleFindValue"),
    ruleFlags: document.getElementById("ruleFlags"),
    ruleFlagsField: document.getElementById("ruleFlagsField"),
    ruleReplaceValue: document.getElementById("ruleReplaceValue"),
    ruleEnabled: document.getElementById("ruleEnabled"),
    ruleMessage: document.getElementById("ruleMessage"),
    ruleSubmitBtn: document.getElementById("ruleSubmitBtn"),
    ruleFormTitle: document.getElementById("ruleFormTitle"),
    rulesContainer: document.getElementById("rulesContainer"),
    ruleCount: document.getElementById("ruleCount"),
    toggleAllBtn: document.getElementById("toggleAllBtn"),
    toggleAllIcon: document.getElementById("toggleAllIcon"),
    toggleAllLabel: document.getElementById("toggleAllLabel"),
    contextHero: document.getElementById("contextHero"),
    heroIcon: document.getElementById("heroIcon"),
    currentDomainDisplay: document.getElementById("currentDomainDisplay"),
    currentStatusText: document.getElementById("currentStatusText"),
    enableCurrentSiteBtn: document.getElementById("enableCurrentSiteBtn"),
    disableSiteBtn: document.getElementById("disableSiteBtn"),
    scanResults: document.getElementById("scanResults"),
    scanCountText: document.getElementById("scanCountText"),
    foundCharsList: document.getElementById("foundCharsList"),
    heroMessage: document.getElementById("heroMessage"),
    findPreview: document.getElementById("findPreview"),
    editModeIndicator: document.getElementById("editModeIndicator"),
    cancelEditBtn: document.getElementById("cancelEditBtn")
  };

  const state = {
    rules: [],
    currentTab: null,
    currentDomain: "",
    scanCache: null // { tabId, found: [] }
  };

  // ── Permission helpers ─────────────────────────────────────────────────────

  function originPatternsForDomain(rawDomainPattern) {
    const domainPattern = CCRules.normalizeDomainPattern(rawDomainPattern);
    if (!domainPattern) return [];
    return [`https://${domainPattern}/*`, `http://${domainPattern}/*`];
  }

  function containsOriginsPermission(origins) {
    return new Promise((resolve) => {
      try {
        chrome.permissions.contains({ origins }, (result) => {
          if (chrome.runtime.lastError) { resolve(false); return; }
          resolve(Boolean(result));
        });
      } catch (_e) { resolve(false); }
    });
  }

  function requestOriginsPermission(origins) {
    return new Promise((resolve) => {
      try {
        chrome.permissions.request({ origins }, (granted) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message || "Permission request failed." });
            return;
          }
          resolve({ ok: Boolean(granted), error: "" });
        });
      } catch (error) {
        resolve({ ok: false, error: error?.message || "Permission request failed." });
      }
    });
  }

  function removeOriginsPermission(origins) {
    return new Promise((resolve) => {
      try { chrome.permissions.remove({ origins }, () => resolve()); }
      catch (_e) { resolve(); }
    });
  }

  async function ensurePermissionForDomain(domainPattern) {
    const origins = originPatternsForDomain(domainPattern);
    if (!origins.length) return { ok: false, error: "Enter a valid domain pattern." };

    const alreadyGranted = await containsOriginsPermission(origins);
    if (alreadyGranted) return { ok: true, error: "" };

    const result = await requestOriginsPermission(origins);
    if (result.ok) {
      await new Promise(resolve => setTimeout(resolve, 100));
      return { ok: true, error: "" };
    }
    return { ok: false, error: result.error || "Permission denied." };
  }

  async function removePermissionForDomain(domainPattern) {
    const origins = originPatternsForDomain(domainPattern);
    if (!origins.length) return;
    await removeOriginsPermission(origins);
  }

  // ── Registration sync ──────────────────────────────────────────────────────

  async function requestRegistrationSync() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "ccr-sync-registration" }, (response) => {
          if (chrome.runtime.lastError) {
            console.debug("[CCR] Message send error:", chrome.runtime.lastError.message);
          }
          resolve(response);
        });
      } catch (error) {
        console.debug("[CCR] Failed to send registration sync message:", error?.message);
        resolve(undefined);
      }
    });
  }

  // ── Scan ───────────────────────────────────────────────────────────────────

  async function runSmartScan() {
    if (!state.currentTab?.id) return;

    // Return cached results for this tab without re-scanning
    if (state.scanCache?.tabId === state.currentTab.id) {
      renderScanResults(state.scanCache.found);
      return;
    }

    try {
      const response = await chrome.tabs.sendMessage(state.currentTab.id, { type: "ccr-scan-page" });
      const found = (response?.ok && Array.isArray(response.found)) ? response.found : [];
      state.scanCache = { tabId: state.currentTab.id, found };
      renderScanResults(found);
    } catch (_error) {
      // Content script not yet loaded — hide scan section silently
      elements.scanResults.classList.add("hidden");
    }
  }

  function renderScanResults(found) {
    if (!found.length) {
      elements.scanResults.classList.add("hidden");
      return;
    }

    elements.foundCharsList.innerHTML = "";
    elements.scanCountText.textContent = `${found.length} hidden char${found.length > 1 ? "s" : ""} detected`;

    for (const char of found) {
      const badge = document.createElement("span");
      badge.className = "char-badge";
      badge.textContent = CCRules.escapeControlCharsForDisplay(char);
      elements.foundCharsList.appendChild(badge);
    }

    elements.scanResults.classList.remove("hidden");
  }

  // ── State helpers ──────────────────────────────────────────────────────────

  function isCurrentSiteActive() {
    if (!state.currentDomain) return false;
    return state.rules.some(r => CCRules.domainMatches(state.currentDomain, r.scope?.domainPattern));
  }

  // ── Hero UI ────────────────────────────────────────────────────────────────

  async function updateCurrentTabState() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.url) return;

      state.currentTab = tab;
      state.currentDomain = CCRules.normalizeDomainPattern(new URL(tab.url).hostname);

      if (!state.currentDomain) {
        elements.contextHero.classList.add("hidden");
        return;
      }

      elements.contextHero.classList.remove("hidden");
      elements.currentDomainDisplay.textContent = state.currentDomain;

      const heroCard = elements.contextHero.querySelector(".hero-card");
      const active = isCurrentSiteActive();

      if (active) {
        heroCard.classList.add("active");
        elements.currentStatusText.textContent = "Active on this site";
        elements.enableCurrentSiteBtn.classList.add("hidden");
        elements.disableSiteBtn.classList.remove("hidden");
        // Pre-fill domain form for next rule
        if (!elements.ruleDomain.value) {
          elements.ruleDomain.value = state.currentDomain;
        }
      } else {
        heroCard.classList.remove("active");
        elements.currentStatusText.textContent = "Not active on this site";
        elements.enableCurrentSiteBtn.classList.remove("hidden");
        elements.disableSiteBtn.classList.add("hidden");
        elements.scanResults.classList.add("hidden");
      }
    } catch (error) {
      console.error("[CCR] Error updating tab state:", error);
    }
  }

  // ── Rules rendering ────────────────────────────────────────────────────────

  function updateToggleAllBtn() {
    if (!state.rules.length) {
      elements.toggleAllBtn.classList.add("hidden");
      return;
    }
    elements.toggleAllBtn.classList.remove("hidden");
    const allEnabled = state.rules.every(r => r.enabled);
    elements.toggleAllIcon.className = allEnabled ? "fas fa-pause" : "fas fa-play";
    elements.toggleAllLabel.textContent = allEnabled ? "Pause All" : "Resume All";
  }

  function renderRules() {
    elements.rulesContainer.innerHTML = "";
    const count = state.rules.length;
    elements.ruleCount.textContent = count;

    if (!count) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `<i class="fas fa-ghost"></i><p>No rules yet — add one below.</p>`;
      elements.rulesContainer.append(empty);
      updateToggleAllBtn();
      return;
    }

    const groupedRules = CCRules.groupRulesByDomain(state.rules);

    for (const group of groupedRules) {
      const groupDiv = document.createElement("div");
      groupDiv.className = "rules-group";

      const title = document.createElement("div");
      title.className = "rules-group-title";
      title.innerHTML = `<i class="fas fa-globe"></i> ${group.domainPattern}`;
      groupDiv.append(title);

      for (const rule of group.rules) {
        const item = document.createElement("div");
        item.className = "rule-item";

        const previewRow = document.createElement("div");
        previewRow.className = "rule-preview-row";

        const preview = document.createElement("div");
        preview.className = "rule-preview";
        const leftPreview = CCRules.escapeControlCharsForDisplay(rule.find.value);
        const rightPreview = CCRules.escapeControlCharsForDisplay(rule.replace.value || "∅");
        preview.textContent = `${leftPreview} → ${rightPreview}`;
        preview.title = preview.textContent;

        const badge = document.createElement("span");
        badge.className = "rule-badge";
        badge.textContent = rule.find.mode;

        previewRow.append(preview, badge);

        const actions = document.createElement("div");
        actions.className = "rule-actions";

        const toggleLabel = document.createElement("label");
        toggleLabel.className = "toggle";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(rule.enabled);
        checkbox.dataset.action = "toggle-rule";
        checkbox.dataset.value = rule.id;

        const slider = document.createElement("span");
        slider.className = "toggle-slider";

        toggleLabel.appendChild(checkbox);
        toggleLabel.appendChild(slider);
        toggleLabel.appendChild(document.createTextNode("Active"));

        const buttons = document.createElement("div");
        buttons.className = "rule-buttons";

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "icon-btn";
        editBtn.innerHTML = '<i class="fas fa-pen"></i>';
        editBtn.dataset.action = "edit-rule";
        editBtn.dataset.value = rule.id;
        editBtn.title = "Edit rule";

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "icon-btn danger";
        deleteBtn.innerHTML = '<i class="fas fa-trash"></i>';
        deleteBtn.dataset.action = "delete-rule";
        deleteBtn.dataset.value = rule.id;
        deleteBtn.title = "Delete rule";

        buttons.append(editBtn, deleteBtn);
        actions.append(toggleLabel, buttons);
        item.append(previewRow, actions);
        groupDiv.append(item);
      }

      elements.rulesContainer.append(groupDiv);
    }

    updateToggleAllBtn();
  }

  // ── Global state refresh ───────────────────────────────────────────────────

  async function refreshState() {
    const latest = await CCStorage.getState();
    state.rules = latest.rules;
    renderRules();
    await updateCurrentTabState();
  }

  // ── Messages ───────────────────────────────────────────────────────────────

  function setMessage(element, text, type = "") {
    if (!element) return;
    element.innerHTML = "";
    element.classList.remove("error", "success");

    if (!text) return;

    if (type) {
      const icon = document.createElement("i");
      icon.className = type === "success" ? "fas fa-check-circle" : "fas fa-exclamation-triangle";
      element.appendChild(icon);
      element.classList.add(type);
    }

    const span = document.createElement("span");
    span.textContent = text;
    element.appendChild(span);
  }

  function clearMessages() {
    setMessage(elements.ruleMessage, "");
    setMessage(elements.heroMessage, "");
  }

  // ── Confirm overlay ────────────────────────────────────────────────────────

  function showConfirmOverlay(parentEl, title, subtitle, onConfirm) {
    parentEl.querySelectorAll(".confirm-overlay").forEach(el => el.remove());

    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `
      <div class="confirm-text">${title}</div>
      <div class="confirm-target" title="${subtitle}">${subtitle}</div>
      <div class="confirm-buttons">
        <button class="btn btn-cancel btn-sm">Cancel</button>
        <button class="btn btn-confirm btn-sm">Confirm</button>
      </div>
    `;

    overlay.querySelector(".btn-cancel").onclick = (e) => { e.stopPropagation(); overlay.remove(); };
    overlay.querySelector(".btn-confirm").onclick = (e) => { e.stopPropagation(); onConfirm(); overlay.remove(); };

    const onKeyDown = (e) => {
      if (e.key === "Escape") { overlay.remove(); document.removeEventListener("keydown", onKeyDown); }
    };
    document.addEventListener("keydown", onKeyDown);

    parentEl.appendChild(overlay);
  }

  // ── Edit mode ──────────────────────────────────────────────────────────────

  function exitEditMode() {
    delete elements.ruleForm.dataset.editingRuleId;
    elements.ruleSubmitBtn.innerHTML = '<i class="fas fa-save"></i> Save Rule';
    elements.editModeIndicator.classList.add("hidden");
    elements.ruleFormTitle.innerHTML = '<i class="fas fa-plus-circle"></i> <span>Add Rule</span>';
    document.querySelectorAll(".rule-item.editing").forEach(el => el.classList.remove("editing"));
  }

  // ── Mode fields ────────────────────────────────────────────────────────────

  function updateModeFields() {
    const isRegex = elements.ruleMode.value === "regex";
    elements.ruleFlagsField.classList.toggle("hidden", !isRegex);
    if (!isRegex) {
      elements.ruleFlags.value = "";
    } else if (!elements.ruleFlags.value.trim()) {
      elements.ruleFlags.value = "g";
    }
  }

  function collectValidationErrors(errors) {
    return Object.values(errors || {}).filter(Boolean).join(" ");
  }

  // ── Enable / Disable site ──────────────────────────────────────────────────

  function onEnableCurrentSite() {
    if (!state.currentDomain) return;
    // Fill domain and scroll to form — permission is requested when saving the rule
    elements.ruleDomain.value = state.currentDomain;
    requestAnimationFrame(() => {
      elements.ruleForm.scrollIntoView({ behavior: "smooth", block: "start" });
      elements.ruleFindValue.focus();
    });
  }

  async function onDisableSite() {
    if (!state.currentDomain) return;

    const heroCard = elements.contextHero.querySelector(".hero-card");
    const rulesForDomain = state.rules.filter(r => r.scope?.domainPattern === state.currentDomain);
    const label = rulesForDomain.length
      ? `Remove ${rulesForDomain.length} rule${rulesForDomain.length > 1 ? "s" : ""} for ${state.currentDomain}?`
      : `Disable ${state.currentDomain}?`;

    showConfirmOverlay(heroCard, label, state.currentDomain, async () => {
      clearMessages();
      for (const rule of rulesForDomain) {
        await CCStorage.deleteRule(rule.id);
      }
      await removePermissionForDomain(state.currentDomain);
      state.scanCache = null;
      await refreshState();
      await requestRegistrationSync();
      setMessage(elements.heroMessage, "Site disabled.", "success");
    });
  }

  // ── Bulk toggle ────────────────────────────────────────────────────────────

  async function onToggleAll() {
    if (!state.rules.length) return;
    const allEnabled = state.rules.every(r => r.enabled);
    const updatedRules = state.rules.map(r => ({ ...r, enabled: !allEnabled }));
    const result = await CCStorage.setRules(updatedRules);
    if (!result.ok) {
      setMessage(elements.ruleMessage, "Failed to update rules.", "error");
      return;
    }
    await refreshState();
    await requestRegistrationSync();
  }

  // ── Delete rule (with permission cleanup) ──────────────────────────────────

  async function deleteRuleAndCleanup(ruleId) {
    const rule = state.rules.find(r => r.id === ruleId);
    const domain = rule?.scope?.domainPattern;
    const isLastForDomain = domain &&
      state.rules.filter(r => r.id !== ruleId && r.scope?.domainPattern === domain).length === 0;

    const result = await CCStorage.deleteRule(ruleId);
    if (!result.ok) {
      setMessage(elements.ruleMessage, result.error || "Unable to delete rule.", "error");
      return;
    }

    if (isLastForDomain) {
      await removePermissionForDomain(domain);
    }

    await refreshState();
    await requestRegistrationSync();
    setMessage(elements.ruleMessage, "Rule deleted.", "success");
  }

  // ── Rule form submit ───────────────────────────────────────────────────────

  async function onRuleFormSubmit(event) {
    event.preventDefault();
    clearMessages();

    try {
      const rawDomain = elements.ruleDomain.value?.trim();
      const domainPattern = CCRules.normalizeDomainPattern(rawDomain);

      if (!domainPattern) {
        setMessage(elements.ruleMessage, "Enter a valid domain (e.g. example.com).", "error");
        return;
      }

      const ruleInput = {
        scope: { domainPattern, routePattern: "" },
        targetSelector: "*",
        find: {
          mode: elements.ruleMode.value,
          value: elements.ruleFindValue.value,
          flags: elements.ruleFlags.value
        },
        replace: { value: elements.ruleReplaceValue.value },
        enabled: elements.ruleEnabled.checked
      };

      const validation = CCRules.validateRule(ruleInput, { requireAll: true });
      if (!validation.valid) {
        setMessage(elements.ruleMessage, collectValidationErrors(validation.errors), "error");
        return;
      }

      // Request Chrome host permission for the domain (prompts user if needed)
      const permissionResult = await ensurePermissionForDomain(domainPattern);
      if (!permissionResult.ok) {
        setMessage(elements.ruleMessage, permissionResult.error || "Permission required.", "error");
        return;
      }

      const editingRuleId = elements.ruleForm.dataset.editingRuleId;
      let result;

      if (editingRuleId) {
        result = await CCStorage.updateRule({ ...validation.normalized, id: editingRuleId });
      } else {
        result = await CCStorage.addRule(validation.normalized);
      }

      if (!result.ok) {
        setMessage(elements.ruleMessage, collectValidationErrors(result.errors) || result.error || "Unable to save rule.", "error");
        return;
      }

      exitEditMode();
      elements.ruleForm.reset();
      elements.ruleDomain.value = state.currentDomain || domainPattern;
      elements.ruleMode.value = "unicode";
      elements.ruleEnabled.checked = true;
      elements.findPreview.classList.add("hidden");
      updateModeFields();

      await refreshState();
      await requestRegistrationSync();

      // Trigger a fresh scan if this is for the current site
      if (domainPattern === state.currentDomain) {
        state.scanCache = null;
        void runSmartScan();
      }

      setMessage(elements.ruleMessage, editingRuleId ? "Rule updated!" : "Rule created!", "success");
    } catch (error) {
      setMessage(elements.ruleMessage, error?.message || "Unable to save rule.", "error");
    }
  }

  // ── Rules list actions ─────────────────────────────────────────────────────

  function onRulesAction(event) {
    const btn = event.target.closest("[data-action]");
    if (!btn) return;

    const action = btn.dataset.action;
    const value = btn.dataset.value;
    const itemEl = btn.closest(".rule-item");
    if (!action || !value) return;

    clearMessages();

    if (action === "delete-rule") {
      if (!itemEl) return;
      const rule = state.rules.find(r => r.id === value);
      const findText = rule ? CCRules.escapeControlCharsForDisplay(rule.find.value, 20) : "this rule";

      showConfirmOverlay(itemEl, "Delete this rule?", findText, () => {
        void deleteRuleAndCleanup(value);
      });
    } else if (action === "edit-rule") {
      const rule = state.rules.find(r => r.id === value);
      if (!rule) {
        setMessage(elements.ruleMessage, "Rule not found.", "error");
        return;
      }

      document.querySelectorAll(".rule-item.editing").forEach(el => el.classList.remove("editing"));
      if (itemEl) itemEl.classList.add("editing");

      elements.ruleDomain.value = rule.scope.domainPattern;
      elements.ruleFindValue.value = rule.find.value;
      elements.ruleReplaceValue.value = rule.replace.value;
      elements.ruleMode.value = rule.find.mode;
      elements.ruleFlags.value = rule.find.flags || "";
      elements.ruleEnabled.checked = Boolean(rule.enabled);
      updateModeFields();
      elements.ruleFindValue.dispatchEvent(new Event("input"));

      elements.ruleSubmitBtn.innerHTML = '<i class="fas fa-check"></i> Update Rule';
      elements.editModeIndicator.classList.remove("hidden");
      elements.ruleFormTitle.innerHTML = '<i class="fas fa-pen-to-square"></i> <span>Edit Rule</span>';
      elements.ruleForm.dataset.editingRuleId = value;

      requestAnimationFrame(() => {
        elements.ruleForm.scrollIntoView({ behavior: "smooth", block: "start" });
        elements.ruleFindValue.focus();
      });
    } else if (action === "toggle-rule") {
      const checkbox = btn;
      const isChecked = checkbox.checked;
      (async () => {
        const result = await CCStorage.setRuleEnabled(value, isChecked);
        if (!result.ok) {
          setMessage(elements.ruleMessage, result.error || "Unable to update rule.", "error");
          await refreshState();
        } else {
          updateToggleAllBtn();
        }
      })();
    }
  }

  // ── Initialize ─────────────────────────────────────────────────────────────

  async function initialize() {
    await CCStorage.initializeStorage();
    await refreshState();
    updateModeFields();

    // Pre-fill domain from current tab
    if (state.currentDomain) {
      elements.ruleDomain.value = state.currentDomain;
    }

    // Run scan once if site is already active (content script already injected)
    if (isCurrentSiteActive()) {
      void runSmartScan();
    }

    // Event listeners
    elements.ruleForm.addEventListener("submit", onRuleFormSubmit);
    elements.rulesContainer.addEventListener("click", onRulesAction);
    elements.rulesContainer.addEventListener("change", onRulesAction);
    elements.ruleMode.addEventListener("change", updateModeFields);
    elements.enableCurrentSiteBtn.addEventListener("click", onEnableCurrentSite);
    elements.disableSiteBtn.addEventListener("click", onDisableSite);
    elements.toggleAllBtn.addEventListener("click", onToggleAll);

    // Cancel edit mode
    elements.cancelEditBtn.addEventListener("click", () => {
      exitEditMode();
      elements.ruleForm.reset();
      elements.ruleDomain.value = state.currentDomain || "";
      elements.findPreview.classList.add("hidden");
      updateModeFields();
      clearMessages();
    });

    // Live preview + auto-mode detection for Find field
    elements.ruleFindValue.addEventListener("input", () => {
      const raw = elements.ruleFindValue.value;
      if (!raw) {
        elements.findPreview.classList.add("hidden");
        return;
      }
      if (/[\u0000-\u001f\u007f]/u.test(raw) && elements.ruleMode.value !== "plain") {
        elements.ruleMode.value = "plain";
        updateModeFields();
      }
      const escaped = CCRules.escapeControlCharsForDisplay(raw);
      if (escaped !== raw) {
        elements.findPreview.textContent = escaped;
        elements.findPreview.classList.remove("hidden");
      } else {
        elements.findPreview.classList.add("hidden");
      }
    });
  }

  void initialize().catch((error) => {
    console.error("[CCR] Initialization error:", error);
    setMessage(elements.ruleMessage, "Failed to initialize.", "error");
  });
})();
