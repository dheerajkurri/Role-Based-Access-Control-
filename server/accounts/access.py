from datetime import datetime
from functools import wraps
from zoneinfo import ZoneInfo

from django.conf import settings
from django.http import JsonResponse
from django.utils import timezone

from .audit import log_event


def roles_required(*roles):
    """Server-side check: only signed-in users with one of these roles get through."""
    def decorator(view):
        @wraps(view)
        def wrapper(request, *args, **kwargs):
            if not request.user.is_authenticated:
                return JsonResponse({"error": "Not signed in"}, status=401)
            if request.user.role not in roles:
                log_event(request, request.user.email, "access_denied",
                          request.path, "denied")
                return JsonResponse({"error": "Access denied"}, status=403)
            return view(request, *args, **kwargs)
        return wrapper
    return decorator


# Which sensitivity levels each role can open
VIEW_LEVELS = {
    "admin": {"public", "internal", "confidential", "restricted"},
    "manager": {"public", "internal", "confidential"},
    "employee": {"public", "internal"},
}


def can_view_document(user, doc):
    if user.role in VIEW_LEVELS:
        return doc.sensitivity in VIEW_LEVELS[user.role]
    if user.role == "external":
        not_expired = (doc.external_expires_at is None
                       or doc.external_expires_at > timezone.now())
        return doc.shared_externally and doc.sensitivity != "restricted" and not_expired
    return False  # auditor and any unknown role


def check_context(doc, request):
    """Extra rules on top of the role check: working hours and allowed IPs.
    Returns (allowed, reason)."""
    policy = getattr(settings, "CONTEXT_POLICY", {}).get(doc.sensitivity)
    if not policy:
        return True, ""

    tz = ZoneInfo(getattr(settings, "POLICY_TIMEZONE", "UTC"))
    hour = datetime.now(tz).hour
    start, end = policy.get("hours", (0, 24))
    if not (start <= hour < end):
        return False, f"outside allowed hours ({start}:00 to {end}:00)"

    allowed_ips = policy.get("allowed_ips")
    if allowed_ips:
        ip = request.META.get("REMOTE_ADDR", "")
        if ip not in allowed_ips:
            return False, f"IP {ip} is not allowed"
    return True, ""