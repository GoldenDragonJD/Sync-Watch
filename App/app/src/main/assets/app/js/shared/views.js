/* Browse screens: home, show page, library, rooms, account, settings. */

const view = () => $("#view");
let cachedMap = {};
let libraryList = [];
let viewName = "home";
let viewSeq = 0;              // guards against slow responses painting a newer view
let lastBrowse = "home";
let homeQuery = "";
let homeResults = null;
let season = null;            // {season, year}
const memory = {};            // view -> {top, key}, restored on the way back

const posterSrc = (show) =>
  show.poster_url || (show.image ? "/api/image_proxy?url=" + encodeURIComponent(show.image) : "");

const cacheInfo = (key) => (key && cachedMap[key]) || null;
const isCached = (key) => Boolean(cacheInfo(key) && cacheInfo(key).total > 0);

function poster(src) {
  const img = src ? h("img", { src, alt: "", loading: "lazy" }) : null;
  if (img) img.addEventListener("error", () => img.remove());
  return h("div", { class: "poster" }, img);
}

/* A card with a "more" button; long-press, right-click or the remote's Menu open the same menu. */
function showCard(show, id, subtitle, onSelect, tags) {
  const menu = (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    cardMenu(show, id);
  };
  const el = h("div", {
    class: "focusable card", role: "button", tabindex: "0", "data-key": id, onclick: onSelect, oncontextmenu: menu,
  },
    poster(posterSrc(show)),
    h("h3", null, show.name || "Unknown Title"),
    h("p", null, subtitle),
    h("div", { class: "tags" },
      tags || null,
      isCached(id) ? h("span", { class: "badge" }, "✓ CACHED") : null),
    h("button", { class: "more", "aria-label": "Options", onclick: menu }, "⋮"));
  el.tvMenu = () => menu();
  return el;
}

async function cardMenu(show, id) {
  const action = await choose(show.name, [
    { label: "Open", value: "open", primary: true },
    { label: Platform.canDownload ? "Download episodes" : "Save episodes to server cache", value: "download" },
    isCached(id) ? { label: "Delete from server cache", value: "delete" } : null,
  ].filter(Boolean));
  if (action === "open") openShow(id, show.name, show.image);
  else if (action === "download") openShow(id, show.name, show.image, { select: true });
  else if (action === "delete") deleteCached(id, show.name);
}

async function deleteCached(id, name) {
  const ok = await choose("Delete cached episodes?", [
    { label: "Delete", value: true }, { label: "Keep", value: false, primary: true },
  ], "All cached episodes of " + name + " will be removed from the server.");
  if (!ok) return;
  try {
    await api("/api/library/anime/" + encodeURIComponent(id), { method: "DELETE" });
    await loadLibraryData();
    if (viewName === "library") showView("library");
    toast("Deleted from server cache.");
  } catch (e) {
    toast(e.message);
  }
}

async function loadLibraryData() {
  try {
    const data = await api("/api/library");
    cachedMap = data.cached_map || {};
    libraryList = data.anime || [];
    const badge = $("#library-badge");
    badge.textContent = libraryList.length;
    badge.classList.toggle("hidden", !libraryList.length);
    return data;
  } catch (e) {
    return null;
  }
}

/* ---------------- View switching ---------------- */
function focusKeyIn(root, key) {
  const el = key && $$("[data-key]", root).find((e) => e.dataset.key === String(key));
  if (el) Nav.focus(el);
  return Boolean(el);
}

const focusedKey = () => (Nav.current() ? Nav.current().dataset.key : null);

/* restore: true returns to where the user left this view. key: what to focus with a remote. */
function showView(name, restore, key) {
  const same = viewName === name;
  const saved = (restore && memory[name]) || {};
  const top = same ? view().scrollTop : saved.top || 0;
  const focusKey = key || (same ? focusedKey() : saved.key);
  viewName = name;
  viewSeq++;
  if (name === "home" || name === "library") lastBrowse = name;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  view().replaceChildren();
  view().scrollTop = 0;
  ({ home: renderHome, library: renderLibrary, rooms: renderRooms, account: renderAccount, settings: renderSettings }[name])(top, focusKey);
  view().scrollTop = Math.max(top, view().scrollTop);
}

