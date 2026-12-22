"""The warning at the top of the portal. Each warning is shown during two logins and then
stays only on the Alerts page. A new incident is a new warning, so it is always shown."""
from django.http import JsonResponse
from django.views.decorators.http import require_http_methods

from .access import roles_required
from .alerts import compute_alerts
from .api import _json_body

RULES = ("Duress login", "Intruder trapped", "Suspicious login")
MAX_LOGINS = 2
DISMISSED = "dismissed"


@roles_required("admin", "auditor")
@require_http_methods(["GET", "POST"])
def warnings(request):
    user = request.user
    current = {f"{a['rule']}|{a['user_email']}|{a['last_seen']}": a
               for a in compute_alerts() if a["rule"] in RULES}
    old = user.seen_warnings
    seen = {key: v for key, v in old.items() if key in current}   # forget finished ones

    if request.method == "POST":
        key = (_json_body(request) or {}).get("key")
        if not isinstance(key, str) or key not in current:
            return JsonResponse({"error": "This warning is gone"}, status=404)
        seen[key] = DISMISSED
        shown = []
    else:
        # Remembering the login itself counts it once, however many pages are opened
        this_login = str(user.last_login)
        shown = []
        for key in current:
            logins = seen.get(key, [])
            if logins == DISMISSED:
                continue
            if this_login not in logins:
                if len(logins) >= MAX_LOGINS:
                    continue
                seen[key] = logins + [this_login]
            shown.append(key)

    if seen != old:
        user.seen_warnings = seen
        user.save(update_fields=["seen_warnings"])
    return JsonResponse({"warnings": [{**current[key], "key": key} for key in shown]})
