import { useState } from "react";
import { login, verifyTotp } from "./auth";
import { COMPANY } from "./config";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Login.css";

const QUOTES = [
  "Small, steady steps beat rare giant leaps. Do one thing well today.",
  "Careful work today is the trust you earn for tomorrow.",
  "Secure the small details, and the big picture protects itself.",
  "Curiosity starts the work. Discipline finishes it.",
  "Every great system began as one honest line of code.",
  "Be the reason your team can trust the work you ship.",
  "Progress is quiet. Keep showing up.",
];
const TODAY_QUOTE = QUOTES[Math.floor(Date.now() / 86400000) % QUOTES.length];

export default function Login({ onLogin }) {
  const [step, setStep] = useState("password"); // "password" or "code"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handlePassword(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await login(email, password);
      if (data.needs_totp) {
        setPassword(""); // do not keep the password in memory
        setStep("code");
      } else {
        onLogin(data);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCode(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const payload = useRecovery ? { recovery_code: code } : { code };
      onLogin(await verifyTotp(payload));
    } catch (err) {
      setError(err.message);
      setCode("");
      if (err.code === "restart") setStep("password");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth">
      <section className="auth-side">
        {step === "password" ? (
          <form className="auth-card" onSubmit={handlePassword}>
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
        ) : (
          <form className="auth-card" onSubmit={handleCode}>
            <div className="brand-mark big"><Icon name="lock" size={26} /></div>
            <p className="auth-company">{COMPANY}</p>
            <h1 className="auth-title">Two-step verification</h1>
            <p className="auth-sub">
              {useRecovery
                ? "Enter one of your recovery codes. Each code works once."
                : "Enter the 6-digit code from your authenticator app."}
            </p>

            {error && <Notice kind="error">{error}</Notice>}

            <div className="field">
              <label htmlFor="code">{useRecovery ? "Recovery code" : "Authentication code"}</label>
              {useRecovery ? (
                <input id="code" className="input" type="text" placeholder="XXXXX-XXXXX"
                       value={code} onChange={(e) => setCode(e.target.value)}
                       autoComplete="off" required autoFocus />
              ) : (
                <input id="code" className="input otp" type="text" inputMode="numeric"
                       maxLength={6} placeholder="000000" value={code}
                       onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                       autoComplete="one-time-code" required autoFocus />
              )}
            </div>

            <button className="btn btn-primary btn-block" type="submit" disabled={loading}>
              {loading ? "Verifying..." : "Verify and sign in"}
            </button>

            <p className="auth-note">
              <button type="button" className="text-btn"
                      onClick={() => { setUseRecovery((v) => !v); setCode(""); setError(""); }}>
                {useRecovery ? "Use my authenticator app instead" : "Use a recovery code instead"}
              </button>
            </p>
            <p className="auth-note">
              <button type="button" className="text-btn"
                      onClick={() => { setStep("password"); setCode(""); setError(""); }}>
                Back to sign in
              </button>
            </p>
          </form>
        )}
      </section>

      <section className="auth-hero">
        <div className="hero-inner">
          <span className="hero-tag">Thought of the day</span>
          <div className="quote-mark">“</div>
          <p className="quote-text">{TODAY_QUOTE}</p>
          <p className="quote-by">Myth Solution Pvt Ltd</p>
          <div className="hero-glass">
            Your work is protected by Role-Based Access and a Tamper-evident audit trail.
          </div>
        </div>
      </section>
    </div>
  );
}