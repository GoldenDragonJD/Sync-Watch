/* Watch-party rooms over Socket.IO, using the same events as the website. */

const Sync = (() => {
  const socket = window.io ? io() : null;
  const state = { socket, room: null, rooms: [], enabled: false };
  const video = $("#video");

  function changed() {
    $("#rooms-label").textContent = state.room ? "#" + state.room.room_id : "Sync Rooms";
    if (viewName === "rooms" && !Player.isOpen && currentUser) {
      const box = view().firstElementChild;
      if (box) paintRooms(box);
    }
    Player.paintButtons();
  }

  const emit = (event, ...data) => { if (socket) socket.emit(event, ...data); };
  state.authenticate = () => emit("authenticate_socket", { token: authToken });
  state.create = (name, password) => emit("create_room_event", { token: authToken, name, password });
  state.join = (roomId, password) => emit("join_room_event", { token: authToken, room_id: roomId, password: password || "" });
  state.leave = () => { if (state.room) emit("leave_room_event"); }; // no payload
  state.toggle = () => {
    state.enabled = !state.enabled;
    toast(state.enabled ? "Room sync active." : "Room sync paused for you.");
    changed();
  };
  state.fetchRooms = async () => {
    try {
      state.rooms = (await api("/api/rooms")).rooms || [];
      changed();
    } catch (e) { /* the list also arrives over the socket */ }
  };

  if (!socket) return state;

  const active = () => Boolean(state.room && state.enabled);
  const near = (t) => Math.abs(video.currentTime - t) <= 1;
  const seekRemote = (t) => {
    if (!near(t)) video.currentTime = t;
  };
  const playRemote = () => {
    if (!video.paused) return Player.message("");
    Player.expected.play = true;
    Player.message("");
    const p = video.play();
    if (p) p.catch(() => Player.message(MODE === "tv" ? "Press Select to sync." : "Tap to sync."));
  };
  const pauseRemote = () => {
    if (video.paused) return;
    Player.expected.pause = true;
    video.pause();
  };

  async function loadRemote(data, ep) {
    if (Player.isOpen && show && show.id === data.showId) {
      if (String(Player.episode) !== String(ep)) Player.open(ep, { remote: true });
      return;
    }
    if (state.loading === data.showId) return; // the server repeats this until we are watching
    state.loading = data.showId;
    Player.close({ remote: true });
    await openShow(data.showId, data.showName || data.showId, "", { ep, play: true, remote: true });
    state.loading = null;
  }

  socket.on("connect", state.authenticate);
  socket.on("receive_search", (data) => {
    if (!active()) return;
    Player.close({ remote: true });
    runSearch(data.query);
  });
  socket.on("receive_load_show", (data) => { if (active()) loadRemote(data, data.targetEpNum); });
  socket.on("force_load", (data) => { if (active()) loadRemote(data, data.epNum); });
  socket.on("receive_load_episode", (data) => {
    if (active() && Player.isOpen) Player.open(data.epNum, { remote: true });
  });
  socket.on("receive_back", () => {
    if (!active()) return;
    Player.close({ remote: true });
    showView("home");
  });
  socket.on("receive_play", (data) => {
    if (!active() || !Player.isOpen) return;
    seekRemote(data.time);
    playRemote();
  });
  socket.on("receive_pause", (data) => {
    if (!active() || !Player.isOpen) return;
    pauseRemote();
    seekRemote(data.time);
  });
  socket.on("receive_seek", (data) => {
    if (active() && Player.isOpen) seekRemote(data.time);
  });
  socket.on("sync_correction", (cmd) => {
    if (!active() || !Player.isOpen) return;
    if (cmd.action === "pause_for_buffer") {
      if (video.paused) return;
      pauseRemote();
      Player.message("Waiting for room members to buffer…");
    } else if (cmd.action === "all_ready_play") {
      playRemote();
    } else if (cmd.action === "resync_time") {
      seekRemote(cmd.target_time);
    }
  });
  socket.on("request_heartbeat", () => {
    const watching = Player.isOpen;
    let videoState = "paused";
    if (watching) {
      if (video.dataset.buffering === "true" || video.readyState < 3) videoState = "buffering";
      else if (!video.paused) videoState = "playing";
    }
    socket.emit("report_state", {
      status: watching ? "watching" : "browsing",
      video_state: videoState,
      time: watching ? video.currentTime || 0 : 0,
      showId: watching ? show.id : null,
      showName: watching ? show.name : null,
      epNum: watching ? Player.episode : null,
    });
  });

  socket.on("room_joined", (data) => {
    state.room = data.room;
    state.enabled = true;
    toast("Joined room “" + data.room.name + "” (#" + data.room.room_id + ")");
    changed();
  });
  socket.on("room_updated", (data) => {
    if (data.room && state.room) { state.room = data.room; changed(); }
    if (data.event) toast(data.event);
  });
  socket.on("room_members_tick", (data) => {
    if (data.room && state.room && data.room.room_id === state.room.room_id) {
      state.room = data.room;
      if (!Player.isOpen) changed();
    }
  });
  const left = (text) => {
    state.room = null;
    state.enabled = false;
    toast(text);
    changed();
  };
  socket.on("room_left", () => left("You left the sync room."));
  socket.on("room_kicked", (data) => left((data && data.reason) || "Removed from room."));
  socket.on("room_error", (data) => toast((data && data.error) || "Room error.", 5000));
  socket.on("rooms_list_updated", (data) => { state.rooms = data.rooms || []; changed(); });
  socket.on("admin_broadcast", (data) => {
    if (data && data.message) toast("📢 Admin: " + data.message, 7000);
  });

  return state;
})();

var socket = Sync.socket;
function roomSyncActive() {
  return Boolean(Sync.socket && Sync.room && Sync.enabled);
}
