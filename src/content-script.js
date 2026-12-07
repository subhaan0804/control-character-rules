(() => {
  const CS_VERSION = "3";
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

  const MUTATION_OBSERVER_OPTIONS = {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["value"]
  };

  let compiledRules = [];
  let observer = null;
  let observedRoots = new WeakSet();
  let pendingNodes = new Set();
  let queueScheduled = false;
  let processedNodeValues = new WeakMap();

  let isInitializing = true;
  let refreshPromise = null;
  let mutationBuffer = [];
  let pendingReprocess = false;
  let lastKnownUrl = globalThis.location?.href || "";

  let selectorCache = new WeakMap();
  let messageListener = null;
  let domReadyListener = null;
  let failsafeTimer = null;

  function getTagName(element) {
    return typeof element?.tagName === "string" ? element.tagName.toUpperCase() : "";
  }

  function shouldSkipElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
      return true;
    }

    const tagName = getTagName(element);
    if (EXCLUDED_TAG_NAMES.has(tagName)) {
      return true;
    }

    if (tagName === "INPUT" || tagName === "TEXTAREA") {
      if (element.type === "password") return true;
      if (element.readOnly) return false;
      if (element.isContentEditable) return true;
      if (document.activeElement === element) return true;
      return false;
    }

    if (
      element.isContentEditable ||
      element.closest?.("[contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']")
    ) {
      return true;
    }

    return false;
  }

  function getEffectiveParentElement(textNode) {
    if (textNode.parentElement) {
      return textNode.parentElement;
    }
    const parent = textNode.parentNode;
    if (parent && parent.nodeType === Node.DOCUMENT_FRAGMENT_NODE && parent.host) {
      return parent.host;
    }
    return null;
  }

  function shouldProcessTextNode(textNode) {
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
      return false;
    }

    const value = textNode.nodeValue;
    if (!value) {
      return false;
    }

    const parentElement = getEffectiveParentElement(textNode);
    if (!parentElement) {
      return false;
    }

    if (getTagName(parentElement) === "TEXTAREA") {
      return false;
    }

    if (shouldSkipElement(parentElement)) {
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

  function observeRoot(rootNode) {
    if (!observer || !rootNode || observedRoots.has(rootNode)) {
      return;
    }
    try {
      observer.observe(rootNode, MUTATION_OBSERVER_OPTIONS);
      observedRoots.add(rootNode);
    } catch (_error) {
      // Ignore unobservable roots
    }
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
      console.log(
        `[CCR] Applying replacement to <${getTagName(element)}> value. Length: ${currentValue.length} -> ${nextValue.length}`
      );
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

    const parentElement = getEffectiveParentElement(textNode);
    let nextValue = currentValue;

    for (const rule of compiledRules) {
      if (!checkRuleMatch(rule, parentElement)) {
        continue;
      }

      const transformed = rule.applyText(nextValue);
      if (transformed !== nextValue) {
        nextValue = transformed;
      }
    }

    if (nextValue !== currentValue) {
      console.log(
        `[CCR] Applying replacement to node in <${getTagName(parentElement)}>. Length: ${currentValue.length} -> ${nextValue.length}`
      );
      textNode.nodeValue = nextValue;
    }

    processedNodeValues.set(textNode, textNode.nodeValue || "");
  }

  function processSubtree(rootNode) {
    if (!compiledRules.length || !rootNode) {
      return;
    }

    if (rootNode.nodeType === Node.TEXT_NODE) {
      applyRulesToTextNode(rootNode);
      return;
    }

    if (rootNode.nodeType === Node.ELEMENT_NODE) {
      const tag = getTagName(rootNode);
      if (tag === "INPUT" || tag === "TEXTAREA") {
        applyRulesToElementValue(rootNode);
        return;
      }
    }

    let traversalRoot = null;
    if (rootNode.nodeType === Node.DOCUMENT_NODE) {
      traversalRoot = rootNode.body || rootNode.documentElement;
    } else if (
      rootNode.nodeType === Node.ELEMENT_NODE ||
      rootNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE
    ) {
      traversalRoot = rootNode;
    }

    if (!traversalRoot) return;
    if (traversalRoot.nodeType === Node.ELEMENT_NODE && shouldSkipElement(traversalRoot)) {
      return;
    }

    if (traversalRoot.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      observeRoot(traversalRoot);
    }

    const shadowRootsToWalk = [];
    if (traversalRoot.nodeType === Node.ELEMENT_NODE && traversalRoot.shadowRoot) {
      shadowRootsToWalk.push(traversalRoot.shadowRoot);
    }

    const walker = document.createTreeWalker(
      traversalRoot,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.TEXT_NODE) {
            return shouldProcessTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.shadowRoot) {
              shadowRootsToWalk.push(node.shadowRoot);
            }
            const tag = getTagName(node);
            if (tag === "INPUT" || tag === "TEXTAREA") {
              return NodeFilter.FILTER_ACCEPT;
            }
            if (shouldSkipElement(node)) {
              return NodeFilter.FILTER_REJECT;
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

    for (const shadowRoot of shadowRootsToWalk) {
      observeRoot(shadowRoot);
      processSubtree(shadowRoot);
    }
  }

  function processPendingNodes() {
    selectorCache = new WeakMap();
    const startTime = Date.now();

    while (pendingNodes.size) {
      const iterator = pendingNodes.values().next();
      const node = iterator.value;
      pendingNodes.delete(node);

      if (node && node.isConnected !== false) {
        processSubtree(node);
      }

      if (Date.now() - startTime > 12) {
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
    setTimeout(() => {
      queueScheduled = false;
      processPendingNodes();
    }, 20);
  }

  function queueNode(node) {
    if (!node) {
      return;
    }

    if (
      node.nodeType !== Node.TEXT_NODE &&
      node.nodeType !== Node.ELEMENT_NODE &&
      node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE
    ) {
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
        const tagName = getTagName(mutation.target);
        if (tagName === "INPUT" || tagName === "TEXTAREA") {
          queueNode(mutation.target);
        }
      }
    } else if (mutation.type === "childList") {
      for (const addedNode of mutation.addedNodes) {
        if (
          addedNode.nodeType === Node.ELEMENT_NODE ||
          addedNode.nodeType === Node.TEXT_NODE ||
          addedNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE
        ) {
          queueNode(addedNode);
        }
      }
    }
  }

  function checkUrlChangeOnActivity() {
    const currentUrl = globalThis.location?.href || "";
    if (currentUrl && currentUrl !== lastKnownUrl) {
      lastKnownUrl = currentUrl;
      void refreshCompiledRules({ reprocess: true });
    }
  }

  function startObserver() {
    if (observer) {
      return;
    }

    const target = document.documentElement;
    if (!target) {
      setTimeout(startObserver, 1);
      return;
    }

    observer = new MutationObserver((mutations) => {
      checkUrlChangeOnActivity();

      if (isInitializing || refreshPromise) {
        mutationBuffer.push(...mutations);
        return;
      }

      for (const mutation of mutations) {
        handleMutation(mutation);
      }
    });

    observeRoot(target);
  }

  function drainMutationBuffer() {
    while (mutationBuffer.length > 0) {
      const buffered = mutationBuffer;
      mutationBuffer = [];

      if (compiledRules.length > 0) {
        for (const mutation of buffered) {
          handleMutation(mutation);
        }
      }
    }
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
        const currentHref = globalThis.location?.href || "";
        const hostname = (globalThis.location?.hostname || "").toLowerCase();
        lastKnownUrl = currentHref;

        const hasRulesForHost = state.rules.some((r) =>
          CCRules.domainMatches(hostname, r.scope?.domainPattern)
        );

        const shouldReprocess = pendingReprocess;
        pendingReprocess = false;

        if (!hasRulesForHost) {
          compiledRules = [];
          processedNodeValues = new WeakMap();
          mutationBuffer = [];
          return;
        }

        compiledRules = CCRules.compileRulesForUrl(state.rules, currentHref);
        processedNodeValues = new WeakMap();

        console.log(`[CCR] Rules refreshed. URL: ${currentHref}, Count: ${compiledRules.length}`);
        for (let i = 0; i < compiledRules.length; i += 1) {
          const r = compiledRules[i];
          console.log(
            `[CCR] Rule ${i}: selector="${r.targetSelector}" find="${r.find.value.slice(0, 40)}" mode=${r.find.mode}`
          );
        }

        drainMutationBuffer();

        if (shouldReprocess && compiledRules.length > 0) {
          const root = document.body || document.documentElement;
          if (root) {
            queueNode(root);
          }
        }
      } catch (error) {
        console.error("[CCR] Failed to refresh rules:", error);
      } finally {
        refreshPromise = null;
        if (pendingReprocess) {
          refreshPromise = runRefresh();
        }
      }
    };

    refreshPromise = runRefresh();
    return refreshPromise;
  }

  function handleStorageChanged(changes, areaName) {
    if (areaName !== "sync" || !changes.rules) {
      return;
    }
    void refreshCompiledRules({ reprocess: true });
  }

  function handlePossibleUrlChange() {
    lastKnownUrl = globalThis.location?.href || "";
    void refreshCompiledRules({ reprocess: true });
  }

  function handleFocusOut(event) {
    if (!compiledRules.length) {
      return;
    }
    const target = event?.target;
    const tag = getTagName(target);
    if (tag === "INPUT" || tag === "TEXTAREA") {
      queueNode(target);
    }
  }

  function installUrlChangeHooks() {
    globalThis.addEventListener("popstate", handlePossibleUrlChange, true);
    globalThis.addEventListener("hashchange", handlePossibleUrlChange, true);
    if (globalThis.navigation && typeof globalThis.navigation.addEventListener === "function") {
      globalThis.navigation.addEventListener("navigatesuccess", handlePossibleUrlChange);
    }
    document.addEventListener("focusout", handleFocusOut, true);
  }

  function scanVisibleHiddenCharacters() {
    const counts = new Map();
    const scanRegex = CCRules.SCAN_INVISIBLE_CHAR_REGEX;
    const visitedShadows = new WeakSet();

    function collectMatches(text) {
      if (!text) return;
      scanRegex.lastIndex = 0;
      const matches = text.match(scanRegex);
      if (matches) {
        for (const ch of matches) {
          counts.set(ch, (counts.get(ch) || 0) + 1);
        }
      }
    }

    function scanRoot(root) {
      if (!root) return;
      const shadowRoots = [];
      if (root.nodeType === Node.ELEMENT_NODE && root.shadowRoot && !visitedShadows.has(root.shadowRoot)) {
        visitedShadows.add(root.shadowRoot);
        shadowRoots.push(root.shadowRoot);
      }

      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
        {
          acceptNode(node) {
            if (node.nodeType === Node.TEXT_NODE) {
              return shouldProcessTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
            if (node.nodeType === Node.ELEMENT_NODE) {
              if (node.shadowRoot && !visitedShadows.has(node.shadowRoot)) {
                visitedShadows.add(node.shadowRoot);
                shadowRoots.push(node.shadowRoot);
              }
              const tag = getTagName(node);
              if (tag === "INPUT" || tag === "TEXTAREA") {
                return node.type === "password" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
              }
              if (shouldSkipElement(node)) {
                return NodeFilter.FILTER_REJECT;
              }
            }
            return NodeFilter.FILTER_SKIP;
          }
        }
      );

      let node = walker.nextNode();
      while (node) {
        if (node.nodeType === Node.TEXT_NODE) {
          collectMatches(node.nodeValue);
        } else {
          collectMatches(node.value);
        }
        node = walker.nextNode();
      }

      for (const sr of shadowRoots) {
        scanRoot(sr);
      }
    }

    scanRoot(document.body || document.documentElement);

    const found = Array.from(counts.keys());
    const countObj = {};
    let totalCount = 0;
    for (const [char, count] of counts.entries()) {
      countObj[char] = count;
      totalCount += count;
    }

    return { ok: true, found, counts: countObj, totalCount };
  }

  async function initialize() {
    try {
      startObserver();
      installUrlChangeHooks();
      chrome.storage.onChanged.addListener(handleStorageChanged);

      messageListener = (message, _sender, sendResponse) => {
        if (message?.type === "ccr-scan-page") {
          sendResponse(scanVisibleHiddenCharacters());
          return false;
        }
        if (message?.type === "ccr-url-changed") {
          handlePossibleUrlChange();
          sendResponse({ ok: true });
          return false;
        }
        if (message?.type === "ccr-reprocess-page") {
          void refreshCompiledRules({ reprocess: true }).then(() => {
            sendResponse({ ok: true });
          });
          return true;
        }
        return false;
      };
      chrome.runtime.onMessage.addListener(messageListener);

      globalThis.__CCR_CONTENT_SCRIPT_CLEANUP__ = () => {
        if (observer) {
          observer.disconnect();
          observer = null;
        }
        observedRoots = new WeakSet();
        if (failsafeTimer) {
          clearTimeout(failsafeTimer);
          failsafeTimer = null;
        }
        if (domReadyListener) {
          document.removeEventListener("DOMContentLoaded", domReadyListener);
          domReadyListener = null;
        }
        globalThis.removeEventListener("popstate", handlePossibleUrlChange, true);
        globalThis.removeEventListener("hashchange", handlePossibleUrlChange, true);
        globalThis.navigation?.removeEventListener?.("navigatesuccess", handlePossibleUrlChange);
        document.removeEventListener("focusout", handleFocusOut, true);
        chrome.storage.onChanged.removeListener(handleStorageChanged);
        if (messageListener) {
          chrome.runtime.onMessage.removeListener(messageListener);
          messageListener = null;
        }
        globalThis.__CCR_CONTENT_SCRIPT_CLEANUP__ = undefined;
      };

      await refreshCompiledRules({ reprocess: true });

      isInitializing = false;
      drainMutationBuffer();

      if (document.readyState === "loading") {
        domReadyListener = () => {
          if (compiledRules.length > 0) {
            queueNode(document.body || document.documentElement);
          }
        };
        document.addEventListener("DOMContentLoaded", domReadyListener, { once: true });
      }

      failsafeTimer = setTimeout(() => {
        failsafeTimer = null;
        if (compiledRules.length > 0) {
          queueNode(document.body || document.documentElement);
        }
      }, 500);
    } catch (error) {
      console.error("[CCR] Initialization failed:", error);
      isInitializing = false;
    }
  }

  void initialize();
})();
