/* Shared helpers: DOM, back handling, modals, toasts, API. */

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

/* h("div", {class: "x", onclick: fn}, child, "text") - text is never parsed as HTML. */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v === null || v === undefined || v === false) return;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  });
  children.flat().forEach((c) => {
    if (c !== null && c !== undefined && c !== false) el.append(c);
  });
  return el;
}

function btn(label, onclick, cls) {
  return h("button", { type: "button", class: "focusable btn " + (cls || ""), onclick }, label);
}

/* The input module for this device fills in Platform, and on a TV extends Nav. */
const Platform = {};

/* Back handling, plus focus hooks that only matter with a remote. */
const Nav = {
  onBack: null, // page-level handler, returns true when handled
  focus() {},
  current() { return null; },
  focusFirst() {},
  back() {
    const modals = $$("#modal-root .modal-backdrop");
    if (modals.length) {
      modals[modals.length - 1].dismiss();
      return true;
    }
    return Boolean(this.onBack && this.onBack());
  },
};
window.appBack = () => Nav.back();

/* ---------------- Modals and toasts ---------------- */
function openModal(title, content, options) {
  const opts = options || {};
  const previous = document.activeElement;
  const body = h("div", { class: "modal scroll-y" }, h("h2", null, title), content);
  const backdrop = h("div", { class: "modal-backdrop" }, body);
  backdrop.dismiss = () => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    if (opts.onClose) opts.onClose();
    if (previous && previous.isConnected) Nav.focus(previous);
    else Nav.focusFirst();
  };
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) backdrop.dismiss(); });
  $("#modal-root").append(backdrop);
  Nav.focusFirst(backdrop);
  return backdrop;
}

/* choose("Title", [{label, value, primary}]) resolves with the value, or null if dismissed. */
function choose(title, choices, message) {
  return new Promise((resolve) => {
    let result = null;
    const list = h("div", { class: "stack" },
      choices.map((c) => btn(c.label, () => {
        result = c.value;
        modal.dismiss();
      }, c.primary ? "primary" : "")));
    const modal = openModal(title, [message ? h("p", { class: "muted" }, message) : null, list], {
      onClose: () => resolve(result),
    });
  });
}

const textField = (label, type, value) => Platform.textField(label, type, value);
const promptText = (title, value, type) => Platform.promptText(title, value, type);

function toast(message, ms) {
  const el = h("div", { class: "toast" }, message);
  $("#toasts").append(el);
  setTimeout(() => el.remove(), ms || 4000);
}

/* ---------------- Server API ---------------- */
let authToken = localStorage.getItem("syncwatch_token") || "";

/* api("/path", {method, body}) -> parsed JSON; throws Error(server message). */
async function api(path, options) {
  const opts = Object.assign({ cache: "no-store" }, options);
  const headers = {};
  if (authToken) headers.Authorization = "Bearer " + authToken;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(opts.body);
  }
  opts.headers = headers;
  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch (e) { /* non-JSON error page */ }
  if (!res.ok) throw new Error((data && data.error) || "Server error (" + res.status + ")");
  return data;
}
