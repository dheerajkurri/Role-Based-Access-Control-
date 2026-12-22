import json
import os
from datetime import timedelta
from ipaddress import ip_address

from django.http import FileResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_http_methods, require_GET, require_POST

from .abac import _ip_allowed
from .access import roles_required
from .audit import log_event
from .models import Document, DocumentShare, Policy, ShareEdit, User

ALL_ROLES = ("admin", "manager", "employee", "auditor", "external")
LEVELS = ("public", "internal", "confidential", "restricted")
VIEWABLE = {".pdf", ".png", ".jpg", ".jpeg", ".txt"}
SIGNS = {".pdf": b"%PDF", ".png": b"\x89PNG", ".jpg": b"\xff\xd8\xff",
         ".jpeg": b"\xff\xd8\xff", ".docx": b"PK\x03\x04", ".xlsx": b"PK\x03\x04",
         ".txt": b""}


def clean_ip(value):
    ip = ip_address(value.strip())
    ip = getattr(ip, "ipv4_mapped", None) or ip
    return "127.0.0.1" if ip.is_loopback else str(ip)


def client_ip(request):
    ip = clean_ip(request.META.get("REMOTE_ADDR") or "0.0.0.0")
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if ip == "127.0.0.1" and forwarded:
        ip = clean_ip(forwarded.split(",")[-1])
    return ip


def error(message, status=400):
    return JsonResponse({"error": message}, status=status)


def extension(name):
    return os.path.splitext(name)[1].lower()


def file_problem(upload):
    ext = extension(upload.name)
    if ext not in SIGNS:
        return "Allowed files: PDF, PNG, JPG, TXT, DOCX, XLSX"
    if upload.size > 10 * 1024 * 1024:
        return "The file must be under 10 MB"
    head = upload.read(4096)
    upload.seek(0)
    if (ext == ".txt" and b"\x00" in head) or not head.startswith(SIGNS[ext]):
        return "File content does not match its type"
    return None


def as_json(s):
    edits = list(s.edits.all())
    last = max(edits, key=lambda e: e.edited_at, default=None)
    return {"token": s.token, "title": s.document.title, "email": s.email,
            "allowed_ip": s.allowed_ip, "permission": s.permission,
            "expires_at": s.expires_at.isoformat(),
            "edited_by": last.edited_by if last else None,
            "edited_at": last.edited_at.isoformat() if last else None,
            "unseen": any(not e.seen for e in edits)}


@roles_required(*ALL_ROLES)
@require_http_methods(["GET", "POST"])
def shares(request):
    is_admin = request.user.role == "admin"

    if request.method == "GET":
        items = (DocumentShare.objects.select_related("document")
                 .prefetch_related("edits").order_by("-id"))
        if not is_admin:
            items = items.filter(email__iexact=request.user.email,
                                 expires_at__gt=timezone.now())
        docs = [{"id": d.pk, "title": d.title} for d in Document.objects.all()] if is_admin else []
        return JsonResponse({"shares": [as_json(s) for s in items],
                             "documents": docs, "my_ip": client_ip(request)})

    if not is_admin:
        return error("Access denied", 403)

    data = request.POST
    upload = request.FILES.get("file")
    try:
        user = User.objects.get(email__iexact=data["email"].strip(), is_active=True)
        ip = clean_ip(data["allowed_ip"])
        hours = int(data["hours"])
        permission = data["permission"]
        doc = None if upload else Document.objects.get(pk=int(data["document"]))
    except User.DoesNotExist:
        return error("No active user has this email")
    except Document.DoesNotExist:
        return error("Document not found")
    except (ValueError, KeyError):
        return error("Choose a file and check the email, IP address and hours")

    if permission not in ("read", "edit") or not 1 <= hours <= 720:
        return error("Choose Read or Edit, and 1 to 720 hours")
    name = upload.name if upload else doc.file.name
    if permission == "read" and extension(name) not in VIEWABLE:
        return error("Word and Excel files can't be view-only in the browser. Share a PDF.")

    if upload:
        problem = file_problem(upload)
        if problem:
            return error(problem)
        level = data.get("sensitivity")
        if level not in LEVELS:
            return error("Choose a sensitivity level")
        title = data.get("title", "").strip() or os.path.splitext(upload.name)[0]
        doc = Document.objects.create(title=title[:100], sensitivity=level,
                                      owner=request.user, file=upload)
        log_event(request, request.user.email, "document_upload", f"doc {doc.pk}", "success")

    # The newest link decides: older links for the same person and document stop working
    DocumentShare.objects.filter(document=doc, email__iexact=user.email,
                                 expires_at__gt=timezone.now()).update(expires_at=timezone.now())

    share = DocumentShare.objects.create(
        document=doc, email=user.email, allowed_ip=ip, permission=permission,
        expires_at=timezone.now() + timedelta(hours=hours))
    log_event(request, request.user.email, "share_create", f"doc {doc.pk} to {user.email}", "success")
    return JsonResponse(as_json(share), status=201)


def policy_ip_problem(user, doc, ip):
    """IP limits from the Policies page also apply to share links, in Read and Edit mode."""
    for p in Policy.objects.filter(enabled=True):
        if p.roles and user.role not in p.roles:
            continue
        if p.levels and doc.sensitivity not in p.levels:
            continue
        if p.allowed_ips and not _ip_allowed(ip, p.allowed_ips):
            return f"Access denied: IP {ip} is not allowed (policy: {p.name})"
    return None


def checked_share(request, token, action="read"):
    share = DocumentShare.objects.select_related("document").filter(token=token).first()
    if share is None:
        return None, error("This link is invalid or was revoked", 404)
    reason = share.denial_reason(request.user, client_ip(request), action)
    # admin may always read, to review edited files
    if action == "read" and request.user.role == "admin":
        reason = None
    reason = reason or policy_ip_problem(request.user, share.document, client_ip(request))
    log_event(request, request.user.email, f"share_{action}", f"doc {share.document_id}",
              "denied" if reason else "success")
    return share, error(reason, 403) if reason else None


@roles_required(*ALL_ROLES)
@require_http_methods(["GET", "DELETE"])
def share_detail(request, token):
    if request.method == "DELETE":
        if request.user.role != "admin":
            return error("Access denied", 403)
        DocumentShare.objects.filter(token=token).delete()
        log_event(request, request.user.email, "share_revoke", "share link", "success")
        return JsonResponse({"ok": True})
    share, denied = checked_share(request, token)
    return denied or JsonResponse(as_json(share))


@roles_required(*ALL_ROLES)
@require_GET
def share_file(request, token):
    share, denied = checked_share(request, token)
    if denied:
        return denied
    if request.user.role == "admin":
        ShareEdit.objects.filter(share__document=share.document).update(seen=True)
    name = os.path.basename(share.document.file.name)
    response = FileResponse(share.document.file.open("rb"), filename=name,
                            as_attachment=extension(name) not in VIEWABLE)
    response["Cache-Control"] = "no-store"
    return response


@roles_required(*ALL_ROLES)
@require_POST
def share_update(request, token):
    share, denied = checked_share(request, token, "edit")
    if denied:
        return denied
    upload = request.FILES.get("file")
    doc = share.document
    ext = extension(doc.file.name)
    if not upload or extension(upload.name) != ext:
        return error(f"Upload a {ext} file")
    problem = file_problem(upload)
    if problem:
        return error(problem)
    doc.file.save(upload.name, upload)
    ShareEdit.objects.create(share=share, edited_by=request.user.email)
    return JsonResponse({"ok": True})