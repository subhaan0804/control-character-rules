importScripts("src/rules.js", "src/storage.js");

const CONTENT_SCRIPT_ID = "ccr-content-script";
const CONTENT_SCRIPT_FILES = [
  "src/rules.js",
  "src/storage.js",
  "src/content-script.js"
];
const PENDING_SUBMISSION_TTL_MS = 5 * 60 * 1000;

function domainPatternToOriginPatterns(rawDomainPattern) {
  const domainPattern = CCRules.normalizeDomainPattern(rawDomainPattern);
  if (!domainPattern) {
    return [];
  }

  return [`https://${domainPattern}/*`, `http://${domainPattern}/*`];
}

function uniqueMatchPatterns(domains) {
  const patterns = [];
  const seen = new Set();

  for (const domainPattern of domains) {
    for (const matchPattern of domainPatternToOriginPatterns(domainPattern)) {
      if (!matchPattern || seen.has(matchPattern)) {
        continue;
      }
      seen.add(matchPattern);
      patterns.push(matchPattern);
    }
  }

  return patterns.sort();
}

function parseHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed;
  } catch (_error) {
    return null;
  }
}

async function hasPermissionForParsedUrl(parsedUrl) {
  if (!parsedUrl) {
    return false;
  }
  const exactOriginPattern = `${parsedUrl.protocol}//${parsedUrl.hostname}/*`;
  try {
    return await chrome.permissions.contains({ origins: [exactOriginPattern] });
  } catch (_error) {
    return false;
  }
}

async function filterGrantedMatchPatterns(matchPatterns) {
  const granted = [];

  for (const matchPattern of matchPatterns) {
    try {
      const isGranted = await chrome.permissions.contains({ origins: [matchPattern] });
      if (isGranted) {
        granted.push(matchPattern);
      }
    } catch (_error) {
      continue;
    }
  }

  return granted;
}

async function executeContentScriptsInTab(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: CONTENT_SCRIPT_FILES
    });
    return true;
  } catch (_allFramesError) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: CONTENT_SCRIPT_FILES
      });
      return true;
    } catch (_topFrameError) {
      return false;
    }
  }
}

async function injectScriptsIntoMatchingTabs(domains) {
  if (!domains.length) {
    return;
  }

  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab?.id || !tab.url) {
        continue;
      }

      const parsedUrl = parseHttpUrl(tab.url);
      if (!parsedUrl) {
        continue;
      }

      const matchesDomain = domains.some((domainPattern) =>
        CCRules.domainMatches(parsedUrl.hostname, domainPattern)
      );
      if (!matchesDomain) {
        continue;
      }

      const permitted = await hasPermissionForParsedUrl(parsedUrl);
      if (permitted) {
        await executeContentScriptsInTab(tab.id);
      }
    }
  } catch (_error) {
    // Ignore tab query errors during transient browser states
  }
}

let isSyncing = false;
let pendingSync = false;
let pendingCommitPromise = null;

async function syncContentScriptRegistration() {
  if (isSyncing) {
    pendingSync = true;
    return;
  }

  isSyncing = true;
  console.log("[CCR] Starting content script registration sync...");

  try {
    const domains = await CCStorage.getUniqueDomains();
    const candidateMatches = uniqueMatchPatterns(domains);
    const matches = await filterGrantedMatchPatterns(candidateMatches);

    // Always unregister first to avoid duplicate ID errors
    await chrome.scripting
      .unregisterContentScripts({ ids: [CONTENT_SCRIPT_ID] })
      .catch(() => undefined);

    if (matches.length > 0) {
      const registration = {
        id: CONTENT_SCRIPT_ID,
        js: CONTENT_SCRIPT_FILES,
        matches,
        runAt: "document_start",
        allFrames: true,
        persistAcrossSessions: true
      };

      await chrome.scripting.registerContentScripts([registration]);
      console.log("[CCR] Registered content scripts for matches:", matches);
    } else {
      console.log("[CCR] No matches to register.");
    }

    await injectScriptsIntoMatchingTabs(domains);
  } catch (error) {
    console.error("[CCR] Failed to sync content scripts:", error);
  } finally {
    isSyncing = false;
    if (pendingSync) {
      pendingSync = false;
      void syncContentScriptRegistration();
    }
  }
}

