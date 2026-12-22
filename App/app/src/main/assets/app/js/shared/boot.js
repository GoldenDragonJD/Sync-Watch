/* Picks the interface before the page is drawn: "tv" (remote) or "web" (touch, mouse, keyboard).
   This goes by the kind of device, not the screen size: a TV and a phone held sideways can be
   equally wide. Within "web", web.css adapts to the window size. */
const DEVICE = window.Native ? Native.getDeviceType()
  : new URLSearchParams(location.search).get("device") || "phone"; // ?device=tv in a desktop browser
const MODE = DEVICE === "tv" ? "tv" : "web";
document.documentElement.className = MODE;
if (MODE === "tv") {
  document.querySelector('meta[name="viewport"]').setAttribute("content", "width=1280, user-scalable=no");
}
document.write('<link rel="stylesheet" href="css/base.css"><link rel="stylesheet" href="css/' + MODE + '.css">');
