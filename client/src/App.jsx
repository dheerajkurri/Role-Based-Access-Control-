import { useEffect, useState } from "react";
import Login from "./Login";
import Dashboard from "./Dashboard";

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);

  // Skip the login page if there is already a valid session
  useEffect(() => {
    fetch("/api/me/", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setUser(data))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  // Back to the login page when the server ends the session
  useEffect(() => {
    const onExpired = () => setUser(null);
    window.addEventListener("session-expired", onExpired);
    return () => window.removeEventListener("session-expired", onExpired);
  }, []);

  if (checking) return null;
  return user
    ? <Dashboard user={user} onLogout={() => setUser(null)} onUserChange={setUser} />
    : <Login onLogin={setUser} />;
}