async function ensureReadyAndSync() {
  try {
    await CCStorage.initializeStorage();
    await syncContentScriptRegistration();
  } catch (error) {
    console.error("[CCR] Registration sync failed:", error);
  }
}

async function finalizePendingRuleSubmission() {
  if (pendingCommitPromise) {
    return pendingCommitPromise;
  }

  pendingCommitPromise = (async () => {
    try {
      const pending = await CCStorage.getPendingSubmission();
      if (!pending) {
        return;
      }

      const pendingRules = Array.isArray(pending.rules)
        ? pending.rules
        : pending.rule
          ? [pending.rule]
          : [];

      if (!pendingRules.length) {
        return;
      }

      if (pending.createdAt && Date.now() - pending.createdAt > PENDING_SUBMISSION_TTL_MS) {
        await CCStorage.clearPendingSubmission();
        return;
      }

      const origins = Array.isArray(pending.origins) && pending.origins.length
        ? pending.origins
        : domainPatternToOriginPatterns(pendingRules[0]?.scope?.domainPattern);

      if (!origins.length) {
        await CCStorage.clearPendingSubmission();
        return;
      }

      const granted = await chrome.permissions.contains({ origins });
      if (!granted) {
        return;
      }

      await CCStorage.clearPendingSubmission();

      if (pending.editingRuleId && pendingRules.length === 1) {
        await CCStorage.updateRule({ ...pendingRules[0], id: pending.editingRuleId });
      } else {
        for (const r of pendingRules) {
          await CCStorage.addRule(r);
        }
      }
    } catch (error) {
      console.error("[CCR] Failed to finalize pending submission:", error);
    } finally {
      pendingCommitPromise = null;
    }
  })();

  return pendingCommitPromise;
}

async function handlePermissionsAdded() {
  await finalizePendingRuleSubmission();
  await ensureReadyAndSync();
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureReadyAndSync();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureReadyAndSync();
});

chrome.permissions.onAdded.addListener(() => {
  void handlePermissionsAdded();
});

chrome.permissions.onRemoved.addListener(() => {
  void ensureReadyAndSync();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "sync" || !changes.rules) {
    return;
  }
  void ensureReadyAndSync();
});

async function injectWhenReady(tabId) {
  const MAX_ATTEMPTS = 3;
  const DELAY_MS = 150;

  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    const ok = await executeContentScriptsInTab(tabId);
    if (ok) {
      return;
    }
    if (i < MAX_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }
  }
}

async function handleTabNavigation(tabId, rawUrl, changeInfo = {}) {
  const parsedUrl = parseHttpUrl(rawUrl);
  if (!parsedUrl) {
    return;
  }

  try {
    const domains = await CCStorage.getUniqueDomains();
    const isMatch = domains.some((domainPattern) =>
      CCRules.domainMatches(parsedUrl.hostname, domainPattern)
    );
    if (!isMatch) {
      return;
    }

    const permitted = await hasPermissionForParsedUrl(parsedUrl);
    if (!permitted) {
      return;
    }

    if (changeInfo.url) {
      try {
        await chrome.tabs.sendMessage(tabId, {
          type: "ccr-url-changed",
          url: parsedUrl.href
        });
        return;
      } catch (_noReceiver) {
        // Content script not injected yet; fall through and inject it
      }
    }

    await injectWhenReady(tabId);
  } catch (_error) {
    // Tab may have closed or navigated away
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = changeInfo.url || tab?.url;
  if (!url) {
    return;
  }
  if (changeInfo.url || changeInfo.status === "loading" || changeInfo.status === "complete") {
    void handleTabNavigation(tabId, url, changeInfo);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "ccr-url-changed") {
    if (sender?.tab?.id) {
      void handleTabNavigation(sender.tab.id, message.url || sender.tab.url, { url: message.url });
    }
    return false;
  }

  if (!message || message.type !== "ccr-sync-registration") {
    return false;
  }

  void ensureReadyAndSync().then(() => {
    sendResponse({ ok: true });
  });

  return true;
});

void ensureReadyAndSync();