/* ---------------- Home ---------------- */
function currentSeason() {
  const now = new Date();
  const m = now.getMonth();
  const name = m >= 2 && m <= 4 ? "SPRING" : m >= 5 && m <= 7 ? "SUMMER" : m >= 8 && m <= 10 ? "FALL" : "WINTER";
  return { season: name, year: now.getFullYear() };
}

function renderHome(top, focusKey) {
  season = season || currentSeason();
  const search = (query) => {
    if (roomSyncActive()) socket.emit("search_action", { query });
    runSearch(query);
  };
  const content = h("div", null);
  view().append(
    h("div", { class: "search-row" }, Platform.searchControls(homeQuery, search),
      homeResults ? btn("Clear", () => { homeQuery = ""; homeResults = null; showView("home", false, "search"); }) : null),
    content);
  if (homeResults) renderResults(content);
  else {
    renderContinue(content);
    renderSeason(content, top, focusKey);
  }
  if (!focusKeyIn(view(), focusKey)) Nav.focus($('[data-key="search"]', view()));
}

async function runSearch(query) {
  homeQuery = query;
  homeResults = null;
  showView("home");
  const seq = viewSeq;
  view().replaceChildren(h("h2", { class: "section" }, "Searching for “" + query + "”…"));
  let results;
  try {
    results = await api("/api/search/" + encodeURIComponent(query));
  } catch (e) {
    toast("Search failed: " + e.message);
    results = [];
  }
  if (seq !== viewSeq) return;
  homeResults = results;
  showView("home");
  view().scrollTop = 0;
  Nav.focus($(".card", view()) || $('[data-key="search"]', view()));
}

function renderResults(root) {
  root.append(h("h2", { class: "section" }, "Results"));
  if (!homeResults.length) {
    root.append(h("p", { class: "muted" }, "No shows found."));
    return;
  }
  root.append(h("div", { class: "grid" }, homeResults.map((show) => {
    const id = show.name || show._id;
    const eps = show.availableEpisodes || {};
    const total = eps.sub !== "?" ? eps.sub : eps.dub !== "?" ? eps.dub : null;
    return showCard(show, id, total ? total + " episodes" : "View episodes",
      () => openShow(id, show.name, show.image));
  })));
}

function renderContinue(root) {
  const history = getHistory();
  if (!history.length) return;
  root.append(
    h("h2", { class: "section" }, "Continue Watching"),
    h("div", { class: "hscroll" }, history.map((item) => {
      const key = item.name || item.id;
      const resume = () => openShow(key, item.name, "", { ep: item.ep, play: true });
      const menu = async (e) => {
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        const action = await choose(item.name, [
          { label: "Resume episode " + item.ep, value: "play", primary: true },
          { label: "Show all episodes", value: "open" },
          { label: "Remove from watch history", value: "remove" },
        ]);
        if (action === "play") resume();
        else if (action === "open") openShow(key, item.name);
        else if (action === "remove") { removeHistory(item); showView("home"); }
      };
      const card = h("div", {
        class: "focusable history-card", role: "button", tabindex: "0", "data-key": "cw:" + key,
        onclick: resume, oncontextmenu: menu,
      },
        h("h4", null, item.name),
        h("span", { class: "badge new" }, "Episode " + item.ep), " ",
        isCached(key) ? h("span", { class: "badge" }, "✓") : null,
        h("button", { class: "more", "aria-label": "Options", onclick: menu }, "⋮"));
      card.tvMenu = () => menu();
      return card;
    })),
    h("p", { class: "muted small tv-only" }, "Press ☰ Menu on a show for more options."));
}

function renderSeason(root, top, focusKey) {
  const now = currentSeason();
  const title = h("h2", { class: "section" }, "Seasonal Releases");
  const grid = h("div", { class: "grid" });
  const pick = (patch, key) => { season = Object.assign({}, season, patch); showView("home", false, key); };
  const chip = (label, on, key, fn) => {
    const el = btn(label, fn, on ? "on" : "");
    el.dataset.key = key;
    return el;
  };
  root.append(
    title,
    h("div", { class: "season-bar" },
      h("div", { class: "chips" },
        ["WINTER", "SPRING", "SUMMER", "FALL"].map((s) =>
          chip(s[0] + s.slice(1).toLowerCase(), season.season === s, "season:" + s, () => pick({ season: s }, "season:" + s)))),
      h("div", { class: "chips" },
        chip("◀ " + (season.year - 1), false, "year:prev", () => pick({ year: season.year - 1 }, "year:prev")),
        h("strong", null, String(season.year)),
        season.year <= now.year
          ? chip((season.year + 1) + " ▶", false, "year:next", () => pick({ year: season.year + 1 }, "year:next")) : null,
        chip("Force update", false, "force", forceUpdate))),
    grid);
  loadSeason(grid, title, top, focusKey);
}

