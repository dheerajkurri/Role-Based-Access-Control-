import ipaddress
import json

from django.http import JsonResponse
from django.views.decorators.http import require_http_methods, require_POST

from .abac import LEVEL_RANK, seed_default_policies
from .access import roles_required
from .audit import log_event
from .models import Policy, User

ROLE_KEYS = [value for value, _label in User.ROLE_CHOICES]
LEVEL_KEYS = list(LEVEL_RANK)


def _policy_json(p):
    return {
        "id": p.id, "name": p.name, "description": p.description, "enabled": p.enabled,
        "roles": p.roles, "levels": p.levels,
        "require_clearance": p.require_clearance,
        "require_same_department": p.require_same_department,
        "hours_start": p.hours_start, "hours_end": p.hours_end,
        "allowed_ips": p.allowed_ips,
    }


def _body(request):
    try:
        data = json.loads(request.body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
    return data if isinstance(data, dict) else None


def _clean(data, existing=None):
    """Validate only the fields that were sent. Returns (values, error)."""
    values = {}

    if "name" in data:
        name = str(data["name"]).strip()
        if not 1 <= len(name) <= 100:
            return None, "Name is required (up to 100 characters)"
        clash = Policy.objects.filter(name=name)
        if existing:
            clash = clash.exclude(pk=existing.pk)
        if clash.exists():
            return None, "A policy with this name already exists"
        values["name"] = name

    if "description" in data:
        description = str(data["description"]).strip()
        if len(description) > 255:
            return None, "Description is too long"
        values["description"] = description

    for flag in ("enabled", "require_clearance", "require_same_department"):
        if flag in data:
            if not isinstance(data[flag], bool):
                return None, f"{flag} must be true or false"
            values[flag] = data[flag]

    for field, allowed in (("roles", ROLE_KEYS), ("levels", LEVEL_KEYS)):
        if field in data:
            items = data[field]
            if not isinstance(items, list) or any(i not in allowed for i in items):
                return None, f"Invalid {field}"
            values[field] = items

    if "hours_start" in data or "hours_end" in data:
        start, end = data.get("hours_start"), data.get("hours_end")
        if start in ("", None) and end in ("", None):
            values["hours_start"] = values["hours_end"] = None
        else:
            try:
                start, end = int(start), int(end)
            except (TypeError, ValueError):
                return None, "Hours must be whole numbers (set both or neither)"
            if not 0 <= start < end <= 24:
                return None, "Hours must satisfy 0 <= start < end <= 24"
            values["hours_start"], values["hours_end"] = start, end

    if "allowed_ips" in data:
        ips = data["allowed_ips"]
        if not isinstance(ips, list) or len(ips) > 20:
            return None, "Invalid IP list"
        for item in ips:
            try:
                ipaddress.ip_network(str(item), strict=False)
            except ValueError:
                return None, f"Invalid IP address or range: {item}"
        values["allowed_ips"] = [str(i) for i in ips]

    return values, None


@roles_required("admin")
@require_http_methods(["GET", "POST"])
def policies_collection(request):
    if request.method == "GET":
        return JsonResponse({"policies": [_policy_json(p) for p in Policy.objects.order_by("id")]})

    data = _body(request)
    if data is None or "name" not in data:
        return JsonResponse({"error": "Name is required"}, status=400)
    values, error = _clean(data)
    if error:
        return JsonResponse({"error": error}, status=400)
    policy = Policy.objects.create(**values)
    log_event(request, request.user.email, "policy_create", policy.name, "success")
    return JsonResponse(_policy_json(policy), status=201)


@roles_required("admin")
@require_http_methods(["PUT", "DELETE"])
def policy_detail(request, policy_id):
    policy = Policy.objects.filter(id=policy_id).first()
    if policy is None:
        return JsonResponse({"error": "Policy not found"}, status=404)

    if request.method == "DELETE":
        name = policy.name
        policy.delete()
        log_event(request, request.user.email, "policy_delete", name, "success")
        return JsonResponse({"ok": True})

    data = _body(request)
    if data is None:
        return JsonResponse({"error": "Invalid request"}, status=400)
    values, error = _clean(data, existing=policy)
    if error:
        return JsonResponse({"error": error}, status=400)
    for key, value in values.items():
        setattr(policy, key, value)
    policy.save()
    log_event(request, request.user.email, "policy_update",
              f"{policy.name}: {', '.join(values)}", "success")
    return JsonResponse(_policy_json(policy))


@require_POST
@roles_required("admin")
def policies_seed(request):
    created = seed_default_policies()
    log_event(request, request.user.email, "policy_seed", f"{created} default policies", "success")
    return JsonResponse({"created": created})