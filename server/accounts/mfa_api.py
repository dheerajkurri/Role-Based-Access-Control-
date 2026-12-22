import time
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model, login
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_POST

from .access import login_required_json, roles_required
from .api import (IP_FAILURE_LIMIT, IP_WINDOW_SECONDS, LOCK_MINUTES,
                  MAX_FAILED_ATTEMPTS, _json_body, me_payload)
from .audit import log_event
from .mfa import (check_totp, encrypt_secret, end_sessions, generate_recovery_codes,
                  matching_step, new_secret, provisioning_uri, qr_data_uri,
                  recovery_codes_left, use_recovery_code)
from .models import RecoveryCode
from .throttle import clear_failures, is_blocked, register_failure

User = get_user_model()

PENDING_MAX_AGE = 5 * 60      # seconds allowed between the password and the code
SETUP_MAX_AGE = 10 * 60
MAX_CODE_TRIES = 5


def _clear_pending(request):
    for key in ("pending_user_id", "pending_at", "pending_tries"):
        request.session.pop(key, None)


# ---------- Second step of the login ----------
@require_POST
def login_totp(request):
    if is_blocked(request, "login", IP_FAILURE_LIMIT):
        return JsonResponse({"error": "Too many attempts. Try again in a few minutes."}, status=429)

    data = _json_body(request)
    if data is None:
        return JsonResponse({"error": "Invalid request"}, status=400)

    pending_id = request.session.get("pending_user_id")
    started = request.session.get("pending_at", 0)
    if not pending_id or time.time() - started > PENDING_MAX_AGE:
        _clear_pending(request)
        return JsonResponse({"error": "Your sign-in expired. Please sign in again.",
                             "code": "restart"}, status=401)

    user = User.objects.filter(pk=pending_id, is_active=True).first()
    if user is None:
        _clear_pending(request)
        return JsonResponse({"error": "Please sign in again.", "code": "restart"}, status=401)
    if user.is_locked():
        _clear_pending(request)
        return JsonResponse({"error": "Account locked. Try again later.", "code": "restart"},
                            status=423)

    code = str(data.get("code") or "")
    recovery = str(data.get("recovery_code") or "")
    used_recovery = False
    if recovery:
        ok = use_recovery_code(user, recovery)
        used_recovery = ok
    else:
        ok = check_totp(user, code)

    if not ok:
        tries = request.session.get("pending_tries", 0) + 1
        request.session["pending_tries"] = tries
        register_failure(request, "login", IP_WINDOW_SECONDS)
        user.failed_attempts += 1
        log_event(request, user.email, "login_totp", "wrong code", "failed")

        if user.failed_attempts >= MAX_FAILED_ATTEMPTS:
            user.locked_until = timezone.now() + timedelta(minutes=LOCK_MINUTES)
            user.failed_attempts = 0
            user.save(update_fields=["failed_attempts", "locked_until"])
            _clear_pending(request)
            log_event(request, user.email, "account_locked", f"{LOCK_MINUTES} minutes", "denied")
            return JsonResponse(
                {"error": f"Too many wrong codes. Account locked for {LOCK_MINUTES} minutes.",
                 "code": "restart"}, status=423)

        user.save(update_fields=["failed_attempts"])
        if tries >= MAX_CODE_TRIES:
            _clear_pending(request)
            return JsonResponse({"error": "Too many wrong codes. Please sign in again.",
                                 "code": "restart"}, status=401)
        return JsonResponse({"error": "Incorrect code"}, status=401)

    clear_failures(request, "login")
    user.failed_attempts = 0
    user.locked_until = None
    user.save(update_fields=["failed_attempts", "locked_until"])
    _clear_pending(request)
    login(request, user)
    request.session["mfa_verified"] = True
    log_event(request, user.email, "login",
              "2FA recovery code" if used_recovery else "2FA code", "success")

    payload = me_payload(user, request.session)
    if used_recovery:
        payload["recovery_codes_left"] = recovery_codes_left(user)
    return JsonResponse(payload)


# ---------- Enrolment ----------
@require_POST
@login_required_json
def twofa_setup(request):
    user = request.user
    if user.totp_enabled:
        return JsonResponse({"error": "Two-factor authentication is already on"}, status=400)
    secret = new_secret()
    request.session["totp_setup"] = {"secret": secret, "tries": 0, "at": time.time()}
    uri = provisioning_uri(user.email, secret)
    return JsonResponse({"secret": secret, "qr": qr_data_uri(uri)})


