/* TV input: D-pad focus navigation, remote buttons, and the native keyboard dialog. */
if (MODE === "tv") (() => {

/* ---------------- Focus navigation (D-pad) ---------------- */
Object.assign(Nav, {
  onKey: null,    // page-level key hook, returns true when handled

  scope() {
    const modals = $$("#modal-root .modal-backdrop");
    if (modals.length) return modals[modals.length - 1];
    const player = $("#player-view:not(.hidden)");
    return player || document.body;
  },

  items() {
    return $$(".focusable", this.scope()).filter(
      (el) => !el.disabled && el.offsetParent !== null && !el.closest(".hidden"),
    );
  },

  current() {
    const el = document.activeElement;
    return el && this.items().includes(el) ? el : null;
  },

  focus(el) {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    // Keep headings above the first row visible instead of pinning to the card edge.
    const rect = el.getBoundingClientRect();
    const scroller = el.closest(".scroll-y");
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      if (rect.top - box.top < 90) scroller.scrollTop -= 90 - (rect.top - box.top);
      if (box.bottom - rect.bottom < 40) scroller.scrollTop += 40 - (box.bottom - rect.bottom);
    }
  },

  focusFirst(root) {
    const items = this.items().filter((el) => !root || root.contains(el));
    this.focus(items.find((el) => el.hasAttribute("autofocus")) || items[0]);
  },

  /* Picks the closest element in the pressed direction. */
  move(dir) {
    const from = this.current();
    if (!from) return this.focusFirst();
    const a = from.getBoundingClientRect();
    const horizontal = dir === "left" || dir === "right";
    let best = null;
    let bestScore = Infinity;
    for (const el of this.items()) {
      if (el === from) continue;
      const b = el.getBoundingClientRect();
      let gap;
      if (dir === "left") gap = a.left - b.right;
      else if (dir === "right") gap = b.left - a.right;
      else if (dir === "up") gap = a.top - b.bottom;
      else gap = b.top - a.bottom;
      if (gap < -4) continue;
      // Offset on the other axis; zero while the two elements overlap on it.
      const off = horizontal
        ? Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom))
        : Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right));
      if (horizontal && off > 0) continue; // left/right never jump to another row
      const center = horizontal
        ? Math.abs(a.top + a.height / 2 - (b.top + b.height / 2))
        : Math.abs(a.left - b.left);
      const score = Math.max(0, gap) * 10 + off * 3 + center * 0.1;
      if (score < bestScore) {
        best = el;
        bestScore = score;
      }
    }
    if (best) this.focus(best);
    else if (!horizontal) {
      const scroller = from.closest(".scroll-y");
      if (scroller) scroller.scrollTop += dir === "up" ? -200 : 200;
    }
  },

  key(name, repeat) {
    if (this.onKey && this.onKey(name, repeat)) return;
    if (name === "up" || name === "down" || name === "left" || name === "right") {
      this.move(name);
    } else if (name === "select" && !repeat) {
      const el = this.current();
      if (el) el.click();
      else this.focusFirst();
    } else if (name === "menu" && !repeat) {
      const el = this.current();
      if (el && el.tvMenu) el.tvMenu();
    }
  },
});

window.tvKey = (name, repeat) => Nav.key(name, repeat);

/* Lets the TV interface be exercised with a keyboard in a desktop browser. */
if (!window.Native) {
  const map = {
    ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
    Enter: "select", Escape: "back", Backspace: "back", m: "menu", " ": "playpause",
  };
  document.addEventListener("keydown", (e) => {
    const name = map[e.key];
    if (!name) return;
    e.preventDefault();
    if (name === "back") Nav.back();
    else Nav.key(name, e.repeat ? 1 : 0);
  });
}

Platform.canDownload = false;

