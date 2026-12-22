/* Startup, tabs and back behaviour. */

$$(".tab").forEach((tab) => tab.addEventListener("click", () => {
  if (tab.dataset.view === "home") { homeQuery = ""; homeResults = null; }
  showView(tab.dataset.view);
}));

Platform.initPlayer();

Nav.onBack = () => {
  if (Player.isOpen) {
    Platform.playerBack();
  } else if (viewName === "show") {
    if (show && show.selecting) {
      show.selecting = false;
      show.selected.clear();
      renderShow();
    } else {
      leaveShow();
    }
  } else if (viewName === "home" && homeResults) {
    homeQuery = "";
    homeResults = null;
    showView("home", false, "search");
  } else if (viewName !== "home") {
    showView("home");
  } else {
    return Platform.exit();
  }
  return true;
};

window.appPause = () => {
  if (!Player.isOpen) return;
  Player.save(true, true);
  if (!Player.video.paused) Player.video.pause();
};
window.appResume = async () => {
  DeviceDownloads.watch();
  if (Player.isOpen || viewName !== "home" || !currentUser || document.activeElement.tagName === "INPUT") return;
  await refreshProgress();
  if (viewName === "home" && !Player.isOpen) showView("home");
};

async function start() {
  view().replaceChildren(h("h2", { class: "section" }, "Connecting…"));
  try {
    await initSession();
  } catch (e) {
    view().replaceChildren(h("div", { class: "panel stack narrow" },
      h("h3", null, "Can't reach your server"),
      h("p", { class: "muted" }, window.Native ? Native.getServer() : location.origin),
      btn("Retry", start, "primary"),
      btn("Change server", () => window.Native && Native.openSetup())));
    Nav.focusFirst(view());
    return;
  }
  Sync.authenticate();
  await loadLibraryData();
  showView("home");
  DeviceDownloads.watch();
}

start();
