/* Watch progress and account sync. Storage keys and payloads match the website,
   so the same account resumes across the site and the TV. */

let currentUser = null;

function readJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

const getHistory = () => {
  const list = readJson("watchHistory", []);
  return (Array.isArray(list) ? list : []).filter((i) => i && i.id && i.id !== "undefined" && i.id !== "null");
};

const autoplayOn = () => localStorage.getItem("autoplayEnabled") !== "false";

function setAutoplay(on) {
  localStorage.setItem("autoplayEnabled", String(on));
  pushProgress({ settings: { autoplayEnabled: on } });
}

function getLangPref(id, name) {
  const v = localStorage.getItem("langPref_" + id) || localStorage.getItem("langPref_" + name);
  return v === "dub" ? "dub" : "sub";
}

function setLangPref(id, mode) {
  localStorage.setItem("langPref_" + id, mode);
  pushProgress({ langPrefs: { ["langPref_" + id]: mode } });
}

async function pushProgress(delta, keepalive) {
  if (!currentUser || !authToken) return;
  try {
    await api("/api/account/progress", {
      method: "POST",
      body: Object.assign({ mode: "update" }, delta),
      keepalive: Boolean(keepalive),
    });
  } catch (e) {
    console.warn("Progress sync failed:", e.message);
  }
}

function sameShow(item, id, name) {
  const norm = (s) => String(s || "").trim().toLowerCase();
  const keys = [norm(id), norm(name || id)].filter(Boolean);
  return Boolean(item) && (keys.includes(norm(item.id)) || keys.includes(norm(item.name)));
}

function findHistory(id, name, list) {
  return (Array.isArray(list) ? list : getHistory()).find((i) => sameShow(i, id, name)) || null;
}

function addHistory(id, name, ep) {
  const history = getHistory().filter((i) => !sameShow(i, id, name));
  history.unshift({ id, name: name || id, ep });
  if (history.length > 15) history.pop();
  localStorage.setItem("watchHistory", JSON.stringify(history));
  pushProgress({ watchHistory: history });
}

function removeHistory(item) {
  const history = getHistory().filter((i) => !sameShow(i, item.id, item.name));
  localStorage.setItem("watchHistory", JSON.stringify(history));
  const prefixes = Array.from(new Set([item.id, item.name].filter(Boolean))).map((k) => "save_" + k + "_");
  Object.keys(localStorage)
    .filter((k) => prefixes.some((p) => k.startsWith(p)))
    .forEach((k) => localStorage.removeItem(k));
  pushProgress({ watchHistory: history, clearEpisodePrefixes: prefixes });
}

function timeKeys(id, name, ep) {
  return Array.from(new Set([id, name].filter(Boolean))).map((k) => "save_" + k + "_" + ep);
}

/* `times` is a cloud episodeTimes map; without it the TV's own copy is read. */
function getSavedTime(id, name, ep, times) {
  for (const key of timeKeys(id, name, ep)) {
    const v = parseFloat(times ? times[key] : localStorage.getItem(key));
    if (v > 0) return v;
  }
  return 0;
}

function storeTime(id, name, ep, seconds) {
  timeKeys(id, name, ep).forEach((k) => localStorage.setItem(k, seconds));
}

function uploadTime(id, name, ep, seconds, keepalive) {
  if (!(seconds > 0)) return;
  const map = {};
  timeKeys(id, name, ep).forEach((k) => { map[k] = Math.round(seconds * 100) / 100; });
  pushProgress({ episodeTimes: map }, keepalive);
}

function clearSavedTime(id, name, ep) {
  const keys = timeKeys(id, name, ep).filter((k) => localStorage.getItem(k) !== null);
  if (!keys.length) return;
  keys.forEach((k) => localStorage.removeItem(k));
  pushProgress({ deletedEpisodeTimes: keys });
}

/* ---------------- Local snapshot <-> account ---------------- */
const isProgressKey = (k) => k.startsWith("save_") || k.startsWith("langPref_") || k.startsWith("season_tracker_");

function collectProgress() {
  const out = {
    watchHistory: getHistory(), episodeTimes: {}, langPrefs: {}, seasonTrackers: {},
    settings: { autoplayEnabled: autoplayOn() },
  };
  Object.keys(localStorage).forEach((k) => {
    if (k.startsWith("save_")) {
      const v = parseFloat(localStorage.getItem(k));
      if (v > 0) out.episodeTimes[k] = v;
    } else if (k.startsWith("langPref_")) {
      out.langPrefs[k] = localStorage.getItem(k);
    } else if (k.startsWith("season_tracker_")) {
      out.seasonTrackers[k] = readJson(k, {});
    }
  });
  return out;
}

function clearLocalProgress() {
  Object.keys(localStorage).filter(isProgressKey).forEach((k) => localStorage.removeItem(k));
  localStorage.removeItem("watchHistory");
  localStorage.removeItem("progressOwnerUser");
}

function applyProgress(progress) {
  if (!progress || !currentUser) return;
  clearLocalProgress();
  if (Array.isArray(progress.watchHistory)) {
    localStorage.setItem("watchHistory", JSON.stringify(progress.watchHistory));
  }
  Object.entries(progress.episodeTimes || {}).forEach(([k, v]) => {
    if (k.startsWith("save_") && Number(v) > 0) localStorage.setItem(k, v);
  });
  Object.entries(progress.langPrefs || {}).forEach(([k, v]) => {
    if (k.startsWith("langPref_")) localStorage.setItem(k, v);
  });
  Object.entries(progress.seasonTrackers || {}).forEach(([k, v]) => {
    if (k.startsWith("season_tracker_")) localStorage.setItem(k, JSON.stringify(v));
  });
  if (progress.settings && typeof progress.settings.autoplayEnabled === "boolean") {
    localStorage.setItem("autoplayEnabled", String(progress.settings.autoplayEnabled));
  }
  localStorage.setItem("progressOwnerUser", currentUser.username);
}

async function fetchCloudProgress() {
  if (!currentUser) return null;
  try {
    return (await api("/api/account/progress")).progress;
  } catch (e) {
    return null;
  }
}

async function refreshProgress() {
  applyProgress(await fetchCloudProgress());
}

/* ---------------- Sign in / out ---------------- */
function setSession(user, token) {
  currentUser = user;
  authToken = token || "";
  if (authToken) localStorage.setItem("syncwatch_token", authToken);
  else localStorage.removeItem("syncwatch_token");
  $("#account-label").textContent = user ? user.username : "Sign In";
}

/* Throws when the server cannot be reached. */
async function initSession() {
  const data = await api("/api/auth/me");
  if (data.authenticated) {
    setSession(data.user, authToken);
    applyProgress(data.progress);
  } else {
    setSession(null, "");
  }
}

async function signIn(kind, username, password) {
  // Progress made while signed out is merged into the account; another user's is not.
  const anonymous = !localStorage.getItem("progressOwnerUser");
  const data = await api("/api/auth/" + kind, {
    method: "POST",
    body: { username, password, localProgress: anonymous ? collectProgress() : undefined },
  });
  setSession(data.user, data.token);
  applyProgress(data.progress);
}

async function signOut() {
  try { await api("/api/auth/logout", { method: "POST" }); } catch (e) { /* signing out locally anyway */ }
  clearLocalProgress();
  setSession(null, "");
}