async function forceUpdate() {
  toast("Updating the season list…");
  try {
    await api("/api/seasonal/force_update?year=" + season.year + "&season=" + season.season, { method: "POST" });
    if (viewName === "home") showView("home", false, "force");
  } catch (e) {
    toast("Update failed: " + e.message);
  }
}

async function loadSeason(grid, title, top, focusKey) {
  const seq = viewSeq;
  const { season: name, year } = season;
  grid.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  let list;
  try {
    list = (await api("/api/seasonal?year=" + year + "&season=" + name)).data || [];
  } catch (e) {
    if (seq === viewSeq) grid.replaceChildren(h("p", { class: "error" }, "Error loading season."));
    return;
  }
  if (seq !== viewSeq) return;

  // Same "NEW" tracking as the website: flag shows whose episode counts grew.
  const trackerKey = "season_tracker_" + name + "_" + year;
  const tracker = readJson(trackerKey, {});
  const updated = {};
  list = list.map((anime) => {
    const id = anime._id || anime.name;
    const eps = anime.availableEpisodes || {};
    const sub = parseInt(eps.sub, 10) || 0;
    const dub = parseInt(eps.dub, 10) || 0;
    const old = tracker[id];
    const isNew = Boolean(old && (sub > old.sub || dub > old.dub || old.isNew));
    updated[id] = { sub, dub, isNew };
    return Object.assign({}, anime, { isNew, id });
  });
  localStorage.setItem(trackerKey, JSON.stringify(updated));
  pushProgress({ seasonTrackers: { [trackerKey]: updated } });
  list.sort((a, b) => Number(b.isNew) - Number(a.isNew));

  title.textContent = name[0] + name.slice(1).toLowerCase() + " " + year + " Releases";
  const count = (v) => (v === undefined || v === null || v === "?" ? "-" : v);
  grid.replaceChildren(...list.map((anime) => {
    const eps = anime.availableEpisodes || {};
    return showCard(anime, anime.id, "Sub: " + count(eps.sub) + " | Dub: " + count(eps.dub), () => {
      if (updated[anime.id].isNew) {
        updated[anime.id].isNew = false;
        localStorage.setItem(trackerKey, JSON.stringify(updated));
        pushProgress({ seasonTrackers: { [trackerKey]: updated } });
      }
      if (anime._id) openShow(anime._id, anime.name, anime.image);
      else runSearch(anime.name);
    }, anime.isNew ? h("span", { class: "badge new" }, "NEW") : null);
  }));
  if (!list.length) grid.append(h("p", { class: "muted" }, "No releases found for this season."));
  // The grid arrives late, so restore the scroll position now that it has its height.
  if (top && view().scrollTop < top) view().scrollTop = top;
  // Only reclaim focus if the user has not moved since the screen opened.
  const active = Nav.current();
  if (focusKey && (!active || active.dataset.key === "search")) focusKeyIn(grid, focusKey);
}

/* ---------------- Show page ---------------- */
let show = null; // {id, name, image, data, mode, page, selecting, selected}

