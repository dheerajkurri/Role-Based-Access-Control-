import json

from django.contrib.auth import authenticate, login, logout
from django.http import JsonResponse
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_POST


def _user_json(user):
    return {"email": user.email, "role": user.role}


@ensure_csrf_cookie
def csrf(request):
    return JsonResponse({"ok": True})


@require_POST
def login_api(request):
    try:
        data = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({"error": "Invalid request"}, status=400)

    user = authenticate(request,
                        username=data.get("email", ""),
                        password=data.get("password", ""))
    if user is None:
        return JsonResponse({"error": "Incorrect email or password"}, status=401)

    login(request, user)
    return JsonResponse(_user_json(user))


@require_POST
def logout_api(request):
    logout(request)
    return JsonResponse({"ok": True})


def me(request):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Not signed in"}, status=401)
    return JsonResponse(_user_json(request.user))