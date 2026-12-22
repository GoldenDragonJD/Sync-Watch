/* Full-screen player. Remote, touch, mouse and keyboard handling live in the input modules. */

const formatTime = (seconds) => {
  if (!(seconds >= 0)) return "00:00";
  const total = Math.floor(seconds);
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = String(total % 60).padStart(2, "0");
  return hh ? hh + ":" + String(mm).padStart(2, "0") + ":" + ss : String(mm).padStart(2, "0") + ":" + ss;
};

const Player = (() => {
  const video = $("#video");
  const viewEl = $("#player-view");
  const overlay = $("#video-overlay");
  const controls = $("#controls");
  const skipBtn = $("#skip-button");
  const bubble = $("#seek-bubble");
  const progress = $("#progress");

  const CONFLICT_PAUSE_MS = 30000;  // only compare with the cloud after a pause this long
  const CONFLICT_DIFF_SEC = 10;
  const UPLOAD_EVERY_MS = 5000;

  let isOpen = false;
  let ep = null;
  let hls = null;
  let fetchId = 0;
  let ready = false;          // true once the resume seek is done; no progress writes before that
  let skips = [];
  let activeSkip = null;
  let lastUpload = 0;
  let pausedAt = 0;
  let checkingConflict = false;
  let seekTarget = null;
  let seekTimer = null;
  let hideTimer = null;
  let bubbleTimer = null;
  let dragging = false;       // finger or mouse on the seek bar
  let failed = false;         // the stream could not be played; a tap or Select retries
  const hooks = {};
  const fire = (name, arg) => { if (hooks[name]) hooks[name](arg); };
  const expected = { play: false, pause: false }; // events caused by the room, not the user

  const subtitlesOn = () => localStorage.getItem("tvSubtitles") !== "off";

  function setSubtitles(on) {
    localStorage.setItem("tvSubtitles", on ? "on" : "off");
    const track = video.textTracks[video.textTracks.length - 1];
    if (track) track.mode = on ? "showing" : "disabled";
    paintButtons();
  }

  const quality = () => localStorage.getItem("videoQuality") || localStorage.getItem("tvQuality") || "max";

  function message(text) {
    overlay.textContent = text || "";
    overlay.classList.toggle("hidden", !text);
  }

  function paintButtons() {
    if (!isOpen) return;
    const eps = episodes();
    const i = eps.indexOf(ep);
    $("#prev-btn").disabled = i <= 0;
    $("#next-btn").disabled = i < 0 || i >= eps.length - 1;
    $("#play-btn").textContent = video.paused ? "▶" : "⏸";
    $("#mode-btn").textContent = show.mode.toUpperCase();
    $("#cc-btn").textContent = subtitlesOn() ? "CC on" : "CC off";
    $("#autoplay-btn").textContent = "Autoplay " + (autoplayOn() ? "on" : "off");
    $("#sync-btn").classList.toggle("hidden", !Sync.room);
    $("#sync-btn").textContent = "Sync " + (Sync.enabled ? "on" : "off");
  }

  /* ---- controls visibility ---- */
  const controlsVisible = () => !controls.classList.contains("hidden");

  function showControls() {
    controls.classList.remove("hidden");
    viewEl.classList.add("controls-up");
    paintButtons();
    armHide();
  }

  function armHide() {
    clearTimeout(hideTimer);
    if (!video.paused && !dragging) hideTimer = setTimeout(hideControls, 4000);
  }

  function hideControls() {
    clearTimeout(hideTimer);
    controls.classList.add("hidden");
    viewEl.classList.remove("controls-up");
    fire("hidden");
  }

  /* ---- saving ---- */
  function save(upload, keepalive) {
    if (!isOpen || !ready || video.ended || !(video.currentTime > 0)) return;
    storeTime(show.id, show.name, ep, video.currentTime);
    if (upload) {
      lastUpload = Date.now();
      uploadTime(show.id, show.name, ep, video.currentTime, keepalive);
    }
  }

  /* ---- playback ---- */
  function teardown() {
    if (hls) { hls.destroy(); hls = null; }
    video.onloadedmetadata = null;
    // Turn tracks off before removing them, or the line on screen can get stuck.
    Array.from(video.textTracks).forEach((t) => { t.mode = "disabled"; });
    video.querySelectorAll("track").forEach((t) => t.remove());
    video.removeAttribute("src");
    video.load();
  }

  async function open(nextEp, options) {
    const opts = options || {};
    save(true);
    ready = false;
    isOpen = true;
    ep = String(nextEp);
    const id = ++fetchId;
    pausedAt = 0;
    skips = [];
    setActiveSkip(null);
    seekTarget = null;
    failed = false;
    teardown();
    viewEl.classList.remove("hidden");
    fire("open");
    if (window.Native) Native.setPlayerMode(true);
    $$("#modal-root .modal-backdrop").forEach((m) => m.dismiss());
    hideControls();
    $("#player-title").textContent = show.name;
    $("#player-sub").textContent = "Episode " + ep + " • " + show.mode.toUpperCase();
    progress.value = 0;
    progress.style.setProperty("--played", "0%");
    progress.style.setProperty("--buffered", "0%");
    message("Loading stream…");
    paintButtons();
    addHistory(show.id, show.name, ep);

    let data;
    try {
      data = await api("/api/stream/" + encodeURIComponent(show.id) + "/" + encodeURIComponent(ep) + "?mode=" + show.mode);
      if (data.status !== "success" || !data.stream_url) throw new Error("Stream not found");
    } catch (e) {
      if (id !== fetchId) return;
      failed = true;
      message("Failed to load stream. " + retryHint());
      return;
    }
    if (id !== fetchId) return;

    const cached = Boolean(data.cached);
    const proxied = (url) => cached ? url : "/proxy?url=" + encodeURIComponent(url) +
      (data.referrer ? "&ref=" + encodeURIComponent(data.referrer) : "");

    const found = [];
    const s = data.skip || {};
    if (s.intro && s.intro.end > s.intro.start) found.push({ type: "op", start: s.intro.start, end: s.intro.end });
    if (s.outro && s.outro.end > s.outro.start) found.push({ type: "ed", start: s.outro.start, end: s.outro.end });
    skips = found;
    if (!found.length && data.mal_id && !cached) fetchSkipTimes(data.mal_id, ep, id);

    if (data.sub_url) {
      video.append(h("track", { kind: "subtitles", label: "English", srclang: "en", src: proxied(data.sub_url), default: true }));
    }

    const resumeAt = getSavedTime(show.id, show.name, ep);
    let started = false;
    const start = () => {
      if (id !== fetchId || started) return;
      started = true;
      ready = true;
      lastUpload = Date.now();
      setSubtitles(subtitlesOn());
      if (roomSyncActive() && Sync.room.member_count > 1) {
        message("Waiting for room members to buffer…");
        // The server resumes the room once everyone is ready; tap play to start anyway.
      } else {
        play();
      }
    };
    const resume = () => {
      if (id !== fetchId) return;
      let t = resumeAt;
      if (t > 0 && video.duration && t >= video.duration - 60) {
        clearSavedTime(show.id, show.name, ep);
        t = 0;
      }
      if (t > 0 && Math.abs(video.currentTime - t) > 1) {
        video.addEventListener("seeked", start, { once: true });
        video.currentTime = t;
        setTimeout(start, 600);
      } else {
        start();
      }
    };

    if (!cached && window.Hls && Hls.isSupported() && data.stream_url.includes(".m3u8")) {
      hls = new Hls({ startLevel: -1, maxBufferLength: 30, startPosition: resumeAt > 0 ? resumeAt : -1 });
      hls.loadSource(proxied(data.stream_url));
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, info) => {
        if (quality() !== "auto") hls.currentLevel = info.levels.length - 1;
        if (video.readyState >= 1) resume();
        else video.onloadedmetadata = resume;
      });
      let recoveries = 0;
      hls.on(Hls.Events.ERROR, (_e, info) => {
        if (!info.fatal) return;
        if (info.type === Hls.ErrorTypes.MEDIA_ERROR && recoveries++ < 2) hls.recoverMediaError();
        else {
          failed = true;
          message("Playback error. " + retryHint());
        }
      });
    } else {
      video.onloadedmetadata = resume;
      video.src = proxied(data.stream_url);
      video.load();
    }
  }

  const retryHint = () => (MODE === "tv" ? "Press Back, or Select to retry." : "Tap or click to retry.");

  function play() {
    pausedAt = 0;
    message("");
    const result = video.play();
    if (result) result.catch(() => message(MODE === "tv" ? "Press Select to play." : "Tap to play."));
  }

  /* Resuming after a long pause: ask if another device got further in the meantime. */
  async function requestPlay() {
    if (checkingConflict) return;
    const long = pausedAt && Date.now() - pausedAt >= CONFLICT_PAUSE_MS;
    if (!long || !currentUser || roomSyncActive() || !ready) return play();
    checkingConflict = true;
    const localEp = ep;
    const localTime = video.currentTime;
    const cloud = await fetchCloudProgress();
    checkingConflict = false;
    if (!isOpen || ep !== localEp) return;
    if (cloud) {
      const entry = findHistory(show.id, show.name, cloud.watchHistory);
      let cloudEp = localEp;
      let cloudTime = getSavedTime(show.id, show.name, localEp, cloud.episodeTimes);
      let differs = cloudTime > 0 && Math.abs(cloudTime - localTime) > CONFLICT_DIFF_SEC;
      if (!differs && entry && entry.ep && String(entry.ep) !== localEp) {
        cloudEp = String(entry.ep);
        cloudTime = getSavedTime(show.id, show.name, cloudEp, cloud.episodeTimes);
        differs = cloudTime > 0;
      }
      if (differs) {
        const choice = await choose("Where do you want to continue?", [
          { label: "This device: Episode " + localEp + " • " + formatTime(localTime), value: "local" },
          { label: "Account: Episode " + cloudEp + " • " + formatTime(cloudTime), value: "cloud", primary: true },
        ], "Your account has different progress for this show.");
        if (!choice) return;
        if (choice === "cloud") {
          applyProgress(cloud);
          if (cloudEp !== localEp) {
            ready = false; // do not overwrite the account with this device's older position
            return open(cloudEp, {});
          }
          userSeek(cloudTime);
        } else {
          addHistory(show.id, show.name, localEp);
          uploadTime(show.id, show.name, localEp, localTime);
        }
      }
    }
    play();
  }

  function toggle() {
    if (!ready) {
      if (failed) open(ep, {});
      return;
    }
    if (video.paused) requestPlay();
    else video.pause();
  }

  function userSeek(to) {
    video.currentTime = to;
    if (roomSyncActive()) Sync.socket.emit("seek_action", { time: to });
  }

  /* Repeated double taps accumulate into one seek. */
  function seekBy(delta) {
    if (!ready || !video.duration) return;
    const from = seekTarget === null ? video.currentTime : seekTarget;
    seekTarget = Math.max(0, Math.min(video.duration - 1, from + delta));
    bubble.textContent = (delta < 0 ? "⏪ " : "⏩ ") + formatTime(seekTarget);
    bubble.classList.remove("hidden");
    paintTime(seekTarget);
    clearTimeout(seekTimer);
    clearTimeout(bubbleTimer);
    seekTimer = setTimeout(() => {
      userSeek(seekTarget);
      seekTarget = null;
      bubbleTimer = setTimeout(() => bubble.classList.add("hidden"), 700);
    }, 400);
  }

  function step(dir) {
    const eps = episodes();
    const next = eps[eps.indexOf(ep) + dir];
    if (eps.indexOf(ep) < 0 || !next) return;
    if (dir > 0) clearSavedTime(show.id, show.name, ep);
    change(next);
  }

  function change(next) {
    if (roomSyncActive()) Sync.socket.emit("load_episode_action", { epNum: next });
    open(next, {});
  }

  function close(options) {
    if (!isOpen) return;
    save(true);
    isOpen = false;
    ready = false;
    fetchId++;
    clearTimeout(seekTimer);
    clearTimeout(hideTimer);
    teardown();
    viewEl.classList.add("hidden");
    bubble.classList.add("hidden");
    dragging = false;
    if (window.Native) Native.setPlayerMode(false);
    if (!(options && options.remote) && roomSyncActive()) Sync.socket.emit("back_action");
    show.page = null;
    renderShow(ep);
  }

  /* ---- skip intro / outro ---- */
  async function fetchSkipTimes(malId, number, id) {
    try {
      const res = await fetch("https://api.aniskip.com/v2/skip-times/" + malId + "/" + number +
        "?types=op&types=ed&types=mixed-op&types=mixed-ed&types=recap&episodeLength=0");
      const data = await res.json();
      if (id === fetchId && data.found) {
        skips = data.results.map((r) => ({ type: r.skipType, start: r.interval.startTime, end: r.interval.endTime }));
      }
    } catch (e) { /* skip buttons are optional */ }
  }

  function setActiveSkip(skip) {
    if (skip === activeSkip) return;
    activeSkip = skip;
    skipBtn.classList.toggle("hidden", !skip);
    if (skip) skipBtn.textContent = skip.type === "op" ? "Skip Intro ▶▶" : skip.type === "ed" ? "Skip Outro ▶▶" : "Skip ▶▶";
    fire("skip", skip);
  }

  function doSkip() {
    if (!activeSkip) return;
    userSeek(activeSkip.end);
    setActiveSkip(null);
  }

  function paintTime(at) {
    if (!video.duration) return;
    const fraction = at / video.duration;
    if (!dragging) progress.value = Math.round(fraction * 1000);
    progress.style.setProperty("--played", fraction * 100 + "%");
    $("#time").textContent = formatTime(at) + " / " + formatTime(video.duration);
  }

  /* ---- video events ---- */
  video.addEventListener("timeupdate", () => {
    if (!ready || !video.duration || seekTarget !== null || dragging) return;
    const t = video.currentTime;
    paintTime(t);
    if (video.duration - t <= 5) clearSavedTime(show.id, show.name, ep);
    else if (!video.paused) save(Date.now() - lastUpload >= UPLOAD_EVERY_MS);
    setActiveSkip(skips.find((k) => t >= k.start && t < k.end) || null);
  });
  video.addEventListener("progress", () => {
    if (video.duration && video.buffered.length) {
      progress.style.setProperty("--buffered", (video.buffered.end(video.buffered.length - 1) / video.duration) * 100 + "%");
    }
  });
  video.addEventListener("waiting", () => { video.dataset.buffering = "true"; });
  video.addEventListener("playing", () => { video.dataset.buffering = "false"; message(""); });
  video.addEventListener("canplay", () => { video.dataset.buffering = "false"; });
  video.addEventListener("play", () => {
    paintButtons();
    if (controlsVisible()) armHide();
    if (expected.play) { expected.play = false; return; }
    if (ready && roomSyncActive()) Sync.socket.emit("play_action", { time: video.currentTime });
  });
  video.addEventListener("pause", () => {
    paintButtons();
    const remote = expected.pause;
    expected.pause = false;
    if (!ready || video.ended) return;
    pausedAt = Date.now();
    save(true);
    if (!remote && roomSyncActive()) Sync.socket.emit("pause_action", { time: video.currentTime });
    if (isOpen && !remote) fire("userpause");
  });
  video.addEventListener("seeked", () => save(true));
  video.addEventListener("ended", () => {
    clearSavedTime(show.id, show.name, ep);
    if (autoplayOn() && !$("#next-btn").disabled) step(1);
    else showControls();
  });

  /* ---- buttons ---- */
  skipBtn.addEventListener("click", doSkip);
  $("#play-btn").addEventListener("click", toggle);
  $("#prev-btn").addEventListener("click", () => step(-1));
  $("#next-btn").addEventListener("click", () => step(1));
  $("#close-btn").addEventListener("click", () => close());
  controls.addEventListener("click", armHide);

  /* Dragging previews the time; the seek happens when the finger lifts. */
  progress.addEventListener("input", () => {
    if (!video.duration) return;
    dragging = true;
    clearTimeout(hideTimer);
    paintTime((progress.value / 1000) * video.duration);
  });
  progress.addEventListener("change", () => {
    dragging = false;
    if (ready && video.duration) userSeek((progress.value / 1000) * video.duration);
    armHide();
  });

  $("#cc-btn").addEventListener("click", () => setSubtitles(!subtitlesOn()));
  $("#autoplay-btn").addEventListener("click", () => { setAutoplay(!autoplayOn()); paintButtons(); });
  $("#sync-btn").addEventListener("click", () => Sync.toggle());
  $("#mode-btn").addEventListener("click", () => {
    const mode = show.mode === "sub" ? "dub" : "sub";
    const list = (show.data[mode] || []).map(String);
    if (!list.includes(ep)) return toast("Episode " + ep + " is not available in " + mode.toUpperCase() + ".");
    save(true);
    show.mode = mode;
    setLangPref(show.id, mode);
    open(ep, {});
  });
  $("#episodes-btn").addEventListener("click", () => {
    clearTimeout(hideTimer);
    const grid = h("div", { class: "ep-grid" }, episodes().map((number) => h("button", {
      class: "focusable ep-btn" + (number === ep ? " active" : ""), autofocus: number === ep,
      onclick: () => { if (number !== ep) change(number); else modal.dismiss(); },
    }, number)));
    const modal = openModal("Episodes", grid, { onClose: armHide });
  });

  return {
    open, close, save, subtitlesOn, setSubtitles, paintButtons, message, video, quality,
    play, toggle, seekBy, step, doSkip, showControls, hideControls, controlsVisible, armHide,
    retry: () => open(ep, {}),
    on: (name, fn) => { hooks[name] = fn; },
    expected,
    get isOpen() { return isOpen; },
    get episode() { return ep; },
    get ready() { return ready; },
    get failed() { return failed; },
    get hasSkip() { return Boolean(activeSkip); },
    get hasMessage() { return !overlay.classList.contains("hidden"); },
  };
})();
