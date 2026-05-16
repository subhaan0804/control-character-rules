(() => {
  const CS_VERSION = "2";
  if (globalThis.__CCR_CONTENT_SCRIPT_LOADED__ === CS_VERSION) {
    return;
  }
  // Clean up any previous version's observers and listeners before re-initializing
  globalThis.__CCR_CONTENT_SCRIPT_CLEANUP__?.();
  globalThis.__CCR_CONTENT_SCRIPT_LOADED__ = CS_VERSION;

  const EXCLUDED_TAG_NAMES = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "OPTION",
    "META",
    "LINK",
    "TITLE"
  ]);

  const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/u;
  
  let compiledRules = [];
  let observer = null;
  let pendingNodes = new Set();
  let queueScheduled = false;
  let processedNodeValues = new WeakMap();
  
  let isInitializing = true;
  let refreshPromise = null;
  let mutationBuffer = [];
  let pendingReprocess = false;

  let selectorCache = new WeakMap();
  let messageListener = null;

  function shouldSkipElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
      return true;
    }

    const tagName = element.tagName;
    if (EXCLUDED_TAG_NAMES.has(tagName)) {
      return true;
    }

    const isInputOrTextarea = tagName === "INPUT" || tagName === "TEXTAREA";
    if (isInputOrTextarea) {
       if (element.readOnly) return false;
       if (element.isContentEditable) return true;
       if (element.type === "password") return true;
       if (document.activeElement === element) return true;
       return false;
    }

    if (element.isContentEditable || element.closest("[contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']")) {
      return true;
    }

    return false;
  }

  function shouldProcessTextNode(textNode) {
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
      return false;
    }

    const value = textNode.nodeValue;
    if (!value) {
      return false;
    }

    if (!value.trim() && !CONTROL_CHAR_REGEX.test(value)) {
      return false;
    }

    const parentElement = textNode.parentElement;
    if (!parentElement || shouldSkipElement(parentElement)) {
      return false;
    }

    return true;
  }

  function checkRuleMatch(rule, element) {
    if (rule.targetSelector === "*") return true;
    if (!element) return false;

    let elementCache = selectorCache.get(element);
    if (!elementCache) {
      elementCache = new Map();
      selectorCache.set(element, elementCache);
    }

    let result = elementCache.get(rule.targetSelector);
    if (result === undefined) {
      result = rule.selectorMatches(element);
      elementCache.set(rule.targetSelector, result);
    }
    return result;
  }

  function applyRulesToElementValue(element) {
    if (!compiledRules.length || !element) return;
    if (shouldSkipElement(element)) return;

    const currentValue = element.value || "";
    if (!currentValue || processedNodeValues.get(element) === currentValue) {
      return;
    }

    let nextValue = currentValue;
    for (const rule of compiledRules) {
      if (!checkRuleMatch(rule, element)) {
        continue;
      }

      const transformed = rule.applyText(nextValue);
      if (transformed !== nextValue) {
        nextValue = transformed;
      }
    }

    if (nextValue !== currentValue) {
      console.log(`[CCR] Applying replacement to <${element.tagName}> value. Length: ${currentValue.length} -> ${nextValue.length}`);
      element.value = nextValue;
    }

    processedNodeValues.set(element, element.value || "");
  }

  function applyRulesToTextNode(textNode) {
    if (!compiledRules.length || !shouldProcessTextNode(textNode)) {
      return;
    }

    const currentValue = textNode.nodeValue || "";
    if (processedNodeValues.get(textNode) === currentValue) {
      return;
    }

    const parentElement = textNode.parentElement;
    let nextValue = currentValue;
    let matchedAny = false;

    for (const rule of compiledRules) {
      const matches = checkRuleMatch(rule, parentElement);
      
      if (!matches && textNode.nodeValue?.includes(rule.find.value)) {
        console.debug("[CCR] Selector MISMATCH - rule selector:", rule.targetSelector, "parent:", parentElement?.tagName, "classes:", parentElement?.className);
      }

      if (!matches) {
        continue;
      }

      matchedAny = true;
      const transformed = rule.applyText(nextValue);
      if (transformed !== nextValue) {
        nextValue = transformed;
      }
    }

    if (nextValue !== currentValue) {
      console.log(`[CCR] Applying replacement to node in <${parentElement?.tagName}>. Length: ${currentValue.length} -> ${nextValue.length}`);
      textNode.nodeValue = nextValue;
    } else if (matchedAny && currentValue.includes("\x01")) {
       console.debug("[CCR] Node matched selector and contains \x01, but no replacement occurred. Find value:", compiledRules[0].find.value);
    }

    processedNodeValues.set(textNode, textNode.nodeValue || "");
  }

  function processSubtree(rootNode) {
    if (!compiledRules.length || !rootNode) {
      return;
    }

    // 1. Root-level checks
    if (rootNode.nodeType === Node.TEXT_NODE) {
      applyRulesToTextNode(rootNode);
      return;
    }

    if (rootNode.nodeType === Node.ELEMENT_NODE) {
      const tag = rootNode.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") {
        applyRulesToElementValue(rootNode);
        return;
      }
    }

    // 2. Traversal setup
    let traversalRoot = null;
    if (rootNode.nodeType === Node.DOCUMENT_NODE) {
      traversalRoot = rootNode.body || rootNode.documentElement;
    } else if (rootNode.nodeType === Node.ELEMENT_NODE || rootNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      traversalRoot = rootNode;
    }

    if (!traversalRoot) return;
    if (traversalRoot.nodeType === Node.ELEMENT_NODE && shouldSkipElement(traversalRoot)) {
      return;
    }

    // 3. Single-pass Walker for efficiency
    const walker = document.createTreeWalker(
      traversalRoot,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.TEXT_NODE) {
            return shouldProcessTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
          if (node.nodeType === Node.ELEMENT_NODE) {
            const tag = node.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA") {
              return NodeFilter.FILTER_ACCEPT;
            }
            if (shouldSkipElement(node)) {
              return NodeFilter.FILTER_REJECT; // Skip entire subtree
            }
          }
          return NodeFilter.FILTER_SKIP;
        }
      }
    );

    let currentNode = walker.nextNode();
    while (currentNode) {
      if (currentNode.nodeType === Node.TEXT_NODE) {
        applyRulesToTextNode(currentNode);
      } else {
        applyRulesToElementValue(currentNode);
      }
      currentNode = walker.nextNode();
    }
  }

  function processPendingNodes(deadline) {
    // Clear selector cache at start of batch to prevent stale results 
    // but keep it during the batch for efficiency
    selectorCache = new WeakMap();

    while (pendingNodes.size) {
      const iterator = pendingNodes.values().next();
      const node = iterator.value;
      pendingNodes.delete(node);

      if (node && node.isConnected !== false) {
        processSubtree(node);
      }

      if (deadline && typeof deadline.timeRemaining === "function" && deadline.timeRemaining() < 2) {
        break;
      }
    }

    if (pendingNodes.size) {
      schedulePendingProcessing();
    }
  }

  function schedulePendingProcessing() {
    if (queueScheduled) {
      return;
    }

    queueScheduled = true;

    // Small debounce to group rapid mutation bursts
    setTimeout(() => {
      const run = (deadline) => {
        queueScheduled = false;
        processPendingNodes(deadline);
      };

      if (typeof globalThis.requestIdleCallback === "function") {
        globalThis.requestIdleCallback(run, { timeout: 200 });
      } else {
        run();
      }
    }, 40);
  }

  function queueNode(node) {
    if (!node) {
      return;
    }

    if (node.nodeType !== Node.TEXT_NODE && node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }

    pendingNodes.add(node);
    schedulePendingProcessing();
  }

  function handleMutation(mutation) {
    if (mutation.type === "characterData") {
      queueNode(mutation.target);
    } else if (mutation.type === "attributes") {
      if (mutation.target.nodeType === Node.ELEMENT_NODE) {
        const tagName = mutation.target.tagName;
        if (tagName === "INPUT" || tagName === "TEXTAREA") {
          queueNode(mutation.target);
        }
      }
    } else if (mutation.type === "childList") {
      for (const addedNode of mutation.addedNodes) {
        if (addedNode.nodeType === Node.ELEMENT_NODE || addedNode.nodeType === Node.TEXT_NODE) {
          queueNode(addedNode);
        }
      }
    }
  }

  function startObserver() {
    if (observer) {
      return;
    }

    const target = document.documentElement;
    if (!target) {
      // At document_start, documentElement might be null briefly
      setTimeout(startObserver, 1);
      return;
    }

    observer = new MutationObserver((mutations) => {
      if (isInitializing || refreshPromise) {
        mutationBuffer.push(...mutations);
        return;
      }

      for (const mutation of mutations) {
        handleMutation(mutation);
      }
    });

    observer.observe(target, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["value"]
    });
  }

  async function refreshCompiledRules(options = {}) {
    if (options.reprocess) {
      pendingReprocess = true;
    }

    if (refreshPromise) {
      return refreshPromise;
    }

    const runRefresh = async () => {
      try {
        const state = await CCStorage.getState();
        const hostname = globalThis.location.hostname.toLowerCase();
        const hasRulesForHost = state.rules.some(r => CCRules.domainMatches(hostname, r.scope?.domainPattern));

        const shouldReprocess = pendingReprocess;
        pendingReprocess = false;

        if (!hasRulesForHost) {
          compiledRules = [];
          processedNodeValues = new WeakMap();
          mutationBuffer = [];
          return;
        }

        compiledRules = CCRules.compileRulesForUrl(state.rules, globalThis.location.href);
        processedNodeValues = new WeakMap();
        
        console.log(`[CCR] Rules refreshed. URL: ${globalThis.location.href}, Count: ${compiledRules.length}`);
        for (let i = 0; i < compiledRules.length; i++) {
          const r = compiledRules[i];
          console.log(`[CCR] Rule ${i}: selector="${r.targetSelector}" find="${r.find.value.slice(0, 40)}" mode=${r.find.mode}`);
        }

        // Process buffered mutations
        while (mutationBuffer.length > 0) {
          const buffered = mutationBuffer;
          mutationBuffer = [];
          
          if (compiledRules.length > 0) {
            for (const mutation of buffered) {
              handleMutation(mutation);
            }
          }
        }

        if (shouldReprocess && compiledRules.length > 0) {
          queueNode(document.body || document.documentElement);
        }
      } catch (error) {
        console.error("[CCR] Failed to refresh rules:", error);
      } finally {
        refreshPromise = null;
        // If another reprocess was requested while we were running, run again
        if (pendingReprocess) {
          refreshPromise = runRefresh();
        }
      }
    };

    refreshPromise = runRefresh();
    return refreshPromise;
  }

  function handleStorageChanged(changes, areaName) {
    if (areaName !== "sync") return;
    if (!changes.rules) return;

    void refreshCompiledRules({ reprocess: true });
  }

  function handlePossibleUrlChange() {
    void refreshCompiledRules({ reprocess: true });
  }

  function patchHistoryMethod(methodName) {
    const originalMethod = globalThis.history[methodName];
    if (typeof originalMethod !== "function" || originalMethod.__ccrWrapped) {
      return;
    }

    const wrappedMethod = function wrappedHistoryMethod(...args) {
      const result = originalMethod.apply(this, args);
      setTimeout(handlePossibleUrlChange, 100);
      return result;
    };

    wrappedMethod.__ccrWrapped = true;
    globalThis.history[methodName] = wrappedMethod;
  }

  function installUrlChangeHooks() {
    patchHistoryMethod("pushState");
    patchHistoryMethod("replaceState");
    globalThis.addEventListener("popstate", handlePossibleUrlChange, true);
    globalThis.addEventListener("hashchange", handlePossibleUrlChange, true);
  }

  async function initialize() {
    try {
      // Start observer IMMEDIATELY to catch early mutations
      startObserver();
      
      await CCStorage.initializeStorage();
      await refreshCompiledRules({ reprocess: true });
      
      // Ensure we drain anything that arrived between refresh and setting isInitializing to false
      isInitializing = false;
      while (mutationBuffer.length > 0) {
        const buffered = mutationBuffer;
        mutationBuffer = [];
        if (compiledRules.length > 0) {
          for (const mutation of buffered) {
            handleMutation(mutation);
          }
        }
      }
      
      installUrlChangeHooks();
      chrome.storage.onChanged.addListener(handleStorageChanged);

      // Register cleanup so the next injected version can tear down this instance
      globalThis.__CCR_CONTENT_SCRIPT_CLEANUP__ = () => {
        if (observer) { observer.disconnect(); observer = null; }
        chrome.storage.onChanged.removeListener(handleStorageChanged);
        if (messageListener) { chrome.runtime.onMessage.removeListener(messageListener); messageListener = null; }
        globalThis.__CCR_CONTENT_SCRIPT_CLEANUP__ = undefined;
      };

      // Listen for scan requests from popup
      messageListener = (message, sender, sendResponse) => {
        if (message.type === "ccr-scan-page") {
          const found = new Set();
          const walker = document.createTreeWalker(
            document.body || document.documentElement,
            NodeFilter.SHOW_TEXT,
            {
              acceptNode(node) {
                return shouldProcessTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
              }
            }
          );

          let node = walker.nextNode();
          while (node) {
            const matches = node.nodeValue.match(/[\u0000-\u001f\u007f]/gu);
            if (matches) {
              matches.forEach(m => found.add(m));
            }
            node = walker.nextNode();
          }
          
          sendResponse({ ok: true, found: Array.from(found) });
        }
        return true;
      };
      chrome.runtime.onMessage.addListener(messageListener);

      // Failsafe: re-scan the entire body after a short delay in case 
      // the initial reprocess happened while the DOM was still mostly empty 
      // or being rapidly manipulated by a framework.
      setTimeout(() => {
        if (compiledRules.length > 0) {
          console.log("[CCR] Running failsafe scan...");
          queueNode(document.body || document.documentElement);
        }
      }, 500);
    } catch (error) {
      console.error("[CCR] Initialization failed:", error);
      isInitializing = false;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void initialize();
    }, { once: true });
  } else {
    void initialize();
  }
})();
