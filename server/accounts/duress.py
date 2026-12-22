"""Duress Mode: protects a user who is forced to log in.

Each user can set a second, secret "safety password". Signing in with it looks normal,
but the session is marked and DuressMiddleware answers every request with harmless
decoy data. The real views never run, so real data cannot leak. The admin gets an alert.
"""
import hashlib
import re
from datetime import timedelta

from django.contrib.auth import logout
from django.contrib.auth.backends import ModelBackend
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.http import HttpResponse, HttpResponseNotFound, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from .abac import DOC_ROLES, LEVEL_RANK, effective_clearance
from .access import roles_required
from .audit import get_ip, log_event
from .models import User
from .throttle import is_blocked, register_failure

FLAG = "duress"
LOGIN_PATHS = ("/api/login/", "/admin/login/")
# The only addresses that still reach the real code during a forced session
PASS_THROUGH = ("/api/csrf/", "/api/me/", "/api/login/", "/api/login/totp/", "/api/logout/")

# id, title, level, days old, text
DECOYS = [
    (4, "Holiday calendar", "public", 41, "Office holidays are announced by HR each quarter."),
    (7, "Visitor guide", "public", 33, "Visitors sign in at reception and wear a badge."),
    (11, "Leave request steps", "internal", 26, "Send the leave form to your manager five days before."),
    (15, "Help desk contacts", "internal", 19, "Contact the help desk for laptop and printer problems."),
    (18, "Meeting room plan", "confidential", 12, "Room bookings for next month are being reviewed."),
    (22, "Stationery budget", "restricted", 6, "Draft figures. Final numbers follow next quarter."),
]


# ---------- Login ----------
class DuressBackend(ModelBackend):
    """The normal password check first, then the safety password."""
    def authenticate(self, request, username=None, password=None, **kwargs):
        user = super().authenticate(request, username=username, password=password, **kwargs)
        if user or request is None or not username or not password:
            return user
        user = User.objects.filter(email__iexact=username).first()
        if user is None or not user.duress_hash or not self.user_can_authenticate(user):
            return None
        if not check_password(password, user.duress_hash):
            return None
        request.duress_login = True  # DuressMiddleware marks the session
        return user


class DuressMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        path = request.path

        # A new login always starts from a clean session, so a mark can neither be
        # carried into a normal login nor lost during a forced one
        if request.method == "POST" and path in LOGIN_PATHS:
            if request.user.is_authenticated or request.session.get(FLAG):
                logout(request)

        marked = bool(request.session.get(FLAG))
        if marked and request.user.is_authenticated and path not in PASS_THROUGH:
            return decoy_response(request)

        response = self.get_response(request)

        if getattr(request, "duress_login", False):
            request.session[FLAG] = True
            email = str(User.objects.filter(pk=request.session.get("pending_user_id"))
                        .values_list("email", flat=True).first()
                        or getattr(request.user, "email", ""))
            log_event(request, email, "duress_login", "safety password used", "alert")
        elif marked and path == "/api/login/totp/":
            request.session[FLAG] = True  # keep the mark after the 2FA step
        return response