const pendingText = {};
let textSeq = 0;
Platform.promptText = (title, value, type) => {
  return new Promise((resolve) => {
    if (!window.Native) {
      resolve(window.prompt(title, value || ""));
      return;
    }
    const id = "t" + ++textSeq;
    pendingText[id] = { resolve, from: document.activeElement };
    Native.prompt(id, title, value || "", type === "password" || type === "url" ? type : "text");
  });
};
/* The native dialog closed; text is null when it was cancelled. */
window.tvTextClosed = (id, text) => {
  const pending = pendingText[id];
  if (!pending) return;
  delete pendingText[id];
  // The WebView moves focus on its own when it regains the window, so put ours back first.
  setTimeout(() => {
    if (pending.from && pending.from.isConnected) Nav.focus(pending.from);
    pending.resolve(text);
  }, 250);
};

/* A form row that opens the on-screen keyboard when selected. */
Platform.textField = (label, type, initial) => {
  let value = initial || "";
  const el = h("button", { type: "button", class: "focusable field" });
  const paint = () => {
    el.textContent = value ? (type === "password" ? "•".repeat(value.length) : value) : label;
    el.classList.toggle("placeholder", !value);
  };
  el.addEventListener("click", async () => {
    const text = await Platform.promptText(label, value, type);
    if (text === null) return;
    value = text;
    paint();
  });
  Object.defineProperty(el, "value", { get: () => value, set: (v) => { value = v; paint(); } });
  paint();
  return el;
};

/* Search opens the keyboard dialog. */
Platform.searchControls = (initial, onSearch) => {
  const field = h("button", {
    type: "button", class: "focusable field" + (initial ? "" : " placeholder"), "data-key": "search",
    onclick: async () => {
      const query = await Platform.promptText("Search for an anime", initial, "text");
      if (query !== null && query.trim()) onSearch(query.trim());
    },
  }, initial || "🔍 Search for an anime…");
  return [field];
};

/* Remote buttons while the player is on screen. */
Platform.initPlayer = () => {
  const progress = $("#progress");

  /* Holding a direction scrubs faster. */
  const seek = (delta, repeat) => Player.seekBy(delta * (repeat > 20 ? 6 : repeat > 6 ? 3 : 1));

  const show = (focusEl) => {
    const wasHidden = !Player.controlsVisible();
    Player.showControls();
    if (focusEl || wasHidden) Nav.focus(focusEl || $("#play-btn"));
  };

  Player.on("hidden", () => {
    if (Player.hasSkip) Nav.focus($("#skip-button"));
    else if (document.activeElement) document.activeElement.blur();
  });
  Player.on("skip", (active) => { if (active && !Player.controlsVisible()) Nav.focus($("#skip-button")); });
  Player.on("remotepause", () => {});
  Player.on("userpause", () => show());

  Nav.onKey = (name, repeat) => {
    if (!Player.isOpen || $("#modal-root").children.length) return false;
    if (name === "playpause") Player.toggle();
    else if (name === "play") { if (Player.video.paused) Player.toggle(); }
    else if (name === "pause") { if (!Player.video.paused) Player.video.pause(); }
    else if (name === "rewind") seek(-10, repeat);
    else if (name === "forward") seek(10, repeat);
    else if (name === "next") { if (!repeat) Player.step(1); }
    else if (name === "previous") { if (!repeat) Player.step(-1); }
    else if (name === "menu") { if (Player.controlsVisible()) Player.hideControls(); else show(); }
    else if (!Player.controlsVisible()) {
      if (name === "left") seek(-10, repeat);
      else if (name === "right") seek(10, repeat);
      else if (name === "select") {
        if (repeat) return true;
        if (Player.hasSkip) Player.doSkip();
        else { Player.toggle(); show(); }
      } else show(name === "up" ? progress : undefined);
    } else {
      Player.armHide();
      if (document.activeElement === progress && (name === "left" || name === "right")) {
        seek(name === "left" ? -10 : 10, repeat);
      } else return false; // normal focus movement and selection
    }
    return true;
  };

  /* Back first tucks the controls away, then leaves the player. */
  Platform.playerBack = () => {
    if (Player.controlsVisible() && !Player.video.paused) Player.hideControls();
    else Player.close();
  };
};

/* Back on the home screen asks before leaving. */
Platform.exit = () => {
  choose("Exit SyncStream?", [
    { label: "Stay", value: false, primary: true }, { label: "Exit", value: true },
  ]).then((exit) => { if (exit && window.Native) Native.exitApp(); });
  return true;
};

})();
