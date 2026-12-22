"""Risk score: notices an intruder from the login itself, before they touch a trap file.

Every login starts at 0. Suspicious signs add points. From WARN points the admin gets a
warning with a "Move to Ghost" button, and from TRAP points Ghost Mode starts by itself.
Fake accounts are the second trap: nobody uses them, so any login there is an intruder.
"""
import hashlib
import json
import secrets
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_http_methods, require_POST

from .access import roles_required
from .audit import get_ip, log_event
from .models import AuditLog, GhostSettings, KnownLogin, LoginRisk, User

WARN, TRAP = 40, 70                   # scores for the warning and for Ghost Mode
POINTS = {"passwords": 30, "device": 30, "hour": 20, "ip": 10, "forbidden": 20, "downloads": 40}
WRONG_PASSWORDS = 3                   # wrong tries in the last hour
FAST_OPENS = 10                       # different files opened within one minute
TRAPPABLE = ("manager", "employee", "external")   # admins manage the traps
# An admin tab left open in the same browser asks for these by itself, so they give no points
BACKGROUND = ("/api/ghost/", "/api/alerts/", "/api/warnings/")
DEVICE_COOKIE = "device"
DEVICE_AGE = 365 * 24 * 60 * 60


def _error(message, status):
    return JsonResponse({"error": message}, status=status)


def trap(request, user, why):
    """Switch an account to the fake portal. Every session of the account is included."""
    user.ghost_since = timezone.now()
    user.save(update_fields=["ghost_since"])
    log_event(request, user.email, "ghost_start", why, "alert")


def describe(risk):
    return f"Risk score {risk.score}: " + ", ".join(
        f"{r['text']} ({r['points']})" for r in risk.reasons)


# ---------- Signs at the login ----------
def _device_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _is_new(user, kind, value):
    """True if this user has known devices (or addresses) and this is not one of them."""
    known = set(KnownLogin.objects.filter(user=user, kind=kind).values_list("value", flat=True))
    return bool(known) and value not in known


def _trust(user, device, ip):
    for kind, value in (("device", device), ("ip", ip)):
        if value:
            KnownLogin.objects.get_or_create(user=user, kind=kind, value=value)


def _wrong_passwords(user, ip):
    """Wrong passwords or codes in the last hour, since the last good login from this address."""
    log = AuditLog.objects.filter(user_email__iexact=user.email,
                                  action__in=("login", "login_totp"),
                                  timestamp__gte=timezone.now() - timedelta(hours=1))
    good = list(log.filter(result="success", ip_address=ip).order_by("-id")
                .values_list("id", flat=True)[:2])        # the first one is this login
    if len(good) == 2:
        log = log.filter(id__gt=good[1])
    return log.filter(result="failed").count()


def _outside_work_hours():
    hours = GhostSettings.load()
    now = timezone.now().astimezone(ZoneInfo(settings.POLICY_TIMEZONE)).hour
    if hours.start < hours.end:
        return not hours.start <= now < hours.end
    return hours.end <= now < hours.start                 # for example 20:00 to 06:00


def after_login(request, response):
    """Called by GhostMiddleware when a login has just succeeded."""
    user, ip = request.user, get_ip(request)
    if user.role not in TRAPPABLE:
        return
    if user.is_decoy:
        started = AuditLog.objects.filter(user_email=user.email, action="ghost_start",
                                          timestamp__gte=user.ghost_since).exists()
        if started:
            log_event(request, user.email, "ghost_activity", "Logged in again", "alert")
        else:
            trap(request, user, "Logged in to a fake account that nobody uses")
        return
    if user.ghost_since:
        log_event(request, user.email, "ghost_activity", "Logged in again", "alert")
        return

    token = request.COOKIES.get(DEVICE_COOKIE) or ""
    if not 20 <= len(token) <= 100:
        token = secrets.token_urlsafe(32)
        response.set_cookie(DEVICE_COOKIE, token, max_age=DEVICE_AGE, httponly=True,
                            samesite="Lax", secure=settings.SESSION_COOKIE_SECURE)
    device = _device_hash(token)

    signs = []
    wrong = _wrong_passwords(user, ip)
    if wrong >= WRONG_PASSWORDS:
        signs.append(("passwords", f"{wrong} wrong passwords before the login"))
    if _is_new(user, "device", device):
        signs.append(("device", "New browser or device"))
    if _outside_work_hours():
        signs.append(("hour", "Login outside work hours"))
    if ip and _is_new(user, "ip", ip):
        signs.append(("ip", f"New IP address {ip}"))

    # A second login from the same browser replaces the earlier entry
    LoginRisk.objects.filter(user=user, device=device).delete()
    if signs:
        add_points(request, signs, device)
    if sum(POINTS[key] for key, _text in signs) < WARN:
        _trust(user, device, ip)      # a normal login: remember this device and address


