import { useEffect, useState } from "react";
import Login from "./Login";
import Dashboard from "./Dashboard";
import { currentUser, markTab } from "./tabs";

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);

  // Skip the login page if there is already a valid session
  useEffect(() => {
    currentUser()
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  // Remember that this tab is signed in (see tabs.js)
  useEffect(() => {
    if (!checking) markTab(Boolean(user));
  }, [user, checking]);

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