async function openShow(id, name, image, options) {
  const opts = options || {};
  if (viewName !== "show") memory[viewName] = { top: view().scrollTop, key: focusedKey() };
  viewName = "show";
  const seq = ++viewSeq;
  $$(".tab").forEach((t) => t.classList.remove("active"));
  view().scrollTop = 0;
  view().replaceChildren(h("h2", { class: "section" }, "Loading episodes of " + name + "…"));

  await refreshProgress();
  let data;
  try {
    data = await api("/api/" + encodeURIComponent(id) + "/episodes");
  } catch (e) {
    if (seq !== viewSeq) return;
    view().replaceChildren(h("p", { class: "error" }, "Error loading episodes: " + e.message),
      h("div", { class: "row" }, btn("Retry", () => openShow(id, name, image, opts), "primary"), btn("Back", leaveShow)));
    Nav.focusFirst(view());
    return;
  }
  if (seq !== viewSeq) return;

  let mode = getLangPref(id, name);
  if (!(data[mode] || []).length) mode = mode === "sub" ? "dub" : "sub";
  const saved = findHistory(id, name);
  show = {
    id, name, image: image || "", data, mode,
    selecting: Boolean(opts.select), selected: new Set(), page: null,
  };
  const ep = String(opts.ep || (saved && saved.ep) || 1);
  renderShow(ep);
  // In a sync room everyone moves into the episode together, like on the website.
  if (opts.play || (roomSyncActive() && !opts.select && !opts.noPlay)) {
    if (roomSyncActive() && !opts.remote) socket.emit("load_show_action", { showId: id, showName: name, targetEpNum: ep });
    const eps = episodes();
    if (eps.length) Player.open(eps.includes(ep) ? ep : eps[0], { remote: opts.remote });
  }
}

const episodes = () => (show.data[show.mode] || []).map(String);

const isEpisodeCached = (ep) => {
  const own = show.data.cached && show.data.cached[show.mode];
  const lib = cacheInfo(show.id) || cacheInfo(show.name);
  return Boolean((own && own.includes(ep)) || (lib && lib[show.mode] && lib[show.mode].includes(ep)));
};

const PAGE = 100;

function renderShow(focusEp) {
  const eps = episodes();
  const saved = findHistory(show.id, show.name);
  const resume = String((saved && saved.ep) || focusEp || "");
  const target = eps.includes(resume) ? resume : eps[0];
  if (show.page === null) show.page = Math.max(0, Math.floor(eps.indexOf(String(focusEp || target)) / PAGE));

  const keep = focusedKey();
  const main = h("div", { class: "show-main" });
  const actions = h("div", { class: "row" });
  const redraw = () => renderShow();
  const action = (key, label, fn, cls) => {
    const el = btn(label, fn, cls);
    el.dataset.key = key;
    return el;
  };
  const src = show.image ? "/api/image_proxy?url=" + encodeURIComponent(show.image)
    : "/api/library/poster/" + encodeURIComponent(show.id);

  if (!show.selecting) {
    if (target) {
      const time = getSavedTime(show.id, show.name, target);
      actions.append(action("play", "▶ " + (saved ? "Resume" : "Play") + " episode " + target +
        (time > 5 ? " (" + formatTime(time) + ")" : ""), () => playFromShow(target), "primary"));
    }
    actions.append(
      action("mode", "Audio: " + show.mode.toUpperCase(), () => {
        show.mode = show.mode === "sub" ? "dub" : "sub";
        setLangPref(show.id, show.mode);
        show.page = null;
        redraw();
      }),
      action("select", Platform.canDownload ? "⬇ Download" : "⬇ Save to server", () => { show.selecting = true; redraw(); }));
  } else {
    const pickAll = (filter) => { eps.filter(filter).forEach((e) => show.selected.add(e)); redraw(); };
    const chosen = () => Array.from(show.selected);
    actions.append(
      action("go", "To server (" + show.selected.size + ")", () => requestEpisodes(chosen(), "cache"), "primary"),
      Platform.canDownload
        ? action("local", "To this device (" + show.selected.size + ")", () => requestEpisodes(chosen(), "local"), "primary") : "",
      action("all", "Select all", () => pickAll(() => true)),
      action("uncached", "Select uncached", () => pickAll((e) => !isEpisodeCached(e))),
      action("none", "Clear", () => { show.selected.clear(); redraw(); }),
      action("done", "Done", () => { show.selecting = false; show.selected.clear(); redraw(); }));
  }

  if (eps.length > PAGE) {
    const pages = h("div", { class: "row", style: "margin-top:14px" });
    for (let p = 0; p * PAGE < eps.length; p++) {
      pages.append(action("page" + p, eps[p * PAGE] + "–" + eps[Math.min(eps.length, (p + 1) * PAGE) - 1],
        () => { show.page = p; redraw(); }, p === show.page ? "on" : ""));
    }
    main.append(pages);
  }

  const grid = h("div", { class: "ep-grid" });
  eps.slice(show.page * PAGE, (show.page + 1) * PAGE).forEach((ep) => {
    const cls = ["focusable ep-btn", ep === target && !show.selecting ? "active" : "",
      isEpisodeCached(ep) ? "cached-ep" : "", show.selected.has(ep) ? "selected" : ""].join(" ");
    grid.append(h("button", {
      class: cls, "data-key": "ep" + ep,
      onclick: () => {
        if (!show.selecting) return playFromShow(ep);
        if (!show.selected.delete(ep)) show.selected.add(ep);
        redraw();
      },
    }, ep));
  });
  if (!eps.length) grid.append(h("p", { class: "muted" }, "No episodes found for this mode."));
  main.append(grid);

  view().replaceChildren(h("div", { class: "show" },
    h("div", { class: "show-side" }, poster(src)),
    h("div", { class: "show-title" }, h("h2", null, show.name), h("p", { class: "muted" }, eps.length + " episodes")),
    h("div", { class: "show-actions" }, actions), main));
  if (!focusKeyIn(view(), keep)) Nav.focus($(".btn.primary", view()) || $(".btn", view()));
}

