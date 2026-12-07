(() => {
  const MODE_HINTS = {
    unicode: "Use escape codes like \\x01, \\u200B, \\n, \\t.",
    plain: "Matches the exact text you paste or type.",
    regex: "JavaScript regex pattern (e.g. [\\x00-\\x1F])."
  };

  const elements = {
    backBtn: document.getElementById("backBtn"),
    headerTitle: document.getElementById("headerTitle"),
    headerNewRuleBtn: document.getElementById("headerNewRuleBtn"),

    rulesView: document.getElementById("rulesView"),
    formView: document.getElementById("formView"),

    unsupportedNotice: document.getElementById("unsupportedNotice"),
    siteCard: document.getElementById("siteCard"),
    siteDomain: document.getElementById("siteDomain"),
    siteStatus: document.getElementById("siteStatus"),
    scanBtn: document.getElementById("scanBtn"),
    toggleSiteBtn: document.getElementById("toggleSiteBtn"),
    quickCleanBtn: document.getElementById("quickCleanBtn"),
    permissionBanner: document.getElementById("permissionBanner"),
    grantPermissionBtn: document.getElementById("grantPermissionBtn"),
    scanResults: document.getElementById("scanResults"),
    scanCountText: document.getElementById("scanCountText"),
    foundCharsList: document.getElementById("foundCharsList"),
    siteMessage: document.getElementById("siteMessage"),

    rulesToolbar: document.getElementById("rulesToolbar"),
    filterGroup: document.getElementById("filterGroup"),
    filterSiteBtn: document.getElementById("filterSiteBtn"),
    filterAllBtn: document.getElementById("filterAllBtn"),
    siteRuleCount: document.getElementById("siteRuleCount"),
    allRuleCount: document.getElementById("allRuleCount"),
    toggleAllBtn: document.getElementById("toggleAllBtn"),
    searchWrap: document.getElementById("searchWrap"),
    rulesSearch: document.getElementById("rulesSearch"),
    rulesMessage: document.getElementById("rulesMessage"),
    rulesContainer: document.getElementById("rulesContainer"),

    ruleForm: document.getElementById("ruleForm"),
    ruleDomain: document.getElementById("ruleDomain"),
    domainError: document.getElementById("domainError"),
    modeRadios: Array.from(document.querySelectorAll('input[name="ruleMode"]')),
    modeHint: document.getElementById("modeHint"),
    ruleFindValue: document.getElementById("ruleFindValue"),
    findPreview: document.getElementById("findPreview"),
    findError: document.getElementById("findError"),
    ruleFlagsField: document.getElementById("ruleFlagsField"),
    ruleFlags: document.getElementById("ruleFlags"),
    flagsError: document.getElementById("flagsError"),
    ruleReplaceValue: document.getElementById("ruleReplaceValue"),
    replaceError: document.getElementById("replaceError"),
    advancedDetails: document.getElementById("advancedDetails"),
    ruleRoutePattern: document.getElementById("ruleRoutePattern"),
    ruleTargetSelector: document.getElementById("ruleTargetSelector"),
    selectorError: document.getElementById("selectorError"),
    ruleEnabled: document.getElementById("ruleEnabled"),
    cancelFormBtn: document.getElementById("cancelFormBtn"),
    ruleSubmitBtn: document.getElementById("ruleSubmitBtn"),
    ruleMessage: document.getElementById("ruleMessage")
  };

  const state = {
    rules: [],
    currentTab: null,
    currentDomain: "",
    isSupportedPage: false,
    hasSitePermission: false,
    view: "rules", // "rules" | "form"
    ruleFilter: "site",
    searchQuery: "",
    editingRuleId: null,
    scanCache: null,
    activeConfirmCleanup: null
  };

  function createSvgIcon(type) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "13");
    svg.setAttribute("height", "13");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const addPath = (d) => {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    };

    if (type === "edit") {
      addPath("M12 20h9");
      addPath("M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z");
    } else if (type === "trash") {
      addPath("M3 6h18");
      addPath("M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6");
      addPath("M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2");
    }

    return svg;
  }

  function originPatternsForDomain(rawDomainPattern) {
    const domainPattern = CCRules.normalizeDomainPattern(rawDomainPattern);
    if (!domainPattern) return [];
    return [`https://${domainPattern}/*`, `http://${domainPattern}/*`];
  }

  function containsOriginsPermission(origins) {
    return new Promise((resolve) => {
      try {
        chrome.permissions.contains({ origins }, (result) => {
          if (chrome.runtime.lastError) {
            resolve(false);
            return;
          }
          resolve(Boolean(result));
        });
      } catch (_e) {
        resolve(false);
      }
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

  async function ensurePermissionForDomain(domainPattern) {
    const origins = originPatternsForDomain(domainPattern);
    if (!origins.length) return { ok: false, error: "Enter a valid domain." };
    if (await containsOriginsPermission(origins)) return { ok: true, error: "" };
    const result = await requestOriginsPermission(origins);
    return result.ok
      ? { ok: true, error: "" }
      : { ok: false, error: result.error || "Site permission denied." };
  }

  async function requestRegistrationSync() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "ccr-sync-registration" }, (res) => {
          if (chrome.runtime.lastError) {
            resolve(undefined);
            return;
          }
          resolve(res);
        });
      } catch (_e) {
        resolve(undefined);
      }
    });
  }

  function showView(viewName, titleText) {
    state.view = viewName;
    const isForm = viewName === "form";
    elements.rulesView.classList.toggle("hidden", isForm);
    elements.formView.classList.toggle("hidden", !isForm);
    elements.backBtn.classList.toggle("hidden", !isForm);
    elements.headerNewRuleBtn.classList.toggle("hidden", isForm);
    elements.headerTitle.textContent = titleText || (isForm ? "Add rule" : "CharRules");
  }

  function setMessage(el, text, type = "") {
    if (!el) return;
    el.textContent = text || "";
    el.classList.remove("error", "success");
    if (text && type) el.classList.add(type);
  }

  function clearFieldErrors() {
    const pairs = [
      [elements.ruleDomain, elements.domainError],
      [elements.ruleFindValue, elements.findError],
      [elements.ruleFlags, elements.flagsError],
      [elements.ruleReplaceValue, elements.replaceError],
      [elements.ruleTargetSelector, elements.selectorError]
    ];
    for (const [input, errEl] of pairs) {
      input?.removeAttribute("aria-invalid");
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
    }
  }

  function showFieldErrors(errors) {
    clearFieldErrors();
    const mapping = [
      ["domainPattern", elements.ruleDomain, elements.domainError],
      ["findValue", elements.ruleFindValue, elements.findError],
      ["findFlags", elements.ruleFlags, elements.flagsError],
      ["replaceValue", elements.ruleReplaceValue, elements.replaceError],
      ["targetSelector", elements.ruleTargetSelector, elements.selectorError]
    ];

    let firstInvalid = null;
    for (const [key, input, errEl] of mapping) {
      const msg = errors?.[key];
      if (!msg) continue;
      if (input) {
        input.setAttribute("aria-invalid", "true");
        if (!firstInvalid) firstInvalid = input;
      }
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.remove("hidden");
      }
    }

    if (errors?.targetSelector) {
      elements.advancedDetails.open = true;
    }

    firstInvalid?.focus?.();
  }

  function getSelectedMode() {
    const checked = elements.modeRadios.find((r) => r.checked);
    return checked ? checked.value : "unicode";
  }

  function setSelectedMode(mode) {
    const normalized = CCRules.normalizeFindMode(mode);
    for (const r of elements.modeRadios) {
      r.checked = r.value === normalized;
    }
    updateModeFields();
  }

  function formatRuleFindLabel(rule) {
    if (rule.find.mode === "unicode") {
      try {
        const decoded = CCRules.decodeEscapedText(rule.find.value);
        if (decoded.length === 1) {
          const info = CCRules.describeCharacter(decoded);
          if (info) return info.label;
        }
      } catch (_e) {
        // Fallback below
      }
      return rule.find.value;
    }

    if (rule.find.mode === "plain") {
      if (rule.find.value.length === 1) {
        const info = CCRules.describeCharacter(rule.find.value);
        if (info) return info.label;
      }
      if (rule.find.value === " ") return "(space)";
      return CCRules.escapeControlCharsForDisplay(rule.find.value, 40);
    }

    return `/${rule.find.value}/${rule.find.flags || ""}`;
  }

  function formatRuleReplaceLabel(rule) {
    const val = rule.replace?.value ?? "";
    if (val === "") return "(remove)";
    if (val === " ") return "(space)";
    if (rule.find.mode === "unicode") {
      try {
        const decoded = CCRules.decodeEscapedText(val);
        if (decoded === " ") return "(space)";
        if (decoded === "\n") return "(newline)";
        if (decoded === "\t") return "(tab)";
      } catch (_e) {
        // Fallback below
      }
    }
    return CCRules.escapeControlCharsForDisplay(val, 30);
  }

  function getModeLabel(mode) {
    if (mode === "unicode") return "Escape";
    if (mode === "regex") return "Regex";
    return "Exact";
  }

  function updateModeFields() {
    const mode = getSelectedMode();
    const isRegex = mode === "regex";
    elements.ruleFlagsField.classList.toggle("hidden", !isRegex);

    if (!isRegex) {
      elements.ruleFlags.value = "";
    } else if (!elements.ruleFlags.value.trim()) {
      elements.ruleFlags.value = "g";
    }

    elements.modeHint.textContent = MODE_HINTS[mode] || "";
    elements.ruleFindValue.placeholder =
      mode === "unicode"
        ? "\\x01 or \\u200B"
        : mode === "regex"
          ? "[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]"
          : "Paste or type exact text";

    updateFindPreview();
  }

  function updateFindPreview() {
    const mode = getSelectedMode();
    const val = elements.ruleFindValue.value;

    if (!val) {
      elements.findPreview.classList.add("hidden");
      elements.findPreview.textContent = "";
      return;
    }

    if (mode === "unicode") {
      try {
        const decoded = CCRules.decodeEscapedText(val);
        if (decoded.length === 1) {
          const info = CCRules.describeCharacter(decoded);
          elements.findPreview.textContent = info
            ? `${info.name} (${info.escape})`
            : CCRules.escapeControlCharsForDisplay(decoded);
        } else {
          elements.findPreview.textContent = `Matches: ${CCRules.escapeControlCharsForDisplay(decoded)}`;
        }
        elements.findPreview.classList.remove("hidden");
      } catch (err) {
        elements.findPreview.textContent = err.message;
        elements.findPreview.classList.remove("hidden");
      }
      return;
    }

    if (mode === "plain") {
      const info = val.length === 1 ? CCRules.describeCharacter(val) : null;
      const escaped = CCRules.escapeControlCharsForDisplay(val);
      if (info) {
        elements.findPreview.textContent = `${info.name} (${info.escape})`;
        elements.findPreview.classList.remove("hidden");
      } else if (escaped !== val) {
        elements.findPreview.textContent = escaped;
        elements.findPreview.classList.remove("hidden");
      } else {
        elements.findPreview.classList.add("hidden");
      }
      return;
    }

    elements.findPreview.classList.add("hidden");
  }

  async function runSmartScan(force = false) {
    if (!state.currentTab?.id || !state.isSupportedPage || !state.hasSitePermission) {
      elements.scanResults.classList.add("hidden");
      return;
    }

    if (!force && state.scanCache?.tabId === state.currentTab.id) {
      renderScanResults(state.scanCache.found, state.scanCache.counts);
      return;
    }

    try {
      const response = await chrome.tabs.sendMessage(state.currentTab.id, { type: "ccr-scan-page" });
      const found = response?.ok && Array.isArray(response.found) ? response.found : [];
      const counts = response?.counts || {};
      state.scanCache = { tabId: state.currentTab.id, found, counts };
      renderScanResults(found, counts);
    } catch (_error) {
      elements.scanResults.classList.add("hidden");
    }
  }

  function renderScanResults(found, counts = {}) {
    elements.foundCharsList.innerHTML = "";
    if (!found.length) {
      elements.scanResults.classList.add("hidden");
      return;
    }

    elements.scanCountText.textContent = `Detected on page (click to create rule):`;

    for (const char of found) {
      const info = CCRules.describeCharacter(char);
      const escapeCode = info ? info.escape : CCRules.escapeControlCharsForDisplay(char);
      const label = info ? info.label : escapeCode;
      const count = counts[char];

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "char-chip";
      btn.textContent = count > 1 ? `${label} ×${count}` : label;
      btn.title = info ? `${info.name} — click to create a rule` : "Click to create a rule";
      btn.addEventListener("click", () => {
        openFormForCreate({ find: escapeCode, mode: "unicode" });
      });
      elements.foundCharsList.appendChild(btn);
    }

    elements.scanResults.classList.remove("hidden");
  }

  function getRulesForCurrentSite() {
    if (!state.currentDomain) return [];
    return state.rules.filter((r) => CCRules.domainMatches(state.currentDomain, r.scope?.domainPattern));
  }

  async function updateCurrentTabState() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      state.currentTab = tab || null;

      let parsed = null;
      if (tab?.url) {
        try {
          parsed = new URL(tab.url);
        } catch (_e) {
          parsed = null;
        }
      }

      const isHttp = parsed && (parsed.protocol === "http:" || parsed.protocol === "https:");
      const normalized = isHttp ? CCRules.normalizeDomainPattern(parsed.hostname) : "";

      if (!isHttp || !normalized) {
        state.isSupportedPage = false;
        state.currentDomain = "";
        state.hasSitePermission = false;
        elements.unsupportedNotice.classList.remove("hidden");
        elements.siteCard.classList.add("hidden");
        return;
      }

      state.isSupportedPage = true;
      state.currentDomain = normalized;
      elements.unsupportedNotice.classList.add("hidden");
      elements.siteCard.classList.remove("hidden");
      elements.siteDomain.textContent = normalized;

      const exactOrigin = `${parsed.protocol}//${parsed.hostname}/*`;
      state.hasSitePermission = await containsOriginsPermission([exactOrigin]);

      const siteRules = getRulesForCurrentSite();
      const enabledCount = siteRules.filter((r) => r.enabled).length;

      if (!siteRules.length) {
        elements.siteStatus.textContent = "No rules for this site";
        elements.quickCleanBtn.classList.remove("hidden");
        elements.toggleSiteBtn.classList.add("hidden");
        elements.permissionBanner.classList.add("hidden");
        elements.scanBtn.classList.toggle("hidden", !state.hasSitePermission);
      } else if (!state.hasSitePermission) {
        elements.siteStatus.textContent = `${siteRules.length} rule${siteRules.length > 1 ? "s" : ""} · permission needed`;
        elements.quickCleanBtn.classList.add("hidden");
        elements.toggleSiteBtn.classList.add("hidden");
        elements.permissionBanner.classList.remove("hidden");
        elements.scanBtn.classList.add("hidden");
      } else if (enabledCount > 0) {
        elements.siteStatus.textContent = `Active · ${enabledCount} rule${enabledCount > 1 ? "s" : ""}`;
        elements.quickCleanBtn.classList.add("hidden");
        elements.permissionBanner.classList.add("hidden");
        elements.toggleSiteBtn.textContent = "Pause";
        elements.toggleSiteBtn.classList.remove("hidden");
        elements.scanBtn.classList.remove("hidden");
      } else {
        elements.siteStatus.textContent = `Paused · ${siteRules.length} rule${siteRules.length > 1 ? "s" : ""}`;
        elements.quickCleanBtn.classList.add("hidden");
        elements.permissionBanner.classList.add("hidden");
        elements.toggleSiteBtn.textContent = "Resume";
        elements.toggleSiteBtn.classList.remove("hidden");
        elements.scanBtn.classList.remove("hidden");
      }

      if (state.hasSitePermission) {
        void runSmartScan();
      } else {
        elements.scanResults.classList.add("hidden");
      }
    } catch (error) {
      console.error("[CCR] Error updating tab state:", error);
    }
  }

  function getFilteredRules() {
    let list = state.ruleFilter === "site" && state.isSupportedPage
      ? getRulesForCurrentSite()
      : state.rules;

    const query = state.searchQuery.trim().toLowerCase();
    if (query) {
      list = list.filter((rule) => {
        const domain = (rule.scope?.domainPattern || "").toLowerCase();
        const find = (rule.find?.value || "").toLowerCase();
        const replace = (rule.replace?.value || "").toLowerCase();
        return domain.includes(query) || find.includes(query) || replace.includes(query);
      });
    }

    return list;
  }

  function updateToolbar(filtered) {
    const siteCount = getRulesForCurrentSite().length;
    const totalCount = state.rules.length;

    elements.siteRuleCount.textContent = String(siteCount);
    elements.allRuleCount.textContent = String(totalCount);

    if (!state.isSupportedPage && state.ruleFilter === "site") {
      state.ruleFilter = "all";
    }

    const showFilter = state.isSupportedPage && totalCount > siteCount;
    const showToolbar = totalCount > 0 && (showFilter || filtered.length > 1);
    elements.rulesToolbar.classList.toggle("hidden", !showToolbar);
    elements.filterGroup.classList.toggle("hidden", !showFilter);

    elements.filterSiteBtn.classList.toggle("active", state.ruleFilter === "site");
    elements.filterAllBtn.classList.toggle("active", state.ruleFilter === "all");

    const showToggleAll = filtered.length > 1;
    elements.toggleAllBtn.classList.toggle("hidden", !showToggleAll);
    if (showToggleAll) {
      const allEnabled = filtered.every((r) => r.enabled);
      elements.toggleAllBtn.textContent = allEnabled ? "Pause all" : "Resume all";
    }

    elements.searchWrap.classList.toggle("hidden", totalCount <= 5);
  }

  function renderRules() {
    if (state.activeConfirmCleanup) {
      state.activeConfirmCleanup();
      state.activeConfirmCleanup = null;
    }

    const filtered = getFilteredRules();
    updateToolbar(filtered);
    elements.rulesContainer.innerHTML = "";

    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const p = document.createElement("p");
      if (!state.rules.length) {
        p.textContent = "No rules yet.";
      } else if (state.ruleFilter === "site") {
        p.textContent = `No rules for ${state.currentDomain}.`;
      } else {
        p.textContent = "No matching rules.";
      }
      empty.appendChild(p);

      if (state.ruleFilter === "site" && state.rules.length > 0) {
        const viewAll = document.createElement("button");
        viewAll.type = "button";
        viewAll.className = "btn btn-ghost btn-sm";
        viewAll.textContent = `Show all (${state.rules.length})`;
        viewAll.addEventListener("click", () => {
          state.ruleFilter = "all";
          renderRules();
        });
        empty.appendChild(viewAll);
      } else if (!state.rules.length) {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn btn-primary btn-sm";
        addBtn.textContent = "Create first rule";
        addBtn.addEventListener("click", () => openFormForCreate());
        empty.appendChild(addBtn);
      }

      elements.rulesContainer.appendChild(empty);
      return;
    }

    const grouped = CCRules.groupRulesByDomain(filtered);

    for (const group of grouped) {
      const groupDiv = document.createElement("div");
      groupDiv.className = "rules-group";

      if (state.ruleFilter === "all" || grouped.length > 1 || group.domainPattern !== state.currentDomain) {
        const label = document.createElement("div");
        label.className = "group-label";
        label.textContent = group.domainPattern;
        groupDiv.appendChild(label);
      }

      for (const rule of group.rules) {
        const item = document.createElement("div");
        item.className = "rule-item";
        if (!rule.enabled) item.classList.add("disabled");

        const top = document.createElement("div");
        top.className = "rule-top";

        const preview = document.createElement("div");
        preview.className = "rule-preview";
        const findLabel = formatRuleFindLabel(rule);
        const replaceLabel = formatRuleReplaceLabel(rule);
        preview.textContent = `${findLabel} → ${replaceLabel}`;
        preview.title = preview.textContent;

        const modeTag = document.createElement("span");
        modeTag.className = "rule-mode";
        modeTag.textContent = getModeLabel(rule.find.mode);

        top.append(preview, modeTag);
        item.appendChild(top);

        if (rule.scope?.routePattern || (rule.targetSelector && rule.targetSelector !== "*")) {
          const meta = document.createElement("div");
          meta.className = "rule-meta";
          const parts = [];
          if (rule.scope?.routePattern) parts.push(`Path: ${rule.scope.routePattern}`);
          if (rule.targetSelector && rule.targetSelector !== "*") parts.push(`Selector: ${rule.targetSelector}`);
          meta.textContent = parts.join(" · ");
          item.appendChild(meta);
        }

        const bottom = document.createElement("div");
        bottom.className = "rule-bottom";

        const toggle = document.createElement("label");
        toggle.className = "toggle";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(rule.enabled);
        checkbox.dataset.action = "toggle-rule";
        checkbox.dataset.value = rule.id;
        checkbox.setAttribute("aria-label", `Enable ${findLabel} on ${group.domainPattern}`);

        const slider = document.createElement("span");
        slider.className = "toggle-slider";

        const stateText = document.createElement("span");
        stateText.textContent = rule.enabled ? "Active" : "Paused";

        toggle.append(checkbox, slider, stateText);

        const btns = document.createElement("div");
        btns.className = "rule-buttons";

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "icon-btn";
        editBtn.appendChild(createSvgIcon("edit"));
        editBtn.dataset.action = "edit-rule";
        editBtn.dataset.value = rule.id;
        editBtn.setAttribute("aria-label", `Edit rule ${findLabel}`);
        editBtn.title = "Edit";

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "icon-btn danger";
        deleteBtn.appendChild(createSvgIcon("trash"));
        deleteBtn.dataset.action = "delete-rule";
        deleteBtn.dataset.value = rule.id;
        deleteBtn.setAttribute("aria-label", `Delete rule ${findLabel}`);
        deleteBtn.title = "Delete";

        btns.append(editBtn, deleteBtn);
        bottom.append(toggle, btns);
        item.appendChild(bottom);

        groupDiv.appendChild(item);
      }

      elements.rulesContainer.appendChild(groupDiv);
    }
  }

  function showInlineDeleteConfirm(itemEl, label, onConfirm) {
    if (state.activeConfirmCleanup) {
      state.activeConfirmCleanup();
    }

    const bar = document.createElement("div");
    bar.className = "confirm-bar";
    bar.setAttribute("role", "alertdialog");
    bar.setAttribute("aria-label", `Confirm deleting ${label}`);

    const text = document.createElement("span");
    text.className = "confirm-bar-text";
    text.textContent = `Delete ${label}?`;

    const actions = document.createElement("div");
    actions.className = "confirm-bar-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-ghost btn-sm";
    cancelBtn.textContent = "Cancel";

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "btn btn-danger btn-sm";
    confirmBtn.textContent = "Delete";

    const cleanup = () => {
      bar.remove();
      document.removeEventListener("keydown", onKeyDown);
      if (state.activeConfirmCleanup === cleanup) {
        state.activeConfirmCleanup = null;
      }
    };

    const onKeyDown = (e) => {
      if (e.key === "Escape") cleanup();
    };

    cancelBtn.addEventListener("click", cleanup);
    confirmBtn.addEventListener("click", () => {
      cleanup();
      onConfirm();
    });

    document.addEventListener("keydown", onKeyDown);
    state.activeConfirmCleanup = cleanup;

    actions.append(cancelBtn, confirmBtn);
    bar.append(text, actions);
    itemEl.appendChild(bar);
    cancelBtn.focus();
  }

  async function refreshState() {
    const latest = await CCStorage.getState();
    state.rules = latest.rules;
    await updateCurrentTabState();
    renderRules();
  }

  function openFormForCreate(prefill = {}) {
    state.editingRuleId = null;
    delete elements.ruleForm.dataset.editingRuleId;
    clearFieldErrors();
    setMessage(elements.ruleMessage, "");
    elements.ruleForm.reset();

    elements.ruleDomain.value = prefill.domain || state.currentDomain || "";
    setSelectedMode(prefill.mode || "unicode");
    elements.ruleFindValue.value = prefill.find || "";
    elements.ruleReplaceValue.value = prefill.replace || "";
    elements.ruleRoutePattern.value = "";
    elements.ruleTargetSelector.value = "";
    elements.advancedDetails.open = false;
    elements.ruleEnabled.checked = true;
    elements.ruleSubmitBtn.textContent = "Save";

    updateFindPreview();
    showView("form", "Add rule");

    if (prefill.find) {
      elements.ruleReplaceValue.focus();
    } else if (elements.ruleDomain.value) {
      elements.ruleFindValue.focus();
    } else {
      elements.ruleDomain.focus();
    }
  }

  function openFormForEdit(rule) {
    state.editingRuleId = rule.id;
    elements.ruleForm.dataset.editingRuleId = rule.id;
    clearFieldErrors();
    setMessage(elements.ruleMessage, "");

    elements.ruleDomain.value = rule.scope.domainPattern;
    setSelectedMode(rule.find.mode);
    elements.ruleFindValue.value = rule.find.value;
    elements.ruleFlags.value = rule.find.mode === "regex" ? rule.find.flags || "g" : "";
    elements.ruleReplaceValue.value = rule.replace.value;
    elements.ruleRoutePattern.value = rule.scope.routePattern || "";
    elements.ruleTargetSelector.value = rule.targetSelector && rule.targetSelector !== "*" ? rule.targetSelector : "";
    elements.advancedDetails.open = Boolean(rule.scope.routePattern || (rule.targetSelector && rule.targetSelector !== "*"));
    elements.ruleEnabled.checked = Boolean(rule.enabled);
    elements.ruleSubmitBtn.textContent = "Update";

    updateFindPreview();
    showView("form", "Edit rule");
    elements.ruleFindValue.focus();
  }

  async function onRuleFormSubmit(event) {
    event.preventDefault();
    clearFieldErrors();
    setMessage(elements.ruleMessage, "");

    const rawDomain = elements.ruleDomain.value?.trim();
    const domainPattern = CCRules.normalizeDomainPattern(rawDomain);
    const mode = getSelectedMode();
    const editingRuleId = elements.ruleForm.dataset.editingRuleId || null;

    const ruleInput = {
      id: editingRuleId || CCRules.generateId(),
      scope: {
        domainPattern,
        routePattern: elements.ruleRoutePattern.value?.trim() || ""
      },
      targetSelector: elements.ruleTargetSelector.value?.trim() || "*",
      find: {
        mode,
        value: elements.ruleFindValue.value,
        flags: mode === "regex" ? elements.ruleFlags.value : ""
      },
      replace: { value: elements.ruleReplaceValue.value },
      enabled: elements.ruleEnabled.checked
    };

    const validation = CCRules.validateRule(ruleInput, { requireAll: true });
    if (!validation.valid) {
      showFieldErrors(validation.errors);
      return;
    }

    const origins = originPatternsForDomain(domainPattern);
    const alreadyPermitted = await containsOriginsPermission(origins);

    if (!alreadyPermitted) {
      await CCStorage.setPendingSubmission({
        rule: { ...validation.normalized, id: ruleInput.id },
        editingRuleId,
        origins
      });

      const permissionResult = await ensurePermissionForDomain(domainPattern);
      if (!permissionResult.ok) {
        await CCStorage.clearPendingSubmission();
        setMessage(elements.ruleMessage, permissionResult.error, "error");
        return;
      }
    }

    await CCStorage.clearPendingSubmission();

    const result = editingRuleId
      ? await CCStorage.updateRule({ ...validation.normalized, id: editingRuleId })
      : await CCStorage.addRule({ ...validation.normalized, id: ruleInput.id });

    if (!result.ok) {
      if (result.errors) showFieldErrors(result.errors);
      setMessage(elements.ruleMessage, result.error || "Unable to save rule.", "error");
      return;
    }

    await refreshState();
    await requestRegistrationSync();

    if (domainPattern && CCRules.domainMatches(state.currentDomain, domainPattern)) {
      state.scanCache = null;
      void runSmartScan(true);
    }

    showView("rules", "CharRules");
    setMessage(elements.rulesMessage, editingRuleId ? "Rule updated." : "Rule saved.", "success");
  }

  async function onQuickCleanSite() {
    if (!state.currentDomain) return;
    setMessage(elements.siteMessage, "");

    const rule = CCRules.createRule({
      scope: { domainPattern: state.currentDomain, routePattern: "" },
      targetSelector: "*",
      find: { mode: "regex", value: "[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]", flags: "g" },
      replace: { value: "" },
      enabled: true
    });

    const origins = originPatternsForDomain(state.currentDomain);
    if (!(await containsOriginsPermission(origins))) {
      await CCStorage.setPendingSubmission({ rule, editingRuleId: null, origins });
      const perm = await ensurePermissionForDomain(state.currentDomain);
      if (!perm.ok) {
        await CCStorage.clearPendingSubmission();
        setMessage(elements.siteMessage, perm.error, "error");
        return;
      }
    }

    await CCStorage.clearPendingSubmission();
    const res = await CCStorage.addRule(rule);
    if (!res.ok) {
      setMessage(elements.siteMessage, res.error || "Failed to add rule.", "error");
      return;
    }

    await refreshState();
    await requestRegistrationSync();
    state.scanCache = null;
    void runSmartScan(true);
    setMessage(elements.siteMessage, `Added control-character cleaner for ${state.currentDomain}.`, "success");
  }

  async function onToggleSite() {
    const siteRules = getRulesForCurrentSite();
    if (!siteRules.length) return;

    const nextEnabled = !siteRules.some((r) => r.enabled);
    const siteIds = new Set(siteRules.map((r) => r.id));
    const updated = state.rules.map((r) => (siteIds.has(r.id) ? { ...r, enabled: nextEnabled } : r));

    const res = await CCStorage.setRules(updated);
    if (!res.ok) {
      setMessage(elements.siteMessage, res.error || "Failed to update rules.", "error");
      return;
    }

    await refreshState();
    await requestRegistrationSync();
  }

  async function onGrantPermission() {
    if (!state.currentDomain) return;
    const perm = await ensurePermissionForDomain(state.currentDomain);
    if (!perm.ok) {
      setMessage(elements.siteMessage, perm.error, "error");
      return;
    }
    await refreshState();
    await requestRegistrationSync();
  }

  async function onToggleAll() {
    const filtered = getFilteredRules();
    if (!filtered.length) return;

    const nextEnabled = !filtered.every((r) => r.enabled);
    const targetIds = new Set(filtered.map((r) => r.id));
    const updated = state.rules.map((r) => (targetIds.has(r.id) ? { ...r, enabled: nextEnabled } : r));

    const res = await CCStorage.setRules(updated);
    if (!res.ok) {
      setMessage(elements.rulesMessage, "Failed to update rules.", "error");
      return;
    }

    await refreshState();
    await requestRegistrationSync();
  }

  function onRulesClick(event) {
    const btn = event.target.closest("[data-action]");
    if (!btn) return;

    const action = btn.dataset.action;
    const ruleId = btn.dataset.value;
    if (!action || !ruleId || action === "toggle-rule") return;

    setMessage(elements.rulesMessage, "");
    const itemEl = btn.closest(".rule-item");

    if (action === "delete-rule") {
      if (!itemEl) return;
      const rule = state.rules.find((r) => r.id === ruleId);
      const label = rule ? formatRuleFindLabel(rule) : "this rule";
      showInlineDeleteConfirm(itemEl, label, async () => {
        const res = await CCStorage.deleteRule(ruleId);
        if (!res.ok) {
          setMessage(elements.rulesMessage, res.error || "Unable to delete rule.", "error");
          return;
        }
        await refreshState();
        await requestRegistrationSync();
      });
      return;
    }

    if (action === "edit-rule") {
      const rule = state.rules.find((r) => r.id === ruleId);
      if (!rule) {
        setMessage(elements.rulesMessage, "Rule not found.", "error");
        return;
      }
      openFormForEdit(rule);
    }
  }

  async function onRulesChange(event) {
    const checkbox = event.target.closest('input[data-action="toggle-rule"]');
    if (!checkbox) return;

    const ruleId = checkbox.dataset.value;
    const res = await CCStorage.setRuleEnabled(ruleId, checkbox.checked);
    if (!res.ok) {
      setMessage(elements.rulesMessage, res.error || "Unable to update rule.", "error");
      await refreshState();
      return;
    }

    await refreshState();
    await requestRegistrationSync();
  }

  async function initialize() {
    await CCStorage.initializeStorage();
    await refreshState();
    updateModeFields();

    elements.headerNewRuleBtn.addEventListener("click", () => openFormForCreate());
    elements.backBtn.addEventListener("click", () => showView("rules", "CharRules"));
    elements.cancelFormBtn.addEventListener("click", () => showView("rules", "CharRules"));

    elements.quickCleanBtn.addEventListener("click", () => void onQuickCleanSite());
    elements.toggleSiteBtn.addEventListener("click", () => void onToggleSite());
    elements.grantPermissionBtn.addEventListener("click", () => void onGrantPermission());
    elements.scanBtn.addEventListener("click", () => void runSmartScan(true));

    elements.filterSiteBtn.addEventListener("click", () => {
      state.ruleFilter = "site";
      renderRules();
    });
    elements.filterAllBtn.addEventListener("click", () => {
      state.ruleFilter = "all";
      renderRules();
    });
    elements.rulesSearch.addEventListener("input", () => {
      state.searchQuery = elements.rulesSearch.value;
      renderRules();
    });
    elements.toggleAllBtn.addEventListener("click", () => void onToggleAll());

    elements.rulesContainer.addEventListener("click", onRulesClick);
    elements.rulesContainer.addEventListener("change", (e) => void onRulesChange(e));

    elements.ruleForm.addEventListener("submit", (e) => void onRuleFormSubmit(e));
    for (const radio of elements.modeRadios) {
      radio.addEventListener("change", updateModeFields);
    }

    elements.ruleFindValue.addEventListener("input", () => {
      clearFieldErrors();
      const raw = elements.ruleFindValue.value;
      if (raw && /[\u0000-\u001f\u007f]/u.test(raw) && getSelectedMode() !== "plain") {
        setSelectedMode("plain");
      } else {
        updateFindPreview();
      }
    });
  }

  void initialize().catch((error) => {
    console.error("[CCR] Initialization error:", error);
    setMessage(elements.rulesMessage, "Failed to initialize.", "error");
  });
})();
