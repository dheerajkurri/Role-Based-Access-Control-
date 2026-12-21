import { LEVEL_LABEL } from "./config";

const LEVEL_TONE = { public: "ok", internal: "info", confidential: "warn", restricted: "bad" };

export function ResultBadge({ result }) {
  const good = result === "success" || result === "allowed";
  return <span className={"badge " + (good ? "ok" : "bad")}>{result}</span>;
}

export function LevelBadge({ level }) {
  return <span className={"badge " + (LEVEL_TONE[level] || "info")}>{LEVEL_LABEL[level] || level}</span>;
}

export function Notice({ kind, children }) {
  return <div className={"notice " + kind}>{children}</div>;
}