# ---------- Decoy answers ----------
def _pdf(title, text):
    """A small one-page PDF."""
    def esc(s):
        return s.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")
    page = (f"BT /F1 20 Tf 60 760 Td ({esc(title)}) Tj "
            f"/F1 12 Tf 0 -36 Td ({esc(text)}) Tj ET").encode("latin-1", "replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(page), page),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    start = len(out)
    out += b"xref\n0 6\n0000000000 65535 f \n"
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % start


def _decoys_for(user):
    if user.role not in DOC_ROLES:
        return []
    limit = LEVEL_RANK[effective_clearance(user)]
    return [d for d in DECOYS if LEVEL_RANK[d[2]] <= limit]


def _decoy_json(user, d):
    doc_id, title, level, days, _text = d
    return {
        "id": doc_id, "title": title, "description": "", "sensitivity": level,
        "department": "", "owner": "records@" + user.email.split("@")[-1],
        "shared_externally": user.role == "external", "external_expires_at": None,
        "created_at": (timezone.now() - timedelta(days=days)).isoformat(),
        "filename": title.replace(" ", "_") + ".pdf",
    }


def _error(message, status):
    return JsonResponse({"error": message}, status=status)


def decoy_response(request):
    user, path, method = request.user, request.path, request.method
    is_admin = user.role == "admin"
    reviewer = user.role in ("admin", "auditor")
    denied = _error("Access denied", 403)
    log_event(request, user.email, "duress_activity", f"{method} {path}", "alert")

    if not path.startswith("/api/"):
        return HttpResponseNotFound("Not Found")

    # Opening a decoy
    m = re.fullmatch(r"/api/documents/(\d+)/download/", path)
    if m:
        for d in _decoys_for(user):
            if d[0] == int(m.group(1)):
                response = HttpResponse(_pdf(d[1], d[4]), content_type="application/pdf")
                name = d[1].replace(" ", "_") + ".pdf"
                response["Content-Disposition"] = f'attachment; filename="{name}"'
                return response
        return denied

    if path.startswith("/api/shares/") and path != "/api/shares/":
        return _error("This link is invalid or was revoked", 404)

    # Uploads, deletions and settings never change anything
    if method != "GET":
        return _error("The server is busy. Please try again later.", 503)

    if path == "/api/documents/":
        if user.role not in DOC_ROLES:
            return denied
        return JsonResponse({"documents": [_decoy_json(user, d) for d in _decoys_for(user)]})
    if path == "/api/delete-requests/":
        return JsonResponse({"requests": [], "pending": 0}) if user.role in DOC_ROLES else denied
    if path == "/api/shares/":
        return JsonResponse({"shares": [], "documents": [], "my_ip": get_ip(request)})
    if path == "/api/users/":
        return JsonResponse({"users": [{
            "id": user.id, "email": user.email, "role": user.role,
            "department": user.department, "clearance": effective_clearance(user),
            "totp_enabled": user.totp_enabled, "is_active": True}]}) if is_admin else denied
    if path == "/api/policies/":
        return JsonResponse({"policies": []}) if is_admin else denied
    if path == "/api/ghost/":
        return JsonResponse({"trapped": [], "traps": [], "logins": [], "accounts": [],
                             "hours": {"start": 7, "end": 21}}) if reviewer else denied
    if path == "/api/warnings/":
        return JsonResponse({"warnings": []}) if reviewer else denied
    if path == "/api/alerts/":
        return JsonResponse({"alerts": []}) if reviewer else denied
    if path == "/api/audit/":
        when = (user.last_login or timezone.now()).isoformat()
        return JsonResponse({"total": 1, "entries": [{
            "id": 1, "timestamp": when, "user_email": user.email, "action": "login",
            "target": "", "result": "success", "ip_address": get_ip(request),
            "entry_hash": hashlib.sha256(when.encode()).hexdigest()}]}) if reviewer else denied
    if path == "/api/audit/verify/":
        return JsonResponse({"ok": True, "checked": 1, "broken_at_id": None}) if reviewer else denied
    return _error("Not found", 404)


# ---------- Setting the safety password (normal sessions only) ----------
@roles_required("admin", "manager", "employee", "auditor", "external")
@require_http_methods(["GET", "POST"])
def safety_password(request):
    from .api import IP_WINDOW_SECONDS, _json_body

    user = request.user
    if request.method == "GET":
        return JsonResponse({"enabled": bool(user.duress_hash)})

    if is_blocked(request, "safety", 10):
        return _error("Too many attempts. Try again in a few minutes.", 429)
    data = _json_body(request)
    if data is None:
        return _error("Invalid request", 400)
    if not user.check_password(str(data.get("password") or "")):
        register_failure(request, "safety", IP_WINDOW_SECONDS)
        log_event(request, user.email, "safety_password", "wrong password", "failed")
        return _error("Your current password is incorrect", 400)

    new = str(data.get("safety_password") or "")
    if not new:  # empty = turn it off
        user.duress_hash = ""
        user.save(update_fields=["duress_hash"])
        log_event(request, user.email, "safety_password", "turned off", "success")
        return JsonResponse({"enabled": False})

    if user.check_password(new):
        return _error("The safety password must be different from your real password", 400)
    try:
        validate_password(new, user)
    except ValidationError as e:
        return _error(" ".join(e.messages), 400)
    user.duress_hash = make_password(new)
    user.save(update_fields=["duress_hash"])
    log_event(request, user.email, "safety_password", "set", "success")
    return JsonResponse({"enabled": True})