function playFromShow(ep) {
  if (roomSyncActive()) socket.emit("load_show_action", { showId: show.id, showName: show.name, targetEpNum: ep });
  Player.open(ep, {});
}

function leaveShow() {
  showView(lastBrowse, true);
}

/* target "cache" keeps episodes on the server; "local" also saves the MP4 to this device. */
async function requestEpisodes(list, target) {
  if (!list.length) return toast("Select at least one episode first.");
  try {
    const data = await api("/api/downloads/start", {
      method: "POST",
      body: { anime_id: show.id, anime_name: show.name, image: show.image, mode: show.mode, target, episodes: list },
    });
    const jobs = data.jobs || [];
    if (target === "local") DeviceDownloads.add(jobs);
    toast(jobs.length + " episode(s) queued. " + (target === "local"
      ? "Keep the app open; each one is saved to Downloads when the server has it ready."
      : "Progress is shown in Library."), 6000);
    show.selecting = false;
    show.selected.clear();
    renderShow();
  } catch (e) {
    toast(e.message);
  }
}

/* Jobs this device asked for. Saved to storage so they survive an app restart. */
const DeviceDownloads = (() => {
  const KEY = "phoneDownloads"; // name kept so queued downloads survive the update
  let timer = null;
  const read = () => readJson(KEY, []);
  const write = (ids) => localStorage.setItem(KEY, JSON.stringify(ids));

  async function check() {
    timer = null;
    let ids = read();
    if (!ids.length) return;
    try {
      const jobs = (await api("/api/downloads/status")).jobs || [];
      ids = ids.filter((id) => {
        const job = jobs.find((j) => j.job_id === id);
        if (!job || job.status === "failed" || job.status === "cancelled") return false;
        if (job.status !== "completed" || !job.download_url) return true;
        const name = job.display_name + " - Episode " + job.episode_num + " (" + job.mode + ").mp4";
        if (window.Native) Native.download(job.download_url, name);
        toast("Saving " + name + " to Downloads");
        return false;
      });
      write(ids);
    } catch (e) { /* server unreachable: try again */ }
    watch();
  }

  function watch() {
    if (!timer && read().length) timer = setTimeout(check, 2000);
  }

  return {
    watch,
    add(jobs) {
      write(Array.from(new Set(read().concat(jobs.map((j) => j.job_id)))));
      watch();
    },
  };
})();

/* ---------------- Library and server downloads ---------------- */
const RUNNING = ["queued", "downloading", "remuxing"];

const formatBytes = (n) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return (n || 0).toFixed(i ? 1 : 0) + " " + units[i];
};

async function renderLibrary(top, focusKey) {
  const seq = viewSeq;
  const jobsBox = h("div", null);
  const grid = h("div", { class: "grid" });
  const storage = h("p", { class: "muted small" });
  view().append(jobsBox, h("h2", { class: "section" }, "Local Library"), storage, h("div", { style: "height:10px" }), grid);
  const data = await loadLibraryData();
  if (seq !== viewSeq) return;
  const s = data && data.storage;
  if (s && s.cache_size_bytes !== undefined) storage.textContent = "Server cache: " + formatBytes(s.cache_size_bytes);
  grid.replaceChildren(...libraryList.map((a) =>
    showCard(a, a._id, a.cached_count + " cached • " + formatBytes(a.total_size_bytes),
      () => openShow(a._id, a.name, a.image))));
  if (!libraryList.length) {
    grid.replaceWith(h("p", { class: "muted" }, "Nothing cached yet. Save episodes from a show to watch them offline."));
  }
  if (top) view().scrollTop = top;
  if (!focusKeyIn(view(), focusKey)) Nav.focus($(".card", view()) || $(".tab.active"));
  pollDownloads(jobsBox, seq, false);
}

