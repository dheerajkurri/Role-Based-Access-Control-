from django.http import JsonResponse

from .access import roles_required
from .alerts import compute_alerts
from .audit import verify_chain
from .models import AuditLog


@roles_required("admin", "auditor")
def audit_list(request):
    entries = AuditLog.objects.order_by("-id")[:100]
    return JsonResponse({
        "total": AuditLog.objects.count(),
        "entries": [{
            "id": e.id,
            "timestamp": e.timestamp.isoformat(),
            "user_email": e.user_email,
            "action": e.action,
            "target": e.target,
            "result": e.result,
            "ip_address": e.ip_address,
            "entry_hash": e.entry_hash,
        } for e in entries],
    })


@roles_required("admin", "auditor")
def audit_verify(request):
    return JsonResponse(verify_chain())


@roles_required("admin", "auditor")
def alerts_list(request):
    return JsonResponse({"alerts": compute_alerts()})
