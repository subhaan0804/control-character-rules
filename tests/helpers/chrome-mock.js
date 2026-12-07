const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT_DIR = path.resolve(__dirname, "../..");

function createEventTarget() {
  const listeners = new Set();
  return {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    async dispatch(...args) {
      const results = [];
      for (const fn of Array.from(listeners)) {
        results.push(fn(...args));
      }
      return Promise.all(results);
    }
  };
}

function createStorageArea(initialData = {}, onChanged, areaName) {
  const store = { ...initialData };

  return {
    _store: store,
    async get(keys) {
      if (keys == null) {
        return structuredClone(store);
      }
      const keyList = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const key of keyList) {
        if (Object.prototype.hasOwnProperty.call(store, key)) {
          out[key] = structuredClone(store[key]);
        } else if (keys && typeof keys === "object" && !Array.isArray(keys) && Object.prototype.hasOwnProperty.call(keys, key)) {
          out[key] = structuredClone(keys[key]);
        }
      }
      return out;
    },
    async set(items) {
      const changes = {};
      for (const [key, nextVal] of Object.entries(items)) {
        const oldVal = store[key];
        store[key] = structuredClone(nextVal);
        changes[key] = { oldValue: structuredClone(oldVal), newValue: structuredClone(nextVal) };
      }
      if (onChanged && Object.keys(changes).length > 0) {
        await onChanged.dispatch(changes, areaName);
      }
    },
    async remove(keys) {
      const keyList = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const key of keyList) {
        if (Object.prototype.hasOwnProperty.call(store, key)) {
          changes[key] = { oldValue: structuredClone(store[key]), newValue: undefined };
          delete store[key];
        }
      }
      if (onChanged && Object.keys(changes).length > 0) {
        await onChanged.dispatch(changes, areaName);
      }
    }
  };
}

function matchOriginPattern(urlString, originPattern) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  const m = originPattern.match(/^(\*|https?):\/\/([^/]+)\/(.*)$/);
  if (!m) return false;
  const [, scheme, hostPattern] = m;
  if (scheme !== "*" && parsed.protocol !== `${scheme}:`) return false;
  const hostname = parsed.hostname.toLowerCase();
  if (hostPattern === "*") return true;
  if (hostPattern.startsWith("*.")) {
    const base = hostPattern.slice(2).toLowerCase();
    return hostname === base || hostname.endsWith(`.${base}`);
  }
  return hostname === hostPattern.toLowerCase();
}