@require_POST
@login_required_json
def twofa_enable(request):
    user = request.user
    data = _json_body(request) or {}
    setup = request.session.get("totp_setup")

    if not setup or time.time() - setup["at"] > SETUP_MAX_AGE:
        request.session.pop("totp_setup", None)
        return JsonResponse({"error": "Setup expired. Start again."}, status=400)
    if setup["tries"] >= MAX_CODE_TRIES:
        request.session.pop("totp_setup", None)
        return JsonResponse({"error": "Too many wrong codes. Start again."}, status=400)

    step = matching_step(setup["secret"], str(data.get("code") or ""))
    if step is None:
        setup["tries"] += 1
        request.session["totp_setup"] = setup
        log_event(request, user.email, "2fa_enable", "wrong code", "failed")
        return JsonResponse(
            {"error": "Incorrect code. Check the clock on your phone and try again."}, status=400)

    user.totp_secret_enc = encrypt_secret(setup["secret"])
    user.totp_enabled = True
    user.totp_last_step = step
    user.save(update_fields=["totp_secret_enc", "totp_enabled", "totp_last_step"])
    codes = generate_recovery_codes(user)

    request.session.pop("totp_setup", None)
    request.session["mfa_verified"] = True
    request.session.cycle_key()  # new session id after a security change
    log_event(request, user.email, "2fa_enabled", "", "success")
    return JsonResponse({"recovery_codes": codes})


# ---------- Changing 2FA (needs the password AND a current code) ----------
def _reauth(request):
    """Returns an error response, or None when the password and code are both correct."""
    user = request.user
    if is_blocked(request, "2fa", 10):
        return JsonResponse({"error": "Too many attempts. Try again in a few minutes."}, status=429)
    data = _json_body(request)
    if data is None:
        return JsonResponse({"error": "Invalid request"}, status=400)
    password = str(data.get("password") or "")
    code = str(data.get("code") or "")
    if not user.check_password(password) or not check_totp(user, code):
        register_failure(request, "2fa", IP_WINDOW_SECONDS)
        log_event(request, user.email, "2fa_reauth", "wrong password or code", "failed")
        return JsonResponse({"error": "Incorrect password or code"}, status=400)
    return None


@require_POST
@login_required_json
def twofa_disable(request):
    user = request.user
    if user.role in settings.MFA_REQUIRED_ROLES:
        return JsonResponse(
            {"error": "Your role must keep two-factor authentication on"}, status=403)
    if not user.totp_enabled:
        return JsonResponse({"error": "Two-factor authentication is not on"}, status=400)
    error = _reauth(request)
    if error:
        return error
    user.totp_enabled = False
    user.totp_secret_enc = ""
    user.totp_last_step = 0
    user.save(update_fields=["totp_enabled", "totp_secret_enc", "totp_last_step"])
    RecoveryCode.objects.filter(user=user).delete()
    log_event(request, user.email, "2fa_disabled", "", "success")
    return JsonResponse({"ok": True})


@require_POST
@login_required_json
def twofa_new_codes(request):
    user = request.user
    if not user.totp_enabled:
        return JsonResponse({"error": "Two-factor authentication is not on"}, status=400)
    error = _reauth(request)
    if error:
        return error
    codes = generate_recovery_codes(user)
    log_event(request, user.email, "2fa_codes_regenerated", "", "success")
    return JsonResponse({"recovery_codes": codes})


# ---------- Admin: reset someone else's 2FA (lost phone) ----------
@require_POST
@roles_required("admin")
def reset_user_2fa(request, user_id):
    target = User.objects.filter(id=user_id).first()
    if target is None:
        return JsonResponse({"error": "User not found"}, status=404)
    if target.pk == request.user.pk:
        return JsonResponse(
            {"error": "Use your recovery codes, or ask another admin to reset yours"}, status=400)
    target.totp_enabled = False
    target.totp_secret_enc = ""
    target.totp_last_step = 0
    target.save(update_fields=["totp_enabled", "totp_secret_enc", "totp_last_step"])
    RecoveryCode.objects.filter(user=target).delete()
    end_sessions(target)
    log_event(request, request.user.email, "2fa_reset", target.email, "success")
    return JsonResponse({"ok": True})