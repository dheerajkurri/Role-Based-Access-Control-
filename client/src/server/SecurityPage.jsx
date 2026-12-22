import { useState } from "react";
import { api } from "./api";
import { Icon } from "./icons";
import { Notice } from "./ui";
import "./Login.css";

export default function SecurityPage({ user, forced, onUserChange }) {
  const [stage, setStage] = useState("idle"); // idle | scan | codes
  const [setup, setSetup] = useState(null);   // { secret, qr }
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState([]);
  const [saved, setSaved] = useState(false);
  const [mode, setMode] = useState(null);     // "disable" | "regenerate"
  const [password, setPassword] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function clearMessages() {
    setError("");
    setMessage("");
  }

  async function refreshUser() {
    onUserChange(await api("/api/me/"));
  }

  async function startSetup() {
    clearMessages();
    setBusy(true);
    try {
      setSetup(await api("/api/2fa/setup/", { method: "POST", body: "{}" }));
      setStage("scan");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(e) {
    e.preventDefault();
    clearMessages();
    setBusy(true);
    try {
      const data = await api("/api/2fa/enable/", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setCodes(data.recovery_codes);
      setSetup(null);
      setCode("");
      setSaved(false);
      setStage("codes");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setStage("idle");
    setCodes([]);
    await refreshUser();
  }

  async function submitSensitive(e) {
    e.preventDefault();
    clearMessages();
    setBusy(true);
    try {
      const path = mode === "disable" ? "/api/2fa/disable/" : "/api/2fa/recovery-codes/";
      const data = await api(path, {
        method: "POST",
        body: JSON.stringify({ password, code: authCode }),
      });
      setPassword("");
      setAuthCode("");
      if (mode === "disable") {
        setMode(null);
        setMessage("Two-factor authentication is now off.");
        await refreshUser();
      } else {
        setMode(null);
        setCodes(data.recovery_codes);
        setSaved(false);
        setStage("codes");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function downloadCodes() {
    const text =
      "Recovery codes for " + user.email + "\n\n" + codes.join("\n") +
      "\n\nEach code works once. Keep this file somewhere private.\n";
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setMessage("Codes copied to the clipboard.");
    } catch {
      setError("Copy failed. Download the file instead.");
    }
  }

  return (
    <>
      {forced && (
        <Notice kind="error">
          Your role requires two-factor authentication. Set it up to continue.
        </Notice>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Two-factor authentication</h3>
            <p className="card-sub">
              Adds a 6-digit code from an authenticator app to your sign-in.
              {user.mfa_required ? " Required for your role." : " Optional for your role."}
            </p>
          </div>
          <span className={"badge " + (user.totp_enabled ? "ok" : "warn")}>
            {user.totp_enabled ? "On" : "Off"}
          </span>
        </div>

        {stage === "idle" && !user.totp_enabled && (
          <button className="btn btn-primary" onClick={startSetup} disabled={busy}>
            <Icon name="lock" size={16} /> {busy ? "Starting..." : "Set up authenticator app"}
          </button>
        )}

        {stage === "scan" && setup && (
          <div className="stack">
            <p className="card-sub">
              1. Open Google Authenticator or Microsoft Authenticator and add an account.
              2. Scan this code, or choose "enter a setup key" and type the key below.
              3. Enter the 6-digit code the app shows.
            </p>
            <div className="qr-box">
              <img src={setup.qr} alt="QR code for the authenticator app" />
              <div className="stack">
                <div className="card-sub">Setup key</div>
                <div className="secret">{setup.secret}</div>
              </div>
            </div>
            <form onSubmit={confirmSetup} className="inline-form">
              <input className="input otp" type="text" inputMode="numeric" maxLength={6}
                     placeholder="000000" value={code}
                     onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                     autoComplete="one-time-code" required />
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? "Checking..." : "Verify and turn on"}
              </button>
            </form>
          </div>
        )}

        {stage === "codes" && (
          <div className="stack">
            <Notice kind="success">
              Two-factor authentication is on. Save these recovery codes now. They are shown only once.
            </Notice>
            <div className="codes-grid">
              {codes.map((c) => <div key={c}>{c}</div>)}
            </div>
            <div className="toolbar">
              <button className="btn btn-ghost btn-sm" onClick={copyCodes}>Copy</button>
              <button className="btn btn-ghost btn-sm" onClick={downloadCodes}>
                <Icon name="download" size={15} /> Download
              </button>
            </div>
            <label className="check">
              <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
              I have saved these codes somewhere safe
            </label>
            <div>
              <button className="btn btn-primary" onClick={finish} disabled={!saved}>Continue</button>
            </div>
          </div>
        )}

        {stage === "idle" && user.totp_enabled && (
          <div className="stack">
            <div className="toolbar">
              <button className="btn btn-ghost btn-sm"
                      onClick={() => { clearMessages(); setMode("regenerate"); }}>
                New recovery codes
              </button>
              {!user.mfa_required && (
                <button className="btn btn-ghost btn-sm"
                        onClick={() => { clearMessages(); setMode("disable"); }}>
                  Turn off
                </button>
              )}
            </div>

            {mode && (
              <form className="form-grid" onSubmit={submitSensitive}>
                <div className="span-2 card-sub">
                  {mode === "disable"
                    ? "Confirm with your password and a current code to turn 2FA off."
                    : "Confirm with your password and a current code. Your old recovery codes stop working."}
                </div>
                <div className="field">
                  <label htmlFor="s-pass">Password</label>
                  <input id="s-pass" className="input" type="password" value={password}
                         onChange={(e) => setPassword(e.target.value)}
                         autoComplete="current-password" required />
                </div>
                <div className="field">
                  <label htmlFor="s-code">Authenticator code</label>
                  <input id="s-code" className="input" type="text" inputMode="numeric"
                         maxLength={6} value={authCode}
                         onChange={(e) => setAuthCode(e.target.value.replace(/\D/g, ""))}
                         autoComplete="one-time-code" required />
                </div>
                <div className="form-actions span-2">
                  <button className="btn btn-ghost" type="button" onClick={() => setMode(null)}>
                    Cancel
                  </button>
                  <button className="btn btn-primary" type="submit" disabled={busy}
                          style={{ marginLeft: 10 }}>
                    {busy ? "Working..." : "Confirm"}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>
    </>
  );
}