function createChromeMock(options = {}) {
  const storageOnChanged = createEventTarget();
  const syncArea = createStorageArea(options.syncData || {}, storageOnChanged, "sync");
  const localArea = createStorageArea(options.localData || {}, storageOnChanged, "local");
  const grantedOrigins = new Set(options.grantedOrigins || []);
  const registeredScripts = new Map();
  const tabs = options.tabs ? structuredClone(options.tabs) : [];
  const executedScripts = [];
  const sentTabMessages = [];
  const runtimeListeners = createEventTarget();
  const permissionsOnAdded = createEventTarget();
  const permissionsOnRemoved = createEventTarget();
  const tabsOnUpdated = createEventTarget();
  const onInstalled = createEventTarget();
  const onStartup = createEventTarget();

  const chrome = {
    runtime: {
      lastError: null,
      onInstalled,
      onStartup,
      onMessage: {
        addListener: runtimeListeners.addListener.bind(runtimeListeners),
        removeListener: runtimeListeners.removeListener.bind(runtimeListeners),
        async sendMessage(message, sender = {}) {
          return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
              if (!settled) {
                settled = true;
                reject(new Error(`Message listener kept channel open without calling sendResponse for ${message?.type}`));
              }
            }, 300);
            const sendResponse = (res) => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(res);
              }
            };
            runtimeListeners.dispatch(message, sender, sendResponse).then((results) => {
              if (!settled && !results.includes(true)) {
                settled = true;
                clearTimeout(timer);
                resolve(undefined);
              }
            });
          });
        }
      },
      sendMessage(message, cb) {
        if (options.onRuntimeSendMessage) {
          Promise.resolve(options.onRuntimeSendMessage(message)).then((res) => {
            if (cb) cb(res);
          });
          return Promise.resolve();
        }
        if (cb) cb(undefined);
        return Promise.resolve(undefined);
      }
    },
    storage: {
      sync: syncArea,
      local: localArea,
      onChanged: storageOnChanged
    },
    permissions: {
      onAdded: permissionsOnAdded,
      onRemoved: permissionsOnRemoved,
      async contains({ origins = [] }, cb) {
        const ok = origins.every((reqOrigin) =>
          Array.from(grantedOrigins).some((g) => {
            if (g === reqOrigin) return true;
            // Check wildcard equivalence e.g. *://example.com/* covers https://example.com/*
            const reqHost = reqOrigin.replace(/^(\*|https?):\/\//, "").replace(/\/.*$/, "");
            const gScheme = g.split("://")[0];
            const reqScheme = reqOrigin.split("://")[0];
            if (gScheme !== "*" && gScheme !== reqScheme) return false;
            const gHost = g.replace(/^(\*|https?):\/\//, "").replace(/\/.*$/, "");
            if (gHost === reqHost) return true;
            if (gHost.startsWith("*.")) {
              const base = gHost.slice(2);
              const targetBase = reqHost.startsWith("*.") ? reqHost.slice(2) : reqHost;
              return targetBase === base || targetBase.endsWith(`.${base}`);
            }
            return false;
          })
        );
        if (cb) cb(ok);
        return ok;
      },
      async request({ origins = [] }, cb) {
        const allow = options.onPermissionRequest ? await options.onPermissionRequest(origins) : true;
        if (allow) {
          for (const o of origins) grantedOrigins.add(o);
          await permissionsOnAdded.dispatch({ origins });
        }
        if (cb) cb(allow);
        return allow;
      },
      async remove({ origins = [] }, cb) {
        for (const o of origins) grantedOrigins.delete(o);
        await permissionsOnRemoved.dispatch({ origins });
        if (cb) cb(true);
        return true;
      }
    },
    tabs: {
      onUpdated: tabsOnUpdated,
      async query(queryInfo = {}) {
        return tabs.filter((t) => {
          if (queryInfo.active && !t.active) return false;
          return true;
        });
      },
      async sendMessage(tabId, message) {
        sentTabMessages.push({ tabId, message });
        if (options.onTabSendMessage) {
          return options.onTabSendMessage(tabId, message);
        }
        throw new Error("Receiving end does not exist.");
      }
    },
    scripting: {
      async registerContentScripts(scripts) {
        for (const s of scripts) {
          if (registeredScripts.has(s.id)) {
            throw new Error(`Duplicate script ID '${s.id}'`);
          }
          registeredScripts.set(s.id, structuredClone(s));
        }
      },
      async unregisterContentScripts({ ids = [] } = {}) {
        for (const id of ids) {
          if (!registeredScripts.has(id)) {
            throw new Error(`Nonexistent script ID '${id}'`);
          }
          registeredScripts.delete(id);
        }
      },
      async getRegisteredContentScripts() {
        return Array.from(registeredScripts.values());
      },
      async executeScript(injection) {
        const tab = tabs.find((t) => t.id === injection.target?.tabId);
        if (!tab) throw new Error("No tab with id");
        const hasPerm = Array.from(grantedOrigins).some((p) => matchOriginPattern(tab.url, p));
        if (!hasPerm) {
          throw new Error("Cannot access contents of the page.");
        }
        executedScripts.push(injection);
        if (options.onExecuteScript) {
          return options.onExecuteScript(injection, tab);
        }
        return [];
      }
    },
    _state: {
      grantedOrigins,
      registeredScripts,
      tabs,
      executedScripts,
      sentTabMessages,
      syncStore: syncArea._store,
      localStore: localArea._store
    }
  };

  return chrome;
}

function loadScriptsInContext(relativePaths, extraGlobals = {}) {
  const contextGlobals = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    TextEncoder,
    TextDecoder,
    crypto: globalThis.crypto,
    ...extraGlobals
  };
  contextGlobals.globalThis = contextGlobals;
  contextGlobals.self = contextGlobals;

  const context = vm.createContext(contextGlobals);

  contextGlobals.importScripts = (...paths) => {
    for (const relPath of paths) {
      const fullPath = path.join(ROOT_DIR, relPath);
      const code = fs.readFileSync(fullPath, "utf8");
      vm.runInContext(code, context, { filename: fullPath });
    }
  };

  for (const relPath of relativePaths) {
    const fullPath = path.join(ROOT_DIR, relPath);
    const code = fs.readFileSync(fullPath, "utf8");
    vm.runInContext(code, context, { filename: fullPath });
  }

  return context;
}

module.exports = {
  ROOT_DIR,
  createChromeMock,
  loadScriptsInContext,
  matchOriginPattern
};
