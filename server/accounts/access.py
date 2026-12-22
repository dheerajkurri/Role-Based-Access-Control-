from functools import wraps

from django.conf import settings
from django.http import JsonResponse

from .audit import log_event


def login_required_json(view):
    """Signed in is enough (used for the 2FA setup endpoints)."""
    @wraps(view)
    def wrapper(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return JsonResponse({"error": "Not signed in"}, status=401)
        return view(request, *args, **kwargs)
    return wrapper


def mfa_ok(request):
    """Roles that must use 2FA only get in after verifying a code in this session."""
    if request.user.role in settings.MFA_REQUIRED_ROLES:
        return bool(request.session.get("mfa_verified"))
    return True


def roles_required(*roles):
    """Server-side check: signed in, 2FA satisfied, and one of these roles."""
    def decorator(view):
        @wraps(view)
        def wrapper(request, *args, **kwargs):
            if not request.user.is_authenticated:
                return JsonResponse({"error": "Not signed in"}, status=401)
            if not mfa_ok(request):
                log_event(request, request.user.email, "access_denied",
                          request.path + " (2FA not verified)", "denied")
                return JsonResponse({"error": "Two-factor authentication is required",
                                     "code": "mfa_required"}, status=403)
            if request.user.role not in roles:
                log_event(request, request.user.email, "access_denied",
                          request.path, "denied")
                return JsonResponse({"error": "Access denied"}, status=403)
            return view(request, *args, **kwargs)
        return wrapper
    return decorator