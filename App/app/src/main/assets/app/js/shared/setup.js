/* First-run (and "Change server") screen. */
(function () {
  const saved = window.Native ? Native.getServer() : "";
  const field = textField("Server address", "url", saved);
  const connectBtn = $("#connect");
  const cancelBtn = $("#cancel");
  const status = $("#status");
  $("#address-slot").append(field);

  /* "192.168.1.20" -> "http://192.168.1.20:5000"; an explicit http(s):// is kept as typed. */
  function normalize(raw) {
    let text = String(raw).trim().replace(/\s+/g, "");
    if (!text) return "";
    const hasScheme = /^https?:\/\//i.test(text);
    if (!hasScheme) text = "http://" + text;
    try {
      const url = new URL(text);
      if (!url.hostname) return "";
      if (!hasScheme && !/:\d+$/.test(url.host)) url.port = "5000";
      return url.protocol + "//" + url.host;
    } catch (e) {
      return "";
    }
  }

  $("#form").addEventListener("submit", (event) => {
    event.preventDefault();
    const origin = normalize(field.value);
    if (!origin) {
      status.textContent = "Enter a server address first.";
      return;
    }
    field.blur();
    status.textContent = "Connecting to " + origin + " ...";
    if (window.Native) Native.connect(origin);
  });
  window.connectFailed = (message) => { status.textContent = message; };

  if (saved) {
    cancelBtn.classList.remove("hidden");
    cancelBtn.addEventListener("click", () => Native.openApp());
  }
  Nav.onBack = () => {
    if (!saved) return false;
    Native.openApp();
    return true;
  };
  Nav.focus(field);
})();
