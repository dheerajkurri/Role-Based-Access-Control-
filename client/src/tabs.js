// Closing the portal's last tab signs the user out. sessionStorage belongs to one tab: it
// survives a refresh and is gone when the tab is closed. A new tab first asks the other
// open tabs, so opening a share link in a second tab does not sign anyone out.
import { getCookie } from "./api";

const KEY = "portal_tab";
const channel = new BroadcastChannel("portal");

export function markTab(signedIn) {
  if (signedIn) sessionStorage.setItem(KEY, "1");
  else sessionStorage.removeItem(KEY);
}

channel.onmessage = (e) => {
  if (e.data === "anyone?" && sessionStorage.getItem(KEY)) channel.postMessage("here");
};

function anotherTabIsOpen() {
  return new Promise((resolve) => {
    const ask = new BroadcastChannel("portal");
    const done = (answer) => { clearTimeout(timer); ask.close(); resolve(answer); };
    const timer = setTimeout(() => done(false), 400);
    ask.onmessage = (e) => { if (e.data === "here") done(true); };
    ask.postMessage("anyone?");
  });
}

async function start() {
  const res = await fetch("/api/me/", { credentials: "include" });
  if (!res.ok) return null;
  if (!sessionStorage.getItem(KEY) && !(await anotherTabIsOpen())) {
    await fetch("/api/logout/", {
      method: "POST", credentials: "include", headers: { "X-CSRFToken": getCookie("csrftoken") },
    });
    return null;
  }
  return res.json();
}

// Runs once per page load. Returns the signed-in user, or null for the login page
let started;
export const currentUser = () => (started ??= start());
