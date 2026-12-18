import { getCookie } from "./api";

export async function login(email, password) {
  await fetch("/api/csrf/", { credentials: "include" }).catch(() => {});

  const res = await fetch("/api/login/", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-CSRFToken": getCookie("csrftoken"),
    },
    body: JSON.stringify({ email, password }),
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }

  if (!res.ok) {
    throw new Error(
      data.error || `Cannot reach the server (error ${res.status}). Is Django running?`
    );
  }
  if (!data.role) throw new Error("Unexpected reply from the server");
  return data;
}
