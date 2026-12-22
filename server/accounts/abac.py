import ipaddress
from datetime import datetime
from zoneinfo import ZoneInfo

from django.conf import settings
from django.utils import timezone

from .audit import get_ip
from .models import Policy

LEVEL_RANK = {"public": 0, "internal": 1, "confidential": 2, "restricted": 3}
ROLE_DEFAULT_CLEARANCE = {
    "admin": "restricted",
    "manager": "confidential",
    "employee": "internal",
    "auditor": "public",
    "external": "public",
}
DOC_ROLES = ("admin", "manager", "employee", "external")

DEFAULT_POLICIES = [
    {"name": "Public documents",
     "description": "Staff and external viewers may open Public documents.",
     "roles": ["admin", "manager", "employee", "external"], "levels": ["public"],
     "require_clearance": False},
    {"name": "Internal documents (own department)",
     "description": "Internal documents stay inside the owning department.",
     "roles": ["manager", "employee", "external"], "levels": ["internal"],
     "require_clearance": True, "require_same_department": True},
    {"name": "Confidential documents (managers, own department, extended hours)",
     "description": "Managers with Confidential clearance, 08:00 to 20:00.",
     "roles": ["manager"], "levels": ["confidential"],
     "require_clearance": True, "require_same_department": True,
     "hours_start": 8, "hours_end": 20},
    {"name": "Admin: internal documents",
     "description": "Admins may open Internal documents of any department.",
     "roles": ["admin"], "levels": ["internal"], "require_clearance": True},
    {"name": "Admin: confidential documents (extended hours)",
     "description": "Admins may open Confidential documents, 08:00 to 20:00.",
     "roles": ["admin"], "levels": ["confidential"], "require_clearance": True,
     "hours_start": 8, "hours_end": 20},
    {"name": "Admin: restricted documents (office hours, trusted network)",
     "description": "Admins may open Restricted documents, 09:00 to 18:00, from a trusted address only.",
     "roles": ["admin"], "levels": ["restricted"], "require_clearance": True,
     "hours_start": 9, "hours_end": 18, "allowed_ips": ["127.0.0.1", "::1"]},
]


def effective_clearance(user):
    return user.clearance or ROLE_DEFAULT_CLEARANCE.get(user.role, "public")


def _ip_allowed(ip, allowed):
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    for item in allowed:
        try:
            if addr in ipaddress.ip_network(item, strict=False):
                return True
        except ValueError:
            continue
    return False


def _unmet_attribute(policy, user, doc):
    """Clearance and department. Returns a short reason, or None if both are fine."""
    if policy.require_clearance and \
            LEVEL_RANK[effective_clearance(user)] < LEVEL_RANK[doc.sensitivity]:
        return "your clearance is below this document's level"
    if policy.require_same_department and doc.department and user.department != doc.department:
        return f"restricted to the {doc.department} department"
    return None


def _unmet_environment(policy, hour, ip):
    """Hours and IP address. Returns a short reason, or None if both are fine."""
    if policy.hours_start is not None and policy.hours_end is not None \
            and not (policy.hours_start <= hour < policy.hours_end):
        return f"outside allowed hours ({policy.hours_start}:00 to {policy.hours_end}:00)"
    if policy.allowed_ips and not _ip_allowed(ip, policy.allowed_ips):
        return f"IP {ip} is not allowed"
    return None


def decide(user, doc, request, policies=None, check_env=True):
    """Attribute-based decision. Returns (allowed, message).
    Default deny: some enabled policy must match this user and document.
    Hours and IP limits are strict: if ANY matching policy has a limit that is not met,
    access is refused, even when another policy would allow it.
    check_env=False ignores the time and IP conditions (used to decide what a user may list)."""
    if user.role not in DOC_ROLES:
        return False, "your role cannot open documents"

    # Baseline rules fixed in code: no policy can loosen these
    if user.role == "external":
        if not doc.shared_externally:
            return False, "this document is not shared externally"
        if doc.external_expires_at and doc.external_expires_at <= timezone.now():
            return False, "external access to this document has expired"
        if doc.sensitivity == "restricted":
            return False, "restricted documents are never shared externally"

    if policies is None:
        policies = list(Policy.objects.filter(enabled=True))

    hour, ip = None, ""
    if check_env:
        hour = datetime.now(ZoneInfo(settings.POLICY_TIMEZONE)).hour
        ip = get_ip(request) or "unknown"

    allowed_by, unmet = None, []
    for p in policies:
        if p.roles and user.role not in p.roles:
            continue
        if p.levels and doc.sensitivity not in p.levels:
            continue
        reason = _unmet_attribute(p, user, doc)
        if reason:
            unmet.append(reason)
            continue
        if check_env:
            reason = _unmet_environment(p, hour, ip)
            if reason:
                return False, f"{reason} (policy: {p.name})"
        allowed_by = allowed_by or p

    if allowed_by:
        return True, f"policy: {allowed_by.name}"
    return False, unmet[0] if unmet else "no policy allows this access"


def seed_default_policies():
    created = 0
    for spec in DEFAULT_POLICIES:
        spec = dict(spec)
        name = spec.pop("name")
        _, was_created = Policy.objects.get_or_create(name=name, defaults=spec)
        created += int(was_created)
    return created