# ---------- Points ----------
def add_points(request, signs, device=""):
    """Add (key, text) signs to the score of this login. The same text counts only once."""
    user = request.user
    risk = LoginRisk.objects.filter(id=request.session.get("risk"), user=user).first()
    if risk is None:
        risk = LoginRisk(user=user, ip=get_ip(request) or "", device=device)
    seen = {r["text"] for r in risk.reasons}
    new = [{"text": text, "points": POINTS[key]} for key, text in signs if text not in seen]
    if not new:
        return
    risk.reasons = risk.reasons + new
    risk.score += sum(r["points"] for r in new)
    risk.save()
    request.session["risk"] = risk.id
    if risk.score >= TRAP:
        trap(request, user, describe(risk))
    elif risk.score >= WARN:
        log_event(request, user.email, "risk_warning", describe(risk), "alert")


def after_request(request, response):
    """Called by GhostMiddleware after each normal request of a manager, employee or external."""
    path = request.path
    if request.method == "GET" and path in BACKGROUND:
        return
    if path.startswith("/admin/"):
        add_points(request, [("forbidden", "Tried the page /admin/")])
    elif response.status_code == 403 and isinstance(response, JsonResponse):
        # Exactly "Access denied" means: not for this role. Hour and IP rules say more.
        if json.loads(response.content) == {"error": "Access denied"}:
            add_points(request, [("forbidden", f"Tried {path}"[:80])])
    elif path.endswith("/download/") and response.status_code == 200:
        count = AuditLog.objects.filter(
            user_email=request.user.email, action="document_open", result="allowed",
            timestamp__gte=timezone.now() - timedelta(minutes=1)
        ).values("target").distinct().count()
        if count >= FAST_OPENS:
            add_points(request, [("downloads", f"{FAST_OPENS} files in one minute")])


# ---------- Admin page ----------
def overview():
    """The part of the Ghost Mode page that belongs to this file."""
    risks = LoginRisk.objects.select_related("user").filter(
        score__gte=WARN, user__ghost_since__isnull=True,
        updated_at__gte=timezone.now() - timedelta(hours=24)).order_by("-updated_at")
    hours = GhostSettings.load()
    return {
        "logins": [{"id": r.id, "email": r.user.email, "role": r.user.role, "score": r.score,
                    "reasons": r.reasons, "ip": r.ip, "time": r.updated_at.isoformat()}
                   for r in risks],
        "accounts": [{"id": u.id, "email": u.email, "created_at": u.date_joined.isoformat()}
                     for u in User.objects.filter(is_decoy=True).order_by("email")],
        "hours": {"start": hours.start, "end": hours.end},
    }


@roles_required("admin")
@require_POST
def login_decide(request, risk_id, choice):
    risk = LoginRisk.objects.select_related("user").filter(id=risk_id, score__gte=WARN).first()
    if risk is None or risk.user.ghost_since:
        return _error("This login is no longer in the list", 404)
    if choice == "move":
        log_event(request, request.user.email, "ghost_move", risk.user.email, "success")
        trap(None, risk.user, f"Moved by the admin. {describe(risk)}")
    else:
        _trust(risk.user, risk.device, risk.ip)
        log_event(request, request.user.email, "risk_clear", risk.user.email, "success")
        reset(risk.user)
    return JsonResponse({"ok": True})


def reset(user):
    """Start again from 0, after the admin said the login is safe or released the account."""
    LoginRisk.objects.filter(user=user).delete()


@roles_required("admin")
@require_POST
def work_hours(request):
    from .api import _json_body
    data = _json_body(request) or {}
    start, end = data.get("start"), data.get("end")
    if any(type(v) is not int or not 0 <= v <= 24 for v in (start, end)) or start == end:
        return _error("Choose two different hours from 0 to 24", 400)
    hours = GhostSettings.load()
    hours.start, hours.end = start, end
    hours.save()
    log_event(request, request.user.email, "work_hours", f"{start}:00 to {end}:00", "success")
    return JsonResponse({"start": start, "end": end})


@roles_required("admin")
@require_POST
def decoy_create(request):
    from .api import _json_body
    data = _json_body(request) or {}
    email = str(data.get("email") or "").strip().lower()
    password = str(data.get("password") or "")
    try:
        validate_email(email)
    except ValidationError:
        return _error("Enter a valid email address", 400)
    if not 6 <= len(password) <= 100:      # easy to guess on purpose: nothing real is inside
        return _error("The password needs 6 to 100 characters", 400)
    if User.objects.filter(email__iexact=email).exists():
        return _error("A user with this email already exists", 400)
    # Trapped from the first second, so this account can never reach real data
    user = User.objects.create_user(email=email, password=password, role="manager",
                                    is_decoy=True, ghost_since=timezone.now())
    log_event(request, request.user.email, "decoy_create", user.email, "success")
    return JsonResponse({"id": user.id}, status=201)


@roles_required("admin")
@require_http_methods(["DELETE"])
def decoy_delete(request, user_id):
    user = User.objects.filter(id=user_id, is_decoy=True).first()
    if user is None:
        return _error("Not a fake account", 404)
    log_event(request, request.user.email, "decoy_delete", user.email, "success")
    user.delete()
    return JsonResponse({"ok": True})
