import { getCookie } from "./api";

async function post(path, body) {
  const res = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-CSRFToken": getCookie("csrftoken"),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    const err = new Error(
      data.error || `Cannot reach the server (error ${res.status}). Is Django running?`
    );
    err.code = data.code;
    throw err;
  }
  return data;
}

// Step 1: email and password. Returns { needs_totp: true } or the signed-in user
export async function login(email, password) {
  await fetch("/api/csrf/", { credentials: "include" }).catch(() => {});
  const data = await post("/api/login/", { email, password });
  if (!data.needs_totp && !data.role) throw new Error("Unexpected reply from the server");
  return data;
}

// Step 2: authenticator code or recovery code
export async function verifyTotp(payload) {
  const data = await post("/api/login/totp/", payload);
  if (!data.role) throw new Error("Unexpected reply from the server");
  return data;
}