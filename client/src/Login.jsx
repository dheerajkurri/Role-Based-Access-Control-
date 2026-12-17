import { useEffect, useState } from "react";
import "./Login.css";

const COMPANY = "Compliance Group Solutions Pvt Ltd";

function getCookie(name) {
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[2]) : "";
}

export default function Login({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Ask Django to set the CSRF cookie before the first login attempt
  useEffect(() => {
    fetch("/api/csrf/", { credentials: "include" });
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/login/", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Login failed");
      onLogin(data); // { email, role }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-left">
          <div className="brand">
            <svg viewBox="0 0 24 24" fill="none" stroke="url(#g)" strokeWidth="1.6"
                 strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <defs>
                <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#ee7724" />
                  <stop offset="100%" stopColor="#b44593" />
                </linearGradient>
              </defs>
              <path d="M12 2l8 3v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5l8-3z" />
              <path d="M9 12l2 2 4-4" />
            </svg>
            <h1>{COMPANY}</h1>
            <p className="tagline">Secure Access Portal</p>
          </div>

          <h2>Please login to your account</h2>

          {error && <div className="error-box">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="field">
              <input
                type="email"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
                autoFocus
              />
            </div>
            <div className="field">
              <input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            <button className="login-btn" type="submit" disabled={loading}>
              {loading ? "SIGNING IN..." : "LOG IN"}
            </button>
          </form>

          <p className="note">Accounts are created by your administrator.</p>
          <p className="copyright">© {new Date().getFullYear()} {COMPANY}</p>
        </div>

        <div className="login-right">
          <h2>Access that fits your role</h2>
          <p>
            Every request is checked on the server against your role and
            permissions, and every access attempt is recorded in a tamper-evident
            audit log.
          </p>
          <div className="roles">
            <span>Admin</span>
            <span>Manager</span>
            <span>Employee</span>
            <span>Auditor</span>
            <span>External Viewer</span>
          </div>
        </div>
      </div>
    </div>
  );
}