import { useState } from "react";
import { login } from "./auth";
import { COMPANY } from "./config";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Login.css";

const FEATURES = [
  "Role-based access to every document",
  "Context rules for sensitive files",
  "Tamper-evident audit trail",
  "Automatic alerts for suspicious activity",
];
const ROLES = ["Admin", "Manager", "Employee", "Auditor", "External Viewer"];

export default function Login({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const user = await login(email, password);
      onLogin(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth">
      <section className="auth-side">
        <form className="auth-card" onSubmit={handleSubmit}>
          <div className="brand-mark big"><Icon name="shield" size={26} /></div>
          <p className="auth-company">{COMPANY}</p>
          <h1 className="auth-title">Welcome back</h1>
          <p className="auth-sub">Sign in to your account to continue.</p>

          {error && <Notice kind="error">{error}</Notice>}

          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" className="input" type="email" placeholder="you@company.com"
                   value={email} onChange={(e) => setEmail(e.target.value)}
                   autoComplete="email" required autoFocus />
          </div>

          <div className="field">
            <label htmlFor="password">Password</label>
            <div className="input-wrap">
              <input id="password" className="input" type={show ? "text" : "password"}
                     placeholder="Enter your password" value={password}
                     onChange={(e) => setPassword(e.target.value)}
                     autoComplete="current-password" required />
              <button type="button" className="eye" onClick={() => setShow((s) => !s)}
                      aria-label={show ? "Hide password" : "Show password"}>
                <Icon name={show ? "eyeoff" : "eye"} size={18} />
              </button>
            </div>
          </div>

          <button className="btn btn-primary btn-block" type="submit" disabled={loading}>
            {loading ? "Signing in..." : "Sign in"}
          </button>

          <p className="auth-note">Accounts are created by your administrator.</p>
          <p className="auth-copy">© {new Date().getFullYear()} {COMPANY}</p>
        </form>
      </section>

      <section className="auth-hero">
        <div className="hero-inner">
          <span className="hero-tag">Secure Access Portal</span>
          <h2>Access that fits your role</h2>
          <p>
            Every request is checked on the server against your role, the document
            sensitivity and the context of the request. Every attempt is recorded.
          </p>
          <ul className="hero-list">
            {FEATURES.map((f) => (
              <li key={f}><Icon name="check" size={18} /> {f}</li>
            ))}
          </ul>
          <div className="roles">
            {ROLES.map((r) => <span key={r}>{r}</span>)}
          </div>
        </div>
      </section>
    </div>
  );
}