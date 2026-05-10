importScripts("src/rules.js", "src/storage.js");

const CONTENT_SCRIPT_ID = "ccr-content-script";
const CONTENT_SCRIPT_FILES = [
  "src/rules.js",
  "src/storage.js",
  "src/content-script.js"
];
function domainPatternToOriginPatterns(rawDomainPattern) {
  const domainPattern = CCRules.normalizeDomainPattern(rawDomainPattern);
  if (!domainPattern) {
    return [];
  }

  return [`https://${domainPattern}/*`, `http://${domainPattern}/*`];
}

function uniqueMatchPatterns(allowlist) {
  const patterns = [];
  const seen = new Set();

  for (const domainPattern of allowlist) {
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

async function injectScriptsIntoMatchingTabs(allowlist) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.url || tab.url.startsWith("chrome://")) continue;

      for (const domainPattern of allowlist) {
        const patterns = domainPatternToOriginPatterns(domainPattern);
        for (const pattern of patterns) {
          const urlRegex = new RegExp(
            "^" +
              pattern
                .replace(/\./g, "\\.")
                .replace(/\*/g, ".*")
                .replace(/\//g, "\\/") +
              "$"
          );
          if (urlRegex.test(tab.url)) {
            try {
              const hasPermission = await chrome.permissions.contains({
                origins: [pattern]
              });
              if (hasPermission) {
                await chrome.scripting.executeScript({
                  target: { tabId: tab.id },
                  files: CONTENT_SCRIPT_FILES
                });
              }
            } catch (_err) {
              // Already injected or permission denied
            }
            break;
          }
        }
      }
    }
  } catch (_error) {
    // Silently fail
  }
}

let isSyncing = false;
let pendingSync = false;

async function syncContentScriptRegistration() {
  if (isSyncing) {
    pendingSync = true;
    return;
  }

  isSyncing = true;
  console.log("[CCR] Starting content script registration sync...");

  try {
    const allowlist = await CCStorage.getAllowlist();
    const candidateMatches = uniqueMatchPatterns(allowlist);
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
        allFrames: false,
        persistAcrossSessions: true
      };

      await chrome.scripting.registerContentScripts([registration]);
      console.log("[CCR] Registered content scripts for matches:", matches);
    } else {
      console.log("[CCR] No matches to register.");
    }

    // Inject into currently open matching tabs
    await injectScriptsIntoMatchingTabs(allowlist);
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

chrome.runtime.onInstalled.addListener(() => {
  void ensureReadyAndSync();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureReadyAndSync();
});

chrome.permissions.onAdded.addListener(() => {
  void ensureReadyAndSync();
});

chrome.permissions.onRemoved.addListener(() => {
  void ensureReadyAndSync();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "sync" || (!changes.allowlist && !changes.rules)) {
    return;
  }
  void ensureReadyAndSync();
});

async function injectWhenReady(tabId) {
  const MAX_ATTEMPTS = 10;
  const DELAY_MS = 200;

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: CONTENT_SCRIPT_FILES
      });
      return;
    } catch (_err) {
      if (i < MAX_ATTEMPTS - 1) {
        await new Promise(r => setTimeout(r, DELAY_MS));
      }
    }
  }
}

async function injectIfMatching(tabId, url) {
  if (!url || url.startsWith("chrome://") || url.startsWith("edge://") || url.startsWith("about:")) return;

  try {
    const allowlist = await CCStorage.getAllowlist();
    let isMatch = false;
    for (const domainPattern of allowlist) {
      const patterns = domainPatternToOriginPatterns(domainPattern);
      for (const pattern of patterns) {
        const urlRegex = new RegExp(
          "^" + pattern.replace(/\./g, "\\.").replace(/\*/g, ".*").replace(/\//g, "\\/") + "$"
        );
        if (urlRegex.test(url)) {
          const hasPermission = await chrome.permissions.contains({ origins: [pattern] });
          if (hasPermission) {
            isMatch = true;
          }
          break;
        }
      }
      if (isMatch) break;
    }

    if (isMatch) {
      // We still use executeScript as a fallback for tabs that might have missed the dynamic registration
      // or were already open when the permission was granted.
      // The content script has a guard to prevent double-loading.
      await injectWhenReady(tabId);
    }
  } catch (_err) {
    // Tab might be closed
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = changeInfo.url || tab.url;
  // We act on both 'loading' and URL changes
  if (changeInfo.status === "loading" || changeInfo.url) {
    void injectIfMatching(tabId, url);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "ccr-url-changed") {
    void injectIfMatching(sender.tab.id, message.url);
    return;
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
