from collections import defaultdict
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.conf import settings
from django.utils import timezone

from .models import AuditLog

LOOKBACK_HOURS = 24
WINDOW_MINUTES = 10
DENIED_THRESHOLD = 5      # denied or failed events by one user inside the window
DOWNLOAD_THRESHOLD = 20   # files opened by one user inside the window
QUIET_HOURS = (22, 6)     # logins from 22:00 to 06:00 are flagged


def _max_burst(times):
    """Most events that fall inside one sliding window. Returns (count, last_time)."""
    window = timedelta(minutes=WINDOW_MINUTES)
    best, best_time, start = 0, None, 0
    for end in range(len(times)):
        while times[end] - times[start] > window:
            start += 1
        if end - start + 1 > best:
            best, best_time = end - start + 1, times[end]
    return best, best_time


def compute_alerts():
    """Rule-based alerts, computed from the tamper-evident audit log."""
    since = timezone.now() - timedelta(hours=LOOKBACK_HOURS)
    entries = AuditLog.objects.filter(timestamp__gte=since).order_by("timestamp")
    tz = ZoneInfo(getattr(settings, "POLICY_TIMEZONE", "UTC"))

    denied, downloads, found = defaultdict(list), defaultdict(list), []
    duress = {}  # user -> their latest forced login
    ghosts = {}  # user -> their latest Ghost Mode entry
    risky = {}   # user -> their latest suspicious login

    for e in entries:
        user = e.user_email or "(unknown)"
        if e.result in ("denied", "failed"):
            denied[user].append(e.timestamp)
        if e.action in ("document_open", "document_download") and e.result == "allowed":
            downloads[user].append(e.timestamp)
        if e.action == "duress_login":
            duress[user] = {"severity": "high", "rule": "Duress login", "user_email": user,
                            "ip": e.ip_address or "unknown", "actions": 0, "at": e.timestamp}
        if e.action == "duress_activity" and user in duress:
            duress[user]["actions"] += 1
            duress[user]["at"] = e.timestamp
        if e.action == "ghost_start":
            risky.pop(user, None)
            ghosts[user] = {"why": e.target, "ip": e.ip_address, "steps": 0,
                            "at": e.timestamp, "open": True}
        if e.action == "ghost_activity" and user in ghosts:
            ghosts[user]["steps"] += 1
            ghosts[user]["at"] = e.timestamp
        if e.action == "ghost_release" and e.target in ghosts:
            ghosts[e.target]["open"] = False
        if e.action == "risk_warning":
            risky[user] = e
        if e.action == "risk_clear":
            risky.pop(e.target, None)
        if e.action == "account_locked":
            found.append((e.timestamp, {
                "severity": "high", "rule": "Account locked",
                "user_email": user, "detail": e.target,
                "last_seen": e.timestamp.isoformat()}))
        if e.action == "login" and e.result == "success":
            local = e.timestamp.astimezone(tz)
            if local.hour >= QUIET_HOURS[0] or local.hour < QUIET_HOURS[1]:
                found.append((e.timestamp, {
                    "severity": "medium", "rule": "Login at an unusual hour",
                    "user_email": user, "detail": f"at {local.strftime('%H:%M')}",
                    "last_seen": e.timestamp.isoformat()}))

    for info in duress.values():
        at, ip, actions = info.pop("at"), info.pop("ip"), info.pop("actions")
        found.append((at, {
            **info, "last_seen": at.isoformat(),
            "detail": f"Safety password used from {ip}. "
                      f"{actions} request(s) answered with decoys."}))

    for user, g in ghosts.items():
        found.append((g["at"], {
            "severity": "high" if g["open"] else "medium",
            "rule": "Intruder trapped" if g["open"] else "Intruder released",
            "user_email": user, "last_seen": g["at"].isoformat(),
            "detail": g["why"] + (f". From {g['ip']}" if g["ip"] else "")
                      + f". {g['steps']} step(s) recorded."}))

    for user, e in risky.items():
        found.append((e.timestamp, {
            "severity": "high", "rule": "Suspicious login", "user_email": user,
            "detail": f"{e.target}. From {e.ip_address or 'unknown'}.",
            "last_seen": e.timestamp.isoformat()}))

    for user, times in denied.items():
        count, last = _max_burst(times)
        if count >= DENIED_THRESHOLD:
            found.append((last, {
                "severity": "high", "rule": "Repeated denied or failed attempts",
                "user_email": user, "detail": f"{count} within {WINDOW_MINUTES} minutes",
                "last_seen": last.isoformat()}))

    for user, times in downloads.items():
        count, last = _max_burst(times)
        if count >= DOWNLOAD_THRESHOLD:
            found.append((last, {
                "severity": "medium", "rule": "Unusually many files opened",
                "user_email": user, "detail": f"{count} within {WINDOW_MINUTES} minutes",
                "last_seen": last.isoformat()}))

    found.sort(key=lambda item: item[0], reverse=True)
    return [alert for _, alert in found]
