export function getCookie(name) {
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[2]) : "";
}

// Tell the app when the server says the session is over
function checkSession(res) {
  if (res.status === 401) window.dispatchEvent(new Event("session-expired"));
}

export async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "include",
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-CSRFToken": getCookie("csrftoken"),
      ...(options.headers || {}),
    },
  });
  checkSession(res);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

// For file uploads: the browser sets the multipart header itself
export async function apiUpload(path, formData) {
  const res = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "X-CSRFToken": getCookie("csrftoken") },
    body: formData,
  });
  checkSession(res);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Upload failed");
  return data;
}

// Loads a file so that it can be shown inside the portal. Nothing is saved on the computer.
export async function fetchFile(path) {
  const res = await fetch(path, { credentials: "include", cache: "no-store" });
  checkSession(res);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "The file could not be opened");
  }
  return res.blob();
}
