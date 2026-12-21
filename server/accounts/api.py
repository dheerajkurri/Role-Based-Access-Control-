import json
from datetime import timedelta

from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_http_methods, require_POST

from .access import roles_required
from .audit import log_event
from .throttle import clear_failures, is_blocked, register_failure

User = get_user_model()
VALID_ROLES = [value for value, _label in User.ROLE_CHOICES]

MAX_FAILED_ATTEMPTS = 5       # wrong passwords before one account locks
LOCK_MINUTES = 15
IP_FAILURE_LIMIT = 15         # failed logins from one address before it is blocked
IP_WINDOW_SECONDS = 10 * 60


def _user_json(user):
    return {"email": user.email, "role": user.role}


def _json_body(request):
    """Parse the body as a JSON object, or return None if it is anything else."""
    try:
        data = json.loads(request.body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
    return data if isinstance(data, dict) else None


@ensure_csrf_cookie
def csrf(request):
    return JsonResponse({"ok": True})


@require_POST
def login_api(request):
    if is_blocked(request, "login", IP_FAILURE_LIMIT):
        log_event(request, "", "login", "too many attempts from this address", "denied")
        return JsonResponse(
            {"error": "Too many attempts. Try again in a few minutes."}, status=429)

    data = _json_body(request)
    if data is None:
        return JsonResponse({"error": "Invalid request"}, status=400)

    email = str(data.get("email") or "").strip().lower()
    password = str(data.get("password") or "")
    if len(email) > 254 or len(password) > 256:
        register_failure(request, "login", IP_WINDOW_SECONDS)
        return JsonResponse({"error": "Incorrect email or password"}, status=401)

    account = User.objects.filter(email__iexact=email).first()

    # Locked accounts are refused before the password is even checked
    if account and account.is_locked():
        minutes = int((account.locked_until - timezone.now()).total_seconds() // 60) + 1
        log_event(request, email, "login", "account locked", "denied")
        return JsonResponse(
            {"error": f"Account locked. Try again in {minutes} minute(s)."}, status=423)

    user = authenticate(request, username=account.email if account else email,
                        password=password)

    if user is None:
        register_failure(request, "login", IP_WINDOW_SECONDS)
        if account:
            account.failed_attempts += 1
            if account.failed_attempts >= MAX_FAILED_ATTEMPTS:
                account.locked_until = timezone.now() + timedelta(minutes=LOCK_MINUTES)
                account.failed_attempts = 0
                log_event(request, email, "account_locked",
                          f"{LOCK_MINUTES} minutes", "denied")
            account.save(update_fields=["failed_attempts", "locked_until"])
        log_event(request, email, "login", "wrong credentials", "failed")
        return JsonResponse({"error": "Incorrect email or password"}, status=401)

    clear_failures(request, "login")
    user.failed_attempts = 0
    user.locked_until = None
    user.save(update_fields=["failed_attempts", "locked_until"])
    login(request, user)  # Django starts a fresh session here
    log_event(request, user.email, "login", "", "success")
    return JsonResponse(_user_json(user))


@require_POST
def logout_api(request):
    if request.user.is_authenticated:
        log_event(request, request.user.email, "logout", "", "success")
    logout(request)
    return JsonResponse({"ok": True})


def me(request):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Not signed in"}, status=401)
    return JsonResponse(_user_json(request.user))


@roles_required("admin")
@require_http_methods(["GET", "POST"])
def users_api(request):
    if request.method == "GET":
        users = User.objects.order_by("email")
        return JsonResponse({"users": [
            {"id": u.id, "email": u.email, "role": u.role, "is_active": u.is_active}
            for u in users
        ]})

    data = _json_body(request)
    if data is None:
        return JsonResponse({"error": "Invalid request"}, status=400)

    email = str(data.get("email") or "").strip().lower()
    role = data.get("role")
    password = str(data.get("password") or "")

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({"error": "Enter a valid email address"}, status=400)
    if role not in VALID_ROLES:
        return JsonResponse({"error": "Choose a valid role"}, status=400)
    if User.objects.filter(email__iexact=email).exists():
        return JsonResponse({"error": "A user with this email already exists"}, status=400)
    try:
        validate_password(password)
    except ValidationError as e:
        return JsonResponse({"error": " ".join(e.messages)}, status=400)

    user = User.objects.create_user(email=email, password=password, role=role)
    log_event(request, request.user.email, "user_create", f"{user.email} as {role}", "success")
    return JsonResponse(
        {"id": user.id, "email": user.email, "role": user.role, "is_active": user.is_active},
        status=201,
    )