const withKey = (key, el) => { el.dataset.key = key; return el; };

async function pollDownloads(box, seq, hadRunning) {
  let jobs = [];
  try { jobs = (await api("/api/downloads/status")).jobs || []; } catch (e) { /* retry next tick */ }
  if (seq !== viewSeq) return;
  const running = jobs.some((j) => RUNNING.includes(j.status));
  if (hadRunning && !running) return showView("library");
  const post = (path, method) => async () => {
    try { await api(path, { method: method || "POST", body: {} }); } catch (e) { toast(e.message); }
  };
  const keep = Nav.current() && box.contains(Nav.current()) && focusedKey();
  const firstPaint = !box.childElementCount;
  box.replaceChildren();
  if (jobs.length) {
    box.append(h("h2", { class: "section" }, "Server downloads"), h("div", { class: "stack" },
      jobs.slice(0, 12).map((j) => {
        const active = RUNNING.includes(j.status);
        const retry = j.status === "failed" || j.status === "cancelled";
        const id = encodeURIComponent(j.job_id);
        return h("div", { class: "line job" },
          h("span", null, j.display_name + " • Ep " + j.episode_num + " " + j.mode.toUpperCase()),
          h("div", { class: "row", style: "justify-content:space-between" },
            h("span", { class: "muted" }, j.status + (active ? " " + Math.round(j.progress || 0) + "%" : "")),
            withKey("job" + j.job_id, btn(active ? "Cancel" : retry ? "Retry" : "Dismiss",
              active ? post("/api/downloads/cancel/" + id)
                : retry ? post("/api/downloads/retry/" + id) : post("/api/downloads/" + id, "DELETE")),
            )));
      }),
      btn("Clear finished", post("/api/downloads/clear"))));
    if (keep) focusKeyIn(box, keep);
    else if (firstPaint) Nav.focus(Nav.current()); // the list pushed the focused card down
  }
  setTimeout(() => { if (seq === viewSeq) pollDownloads(box, seq, running); }, running ? 1500 : 5000);
}

/* ---------------- Account ---------------- */
function renderAccount() {
  if (!currentUser) {
    const user = textField("Username", "text");
    const pass = textField("Password", "password");
    const error = h("p", { class: "error" });
    const submit = async (kind) => {
      error.textContent = "";
      try {
        await signIn(kind, user.value.trim(), pass.value);
        Sync.authenticate();
        toast("Signed in as " + currentUser.username);
        showView("home");
      } catch (e) {
        error.textContent = e.message;
      }
    };
    view().append(h("form", { class: "panel stack", onsubmit: (e) => { e.preventDefault(); submit("login"); } },
      h("h3", null, "Sign in to sync your progress"), user, pass,
      h("button", { class: "focusable btn primary" }, "Sign In"),
      btn("Create Account", () => submit("register")),
      error));
    Nav.focus(user);
    return;
  }
  const p = collectProgress();
  const current = textField("Current password", "password");
  const next = textField("New password", "password");
  view().append(
    h("div", { class: "panel stack" },
      h("h3", null, currentUser.username + (currentUser.is_admin ? " (admin)" : "")),
      h("p", { class: "muted" }, p.watchHistory.length + " shows in Continue Watching • " +
        Object.keys(p.episodeTimes).length + " saved timestamps"),
      btn("Sync progress now", async () => { await refreshProgress(); showView("account"); toast("Progress synced."); }, "primary"),
      btn("Sign out", async () => { Sync.leave(); await signOut(); Sync.authenticate(); showView("account"); }),
      currentUser.is_admin ? h("p", { class: "muted small" }, "The Admin Dashboard is available on the website.") : null),
    h("div", { class: "panel stack" },
      h("h3", null, "Change password"), current, next,
      btn("Update password", async () => {
        try {
          await api("/api/account/password", { method: "POST", body: { currentPassword: current.value, newPassword: next.value } });
          current.value = next.value = "";
          toast("Password updated.");
        } catch (e) {
          toast(e.message);
        }
      })));
  Nav.focus($(".btn", view()));
}

