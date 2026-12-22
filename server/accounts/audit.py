import hashlib
import ipaddress
from datetime import timezone as dt_timezone

from django.db import transaction
from django.utils import timezone

from .models import AuditLog

GENESIS_HASH = "0" * 64


def _clean_ip(value):
    """One standard form for each address, or None if it is not a valid IP."""
    try:
        ip = ipaddress.ip_address((value or "").strip())
    except ValueError:
        return None
    ip = getattr(ip, "ipv4_mapped", None) or ip
    return "127.0.0.1" if ip.is_loopback else str(ip)


def get_ip(request):
    """The visitor's real address. The React dev server passes it on in X-Forwarded-For,
    and that header is trusted only when the request comes from this same computer."""
    if request is None:
        return None
    ip = _clean_ip(request.META.get("REMOTE_ADDR"))
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if ip == "127.0.0.1" and forwarded:
        ip = _clean_ip(forwarded.split(",")[-1])
    return ip


def _compute_hash(timestamp, user_email, action, target, result, ip, prev_hash):
    ts = timestamp.astimezone(dt_timezone.utc).isoformat()
    raw = "|".join([ts, user_email, action, target, result, ip or "", prev_hash])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def log_event(request, user_email, action, target="", result="success"):
    """Write one audit entry, chained to the previous one."""
    ip = get_ip(request)
    with transaction.atomic():
        last = AuditLog.objects.order_by("-id").first()
        prev_hash = last.entry_hash if last else GENESIS_HASH
        now = timezone.now()
        entry = AuditLog(
            timestamp=now,
            user_email=user_email or "",
            action=action,
            target=(target or "")[:255],
            result=result,
            ip_address=ip,
            prev_hash=prev_hash,
        )
        entry.entry_hash = _compute_hash(now, entry.user_email, action,
                                         entry.target, result, ip, prev_hash)
        entry.save()
    return entry


def verify_chain():
    """Recompute every hash. Returns where the chain breaks, if it does."""
    prev_hash = GENESIS_HASH
    checked = 0
    for e in AuditLog.objects.order_by("id").iterator():
        expected = _compute_hash(e.timestamp, e.user_email, e.action,
                                 e.target, e.result, e.ip_address, e.prev_hash)
        if e.prev_hash != prev_hash or e.entry_hash != expected:
            return {"ok": False, "checked": checked, "broken_at_id": e.id}
        prev_hash = e.entry_hash
        checked += 1
    return {"ok": True, "checked": checked, "broken_at_id": None}