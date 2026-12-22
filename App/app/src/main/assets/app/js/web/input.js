/* Phone, tablet and desktop (Samsung DeX) input: touch, mouse and keyboard together. */
if (MODE === "web") (() => {

const desktop = () => (window.Native ? Native.getDeviceType() : DEVICE) === "desktop";

Platform.canDownload = Boolean(window.Native);

Platform.textField = (label, type, initial) => {
  const input = h("input", {
    class: "field", type: type === "password" ? "password" : "text", placeholder: label,
    "aria-label": label, inputmode: type === "url" ? "url" : false,
    autocapitalize: type === "code" ? "characters" : "none",
    autocorrect: "off", autocomplete: "off", spellcheck: "false",
  });
  input.value = initial || "";
  return input;
};

/* Asks for one line of text; resolves null if dismissed. */
Platform.promptText = (title, value, type) => new Promise((resolve) => {
  let result = null;
  const input = Platform.textField(title, type, value);
  const form = h("form", {
    class: "stack",
    onsubmit: (e) => {
      e.preventDefault();
      result = input.value;
      modal.dismiss();
    },
  }, input, h("button", { class: "btn primary" }, "OK"));
  const modal = openModal(title, form, { onClose: () => resolve(result) });
  input.focus();
});

Platform.searchControls = (initial, onSearch) => {
  const input = h("input", {
    class: "field", type: "search", enterkeyhint: "search", id: "search-input",
    placeholder: "Search for an anime…", "aria-label": "Search for an anime",
  });
  input.value = initial;
  const submit = () => {
    const query = input.value.trim();
    if (!query) return;
    input.blur();
    onSearch(query);
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  return [input, btn("Search", submit, "primary")];
};

Platform.exit = () => false; // leave the app, as Android users expect

/* Mouse wheels only scroll vertically; turn that sideways over the horizontal rows. */
document.addEventListener("wheel", (e) => {
  const row = e.target.closest && e.target.closest(".hscroll, .chips");
  if (!row || row.scrollWidth <= row.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  row.scrollLeft += e.deltaY;
  e.preventDefault();
}, { passive: false });

/* A right-click must never fall through to Android's "back". */
document.addEventListener("contextmenu", (e) => { if (!e.target.closest("input")) e.preventDefault(); });

const typing = (el) => el && el.tagName === "INPUT" && el.type !== "range";

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const el = document.activeElement;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "Escape") {
    e.preventDefault();
    if (typing(el)) el.blur();
    Nav.back();
    return;
  }
  if (typing(el)) return;
  if (key === "Enter" && el && el.getAttribute("role") === "button") {
    e.preventDefault();
    el.click();
    return;
  }
  if (!Platform.playerKey || !Player.isOpen) {
    if (key === "/" && $("#search-input")) {
      e.preventDefault();
      $("#search-input").focus();
    }
    return;
  }
  if ($("#modal-root").children.length) return;
  if (Platform.playerKey(key, e.repeat)) e.preventDefault();
});

Platform.initPlayer = () => {
  const video = Player.video;
  const volume = $("#volume");
  const layer = $("#tap-layer");
  let pointer = "touch";
  let lastTap = { time: 0, side: 0 };
  let tapTimer = null;

  const fullscreen = () => {
    if (window.Native) Native.toggleFullscreen();
    else if (document.fullscreenElement) document.exitFullscreen();
    else $("#player-view").requestFullscreen();
  };
  const peek = () => Player.showControls();
  const jump = (delta) => { Player.seekBy(delta); peek(); };

  const paintVolume = () => {
    $("#mute-btn").textContent = video.muted || video.volume === 0 ? "🔇" : "🔊";
    volume.value = video.muted ? 0 : Math.round(video.volume * 100);
  };
  const setVolume = (v) => {
    video.volume = Math.min(1, Math.max(0, v));
    video.muted = false;
    paintVolume();
  };
  volume.addEventListener("input", () => setVolume(volume.value / 100));
  $("#mute-btn").addEventListener("click", () => { video.muted = !video.muted; paintVolume(); });
  $("#fullscreen-btn").addEventListener("click", fullscreen);

  Player.on("open", () => $("#player-view").classList.toggle("desktop", desktop()));
  Player.on("userpause", () => Player.showControls());
  Platform.playerBack = () => Player.close();

  layer.addEventListener("pointerdown", (e) => { pointer = e.pointerType; });
  $("#player-view").addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") peek(); });

  layer.addEventListener("click", (e) => {
    clearTimeout(tapTimer);
    if (!Player.ready) {
      if (Player.failed) Player.retry();
      else if (Player.controlsVisible()) Player.hideControls();
      else Player.showControls();
      return;
    }
    const now = Date.now();
    if (pointer === "mouse") {
      // Desktop habits: click to play or pause, double-click for full screen.
      if (now - lastTap.time < 300) {
        lastTap = { time: 0, side: 0 };
        fullscreen();
      } else {
        lastTap = { time: now, side: 0 };
        tapTimer = setTimeout(() => { Player.toggle(); peek(); }, 300);
      }
      return;
    }
    // Touch: tap shows or hides the controls; double tap on a side jumps 10 seconds.
    const x = e.clientX / window.innerWidth;
    const side = x < 0.35 ? -1 : x > 0.65 ? 1 : 0;
    if (side && side === lastTap.side && now - lastTap.time < 320) {
      lastTap = { time: now, side };
      Player.seekBy(10 * side);
      return;
    }
    lastTap = { time: now, side };
    tapTimer = setTimeout(() => {
      if (video.paused && Player.hasMessage) Player.play();
      else if (Player.controlsVisible()) Player.hideControls();
      else Player.showControls();
    }, side ? 320 : 0);
  });

  Platform.playerKey = (key, repeat) => {
    if (key === " " || key === "k" || key === "MediaPlayPause") { if (!repeat) { Player.toggle(); peek(); } }
    else if (key === "ArrowLeft" || key === "j") jump(-10);
    else if (key === "ArrowRight" || key === "l") jump(10);
    else if (key === "ArrowUp") { setVolume(video.volume + 0.1); peek(); }
    else if (key === "ArrowDown") { setVolume(video.volume - 0.1); peek(); }
    else if (key === "m") { video.muted = !video.muted; paintVolume(); peek(); }
    else if (key === "f") fullscreen();
    else if (key === "c") { Player.setSubtitles(!Player.subtitlesOn()); peek(); }
    else if (key === "n" || key === "MediaTrackNext") { if (!repeat) Player.step(1); }
    else if (key === "p" || key === "MediaTrackPrevious") { if (!repeat) Player.step(-1); }
    else if (key === "s") Player.doSkip();
    else return false;
    return true;
  };
};

})();