/* ---------------- Sync rooms ---------------- */
function renderRooms() {
  if (!currentUser) {
    view().append(h("div", { class: "panel stack" },
      h("h3", null, "Watch together"),
      h("p", { class: "muted" }, "Sign in to create or join a Sync Room."),
      btn("Sign In", () => showView("account"), "primary")));
    Nav.focus($(".btn", view()));
    return;
  }
  const box = h("div", null);
  view().append(box);
  paintRooms(box);
  Sync.fetchRooms();
}

function paintRooms(box) {
  const keep = Nav.current() && box.contains(Nav.current()) && focusedKey();
  const mine = h("div", { class: "panel stack" });
  const room = Sync.room;
  if (room) {
    mine.append(
      h("h3", null, room.name + "  #" + room.room_id),
      withKey("sync", btn("Room sync: " + (Sync.enabled ? "On" : "Off"), () => Sync.toggle(), Sync.enabled ? "primary" : "")),
      ...(room.members || []).map((m) => h("div", { class: "line" },
        h("span", null, (m.is_host ? "👑 " : "") + m.username),
        h("span", { class: "muted small" }, m.status === "watching"
          ? (m.showName || "") + " Ep " + m.epNum + " • " + m.video_state : "browsing"))),
      withKey("leave", btn("Leave room", () => Sync.leave())));
  } else {
    mine.append(
      h("h3", null, "Watch together"),
      btn("Create a room", async () => {
        const name = await promptText("Room name", currentUser.username + "'s Watch Party", "text");
        if (name === null) return;
        const password = await choose("Room password?", [
          { label: "No password", value: "none", primary: true }, { label: "Set a password", value: "set" },
        ]);
        if (password === null) return;
        const secret = password === "set" ? await promptText("Room password", "", "password") : "";
        if (secret === null) return;
        Sync.create(name, secret);
      }, "primary"),
      btn("Join with a room code", async () => {
        const code = await promptText("Room code", "", "code");
        if (code) Sync.join(code.trim().toUpperCase());
      }));
  }
  const open = h("div", { class: "panel stack" }, h("h3", null, "Open rooms"),
    ...(Sync.rooms.length ? Sync.rooms.map((r) => withKey("room" + r.room_id, btn(
      (r.is_private ? "🔒 " : "") + r.name + " • " + r.member_count + " watching",
      async () => {
        if (room && room.room_id === r.room_id) return;
        const pass = r.is_private ? await promptText("Room password", "", "password") : "";
        if (pass === null) return;
        Sync.join(r.room_id, pass);
      }))) : [h("p", { class: "muted" }, "No open rooms.")]));
  box.replaceChildren(h("div", { class: "columns" }, mine, open));
  if (!focusKeyIn(box, keep) && !Nav.current()) Nav.focusFirst(box);
}

/* ---------------- Settings ---------------- */
function renderSettings(top, focusKey) {
  const toggle = (key, label, value, fn) => withKey(key, btn(label + ": " + value,
    () => { fn(); showView("settings", false, key); }, "field"));
  view().append(h("div", { class: "panel stack narrow" },
    h("h3", null, "Settings"),
    h("p", { class: "muted small" }, "Server: " + (window.Native ? Native.getServer() : location.origin)),
    withKey("server", btn("Change server", () => window.Native && Native.openSetup(), "field")),
    toggle("autoplay", "Autoplay next episode", autoplayOn() ? "On" : "Off", () => setAutoplay(!autoplayOn())),
    toggle("cc", "Subtitles", Player.subtitlesOn() ? "On" : "Off", () => Player.setSubtitles(!Player.subtitlesOn())),
    toggle("quality", "Video quality", Player.quality() === "auto" ? "Auto (saves data)" : "Highest",
      () => localStorage.setItem("videoQuality", Player.quality() === "auto" ? "max" : "auto"))));
  if (!focusKeyIn(view(), focusKey)) Nav.focus($(".field", view()));
}
