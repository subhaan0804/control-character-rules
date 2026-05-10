(() => {
  const elements = {
    allowlistForm: document.getElementById("allowlistForm"),
    allowlistDomain: document.getElementById("allowlistDomain"),
    allowlistList: document.getElementById("allowlistList"),
    allowlistMessage: document.getElementById("allowlistMessage"),
    ruleForm: document.getElementById("ruleForm"),
    ruleDomain: document.getElementById("ruleDomain"),
    ruleMode: document.getElementById("ruleMode"),
    ruleFindValue: document.getElementById("ruleFindValue"),
    ruleFlags: document.getElementById("ruleFlags"),
    ruleFlagsField: document.getElementById("ruleFlagsField"),
    ruleReplaceValue: document.getElementById("ruleReplaceValue"),
    ruleEnabled: document.getElementById("ruleEnabled"),
    ruleMessage: document.getElementById("ruleMessage"),
    rulesContainer: document.getElementById("rulesContainer"),
    ruleCount: document.getElementById("ruleCount")
  };

  const state = {
    allowlist: [],
    rules: []
  };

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
    setMessage(elements.allowlistMessage, "");
    setMessage(elements.ruleMessage, "");
  }

  function getOriginPatternsForDomain(rawDomainPattern) {
    const domainPattern = CCRules.normalizeDomainPattern(rawDomainPattern);
    if (!domainPattern) return [];
    return [`https://${domainPattern}/*`, `http://${domainPattern}/*`];
  }

  function containsOriginsPermission(origins) {
    return new Promise((resolve) => {
      try {
        console.debug("[CCR] Checking if permissions already granted for:", origins);
        chrome.permissions.contains({ origins }, (result) => {
          console.debug("[CCR] Contains permission check result:", result);
          if (chrome.runtime.lastError) {
            console.debug("[CCR] Error checking permissions:", chrome.runtime.lastError);
            resolve(false);
            return;
          }
          resolve(Boolean(result));
        });
      } catch (_error) {
        console.debug("[CCR] Exception in containsOriginsPermission:", _error);
        resolve(false);
      }
    });
  }

  function requestOriginsPermission(origins) {
    return new Promise((resolve) => {
      try {
        console.debug("[CCR] Requesting permissions for origins:", origins);
        chrome.permissions.request({ origins }, (granted) => {
          console.debug("[CCR] Permission request callback. Granted:", granted, "Error:", chrome.runtime.lastError);
          if (chrome.runtime.lastError) {
            console.error("[CCR] Permission error:", chrome.runtime.lastError);
            resolve({
              ok: false,
              error: chrome.runtime.lastError.message || "Permission request failed."
            });
            return;
          }
          if (granted) {
            console.debug("[CCR] Permission granted successfully");
          } else {
            console.debug("[CCR] Permission denied by user");
          }
          resolve({ ok: Boolean(granted), error: "" });
        });
      } catch (error) {
        console.error("[CCR] Exception in requestOriginsPermission:", error);
        resolve({
          ok: false,
          error: error?.message || "Permission request failed."
        });
      }
    });
  }

  function removeOriginsPermission(origins) {
    return new Promise((resolve) => {
      try {
        chrome.permissions.remove({ origins }, () => {
          resolve();
        });
      } catch (_error) {
        resolve();
      }
    });
  }

  async function ensurePermissionForDomain(domainPattern) {
    const origins = getOriginPatternsForDomain(domainPattern);
    console.debug("[CCR] ensurePermissionForDomain for:", domainPattern, "Origins:", origins);
    
    if (!origins.length) {
      return { ok: false, error: "Enter a valid domain pattern." };
    }

    // First check if permission is already granted
    const alreadyGranted = await containsOriginsPermission(origins);
    console.debug("[CCR] Permission already granted?", alreadyGranted);
    if (alreadyGranted) {
      console.debug("[CCR] Permission already granted, skipping request");
      return { ok: true, error: "" };
    }

    // Request permission
    const requestResult = await requestOriginsPermission(origins);
    console.debug("[CCR] Permission request result:", requestResult);
    
    if (requestResult.ok) {
      console.debug("[CCR] Permission request succeeded");
      // Give Chrome a moment to sync the permission
      await new Promise(resolve => setTimeout(resolve, 100));
      return { ok: true, error: "" };
    }

    // Double-check if it was actually granted
    const finalCheck = await containsOriginsPermission(origins);
    console.debug("[CCR] Final permission check:", finalCheck);
    
    if (finalCheck) {
      console.debug("[CCR] Permission was granted (final check)");
      return { ok: true, error: "" };
    }

    console.debug("[CCR] Permission was not granted");
    return {
      ok: false,
      error: requestResult.error || "Permission not granted for that domain."
    };
  }

  async function removePermissionForDomain(domainPattern) {
    const origins = getOriginPatternsForDomain(domainPattern);
    if (!origins.length) return;
    await removeOriginsPermission(origins);
  }

  async function requestRegistrationSync() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: "ccr-sync-registration" },
          (response) => {
            const error = chrome.runtime.lastError;
            if (error) {
              console.debug("[CCR] Message send error:", error.message);
            }
            resolve(response);
          }
        );
      } catch (error) {
        console.debug("[CCR] Failed to send registration sync message:", error?.message);
        resolve(undefined);
      }
    });
  }

  function updateDomainDropdown() {
    const currentValue = elements.ruleDomain.value;
    const options = elements.ruleDomain.querySelectorAll("option");
    
    // Keep the placeholder option
    if (options.length > 1) {
      // Remove all options except the first (placeholder)
      for (let i = options.length - 1; i > 0; i--) {
        options[i].remove();
      }
    }

    for (const domainPattern of state.allowlist) {
      const option = document.createElement("option");
      option.value = domainPattern;
      option.textContent = domainPattern;
      elements.ruleDomain.appendChild(option);
    }

    // Restore previous value if still available
    if (currentValue && state.allowlist.includes(currentValue)) {
      elements.ruleDomain.value = currentValue;
    }
  }

  function renderAllowlist() {
    elements.allowlistList.innerHTML = "";

    if (!state.allowlist.length) {
      updateDomainDropdown();
      return;
    }

    for (const domainPattern of state.allowlist) {
      const item = document.createElement("li");
      item.className = "domain-item";

      const code = document.createElement("code");
      code.textContent = domainPattern;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "icon-btn danger";
      removeBtn.innerHTML = '<i class="fas fa-trash"></i>';
      removeBtn.dataset.action = "remove-allowlist";
      removeBtn.dataset.value = domainPattern;
      removeBtn.title = "Remove domain";

      item.append(code, removeBtn);
      elements.allowlistList.append(item);
    }

    updateDomainDropdown();
  }

  function renderRules() {
    elements.rulesContainer.innerHTML = "";
    const count = state.rules.length;
    elements.ruleCount.textContent = count;

    if (!count) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML = `
        <i class="fas fa-ghost"></i>
        <p>No rules created yet.</p>
      `;
      elements.rulesContainer.append(empty);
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

        const preview = document.createElement("div");
        preview.className = "rule-preview";
        const leftPreview = CCRules.escapeControlCharsForDisplay(rule.find.value);
        const rightPreview = CCRules.escapeControlCharsForDisplay(rule.replace.value || "∅");
        preview.textContent = `${leftPreview} → ${rightPreview}`;

        const meta = document.createElement("div");
        meta.className = "rule-meta";
        const badge = document.createElement("span");
        badge.className = "rule-badge";
        badge.textContent = rule.find.mode;
        meta.appendChild(badge);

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
        item.append(preview, meta, actions);
        groupDiv.append(item);
      }

      elements.rulesContainer.append(groupDiv);
    }
  }

  async function refreshState() {
    const latest = await CCStorage.getState();
    state.allowlist = latest.allowlist;
    state.rules = latest.rules;
    renderAllowlist();
    renderRules();
  }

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

  async function onAllowlistFormSubmit(event) {
    event.preventDefault();
    clearMessages();

    try {
      const inputValue = elements.allowlistDomain.value?.trim();
      console.debug("[CCR] Form submitted with value:", inputValue);
      
      const domainPattern = CCRules.normalizeDomainPattern(inputValue);
      console.debug("[CCR] Normalized domain pattern:", domainPattern);
      
      if (!domainPattern) {
        setMessage(elements.allowlistMessage, "Enter a valid domain.", "error");
        return;
      }

      setMessage(elements.allowlistMessage, "Requesting permission...", "");
      
      const permissionResult = await ensurePermissionForDomain(domainPattern);
      console.debug("[CCR] Permission result:", permissionResult);
      
      if (!permissionResult.ok) {
        setMessage(elements.allowlistMessage, permissionResult.error, "error");
        return;
      }

      setMessage(elements.allowlistMessage, "Adding domain...", "");
      
      const result = await CCStorage.addAllowlistEntry(domainPattern);
      console.debug("[CCR] Add allowlist entry result:", result);
      
      if (!result.ok) {
        setMessage(elements.allowlistMessage, result.error || "Unable to add domain.", "error");
        return;
      }

      console.debug("[CCR] Domain added successfully. Refreshing state...");
      elements.allowlistDomain.value = "";
      await refreshState();
      
      setMessage(elements.allowlistMessage, "Syncing...", "");
      await requestRegistrationSync();

      const msg = result.added === false ? "Domain already added." : "Domain added!";
      setMessage(elements.allowlistMessage, msg, "success");
      console.debug("[CCR] Allowlist form submission complete");
    } catch (error) {
      console.error("[CCR] Error in allowlist form submission:", error);
      setMessage(elements.allowlistMessage, error?.message || "Unable to add domain.", "error");
    }
  }

  async function onRuleFormSubmit(event) {
    event.preventDefault();
    clearMessages();

    try {
      const domainPattern = elements.ruleDomain.value;
      if (!domainPattern) {
        setMessage(elements.ruleMessage, "Select a domain first.", "error");
        return;
      }

      const ruleInput = {
        scope: {
          domainPattern: domainPattern,
          routePattern: ""
        },
        targetSelector: "*",
        find: {
          mode: elements.ruleMode.value,
          value: elements.ruleFindValue.value,
          flags: elements.ruleFlags.value
        },
        replace: {
          value: elements.ruleReplaceValue.value
        },
        enabled: elements.ruleEnabled.checked
      };

      const validation = CCRules.validateRule(ruleInput, { requireAll: true });
      if (!validation.valid) {
        setMessage(elements.ruleMessage, collectValidationErrors(validation.errors), "error");
        return;
      }

      // Check if we're editing an existing rule
      const editingRuleId = elements.ruleForm.dataset.editingRuleId;
      let result;

      if (editingRuleId) {
        // Update existing rule
        const updatedRule = { ...validation.normalized, id: editingRuleId };
        result = await CCStorage.updateRule(updatedRule);
      } else {
        // Create new rule
        result = await CCStorage.addRule(validation.normalized);
      }

      if (!result.ok) {
        if (result.errors) {
          setMessage(elements.ruleMessage, collectValidationErrors(result.errors), "error");
          return;
        }
        setMessage(elements.ruleMessage, result.error || "Unable to save rule.", "error");
        return;
      }

      elements.ruleForm.reset();
      elements.ruleForm.dataset.editingRuleId = "";
      elements.ruleDomain.value = domainPattern;
      elements.ruleMode.value = "unicode";
      elements.ruleEnabled.checked = true;
      updateModeFields();

      await refreshState();
      setMessage(elements.ruleMessage, editingRuleId ? "Rule updated!" : "Rule created!", "success");
    } catch (error) {
      setMessage(elements.ruleMessage, error?.message || "Unable to save rule.", "error");
    }
  }

  function showConfirmOverlay(parentEl, text, target, onConfirm) {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `
      <div class="confirm-text">${text}</div>
      <div class="confirm-target">${target}</div>
      <div class="confirm-buttons">
        <button class="btn btn-cancel btn-sm">Cancel</button>
        <button class="btn btn-confirm btn-sm">Delete</button>
      </div>
    `;

    overlay.querySelector(".btn-cancel").onclick = () => overlay.remove();
    overlay.querySelector(".btn-confirm").onclick = () => {
      onConfirm();
      overlay.remove();
    };

    parentEl.appendChild(overlay);
  }

  async function removeDomainWithRules(domainPattern) {
    // 1. Remove all rules for this domain
    const rulesToRemove = state.rules.filter(r => r.scope.domainPattern === domainPattern);
    for (const rule of rulesToRemove) {
      await CCStorage.deleteRule(rule.id);
    }

    // 2. Remove domain from allowlist
    const result = await CCStorage.removeAllowlistEntry(domainPattern);
    if (!result.ok) {
      setMessage(elements.allowlistMessage, result.error || "Unable to remove domain.", "error");
      return;
    }

    // 3. Remove permissions
    await removePermissionForDomain(domainPattern);
    
    // 4. Final sync and UI refresh
    await refreshState();
    await requestRegistrationSync();
    setMessage(elements.allowlistMessage, "Domain and rules removed.", "success");
  }

  function onAllowlistAction(event) {
    const btn = event.target.closest("[data-action]");
    if (!btn || btn.dataset.action !== "remove-allowlist") return;

    clearMessages();
    const domainPattern = btn.dataset.value;
    const itemEl = btn.closest(".domain-item");
    if (!domainPattern || !itemEl) return;

    showConfirmOverlay(itemEl, "Delete Domain & Rules?", domainPattern, () => {
      void removeDomainWithRules(domainPattern);
    });
  }

  function onRulesAction(event) {
    const btn = event.target.closest("[data-action]");
    if (!btn) return;

    const action = btn.dataset.action;
    const value = btn.dataset.value;
    const itemEl = btn.closest(".rule-item");
    if (!action || !value || !itemEl) return;

    clearMessages();

    if (action === "delete-rule") {
      const rule = state.rules.find(r => r.id === value);
      const findText = rule ? CCRules.escapeControlCharsForDisplay(rule.find.value, 20) : "this rule";
      
      showConfirmOverlay(itemEl, "Delete this rule?", findText, () => {
        (async () => {
          const result = await CCStorage.deleteRule(value);
          if (!result.ok) {
            setMessage(elements.ruleMessage, result.error || "Unable to delete rule.", "error");
            return;
          }
          await refreshState();
          setMessage(elements.ruleMessage, "Rule deleted.", "success");
        })();
      });
    } else if (action === "edit-rule") {
      const rule = state.rules.find(r => r.id === value);
      if (!rule) {
        setMessage(elements.ruleMessage, "Rule not found.", "error");
        return;
      }

      // Remove existing editing classes
      document.querySelectorAll(".rule-item.editing").forEach(el => el.classList.remove("editing"));
      // Add editing class to current item
      const itemEl = btn.closest(".rule-item");
      if (itemEl) itemEl.classList.add("editing");

      // Populate form with rule data
      elements.ruleDomain.value = rule.scope.domainPattern;
      elements.ruleFindValue.value = rule.find.value;
      elements.ruleReplaceValue.value = rule.replace.value;
      elements.ruleMode.value = rule.find.mode;
      elements.ruleFlags.value = rule.find.flags || "";
      elements.ruleEnabled.checked = Boolean(rule.enabled);
      updateModeFields();

      // Scroll to form
      elements.ruleForm.scrollIntoView({ behavior: "smooth", block: "start" });

      // Focus on first field and show indicator
      elements.ruleFindValue.focus();
      setMessage(elements.ruleMessage, "Editing existing rule...", "success");

      // Store rule ID for update
      elements.ruleForm.dataset.editingRuleId = value;
    }
 else if (action === "toggle-rule") {
      const checkbox = btn;
      const isChecked = checkbox.checked;

      (async () => {
        const result = await CCStorage.setRuleEnabled(value, isChecked);
        if (!result.ok) {
          setMessage(elements.ruleMessage, result.error || "Unable to update rule.", "error");
          await refreshState();
        }
      })();
    }
  }

  async function initialize() {
    await CCStorage.initializeStorage();
    await refreshState();
    updateModeFields();

    elements.allowlistForm.addEventListener("submit", onAllowlistFormSubmit);
    elements.ruleForm.addEventListener("submit", onRuleFormSubmit);
    elements.allowlistList.addEventListener("click", onAllowlistAction);
    elements.rulesContainer.addEventListener("click", onRulesAction);
    elements.rulesContainer.addEventListener("change", onRulesAction);
    elements.ruleMode.addEventListener("change", updateModeFields);
  }

  void initialize().catch((error) => {
    console.error("[CCR] Initialization error:", error);
    setMessage(elements.ruleMessage, "Failed to initialize.", "error");
  });
})();
