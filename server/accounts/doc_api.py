import os
from datetime import datetime, time

from django.http import FileResponse, JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_date
from django.views.decorators.http import require_http_methods

from .abac import decide
from .access import roles_required
from .audit import log_event
from .models import DEPARTMENTS, Document, Policy

ALLOWED_EXTENSIONS = {".pdf", ".txt", ".docx", ".xlsx", ".png", ".jpg", ".jpeg"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
SENSITIVITIES = [value for value, _label in Document.SENSITIVITY_CHOICES]

# The first bytes that every genuine file of that type starts with
SIGNATURES = {
    ".pdf": (b"%PDF",),
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".docx": (b"PK\x03\x04",),
    ".xlsx": (b"PK\x03\x04",),
}


def _content_matches(upload, ext):
    """Reject files whose content does not match their extension."""
    head = upload.read(4096)
    upload.seek(0)
    if ext == ".txt":
        return b"\x00" not in head  # plain text has no NUL bytes
    return head.startswith(SIGNATURES[ext])


def _doc_json(d):
    return {
        "id": d.id,
        "title": d.title,
        "description": d.description,
        "sensitivity": d.sensitivity,
        "department": d.department,
        "owner": d.owner.email,
        "shared_externally": d.shared_externally,
        "external_expires_at": d.external_expires_at.isoformat() if d.external_expires_at else None,
        "created_at": d.created_at.isoformat(),
        "filename": os.path.basename(d.file.name),
    }


def _parse_expiry(value):
    if not value:
        return None
    day = parse_date(value)
    if day is None:
        raise ValueError("Enter a valid expiry date")
    return timezone.make_aware(datetime.combine(day, time(23, 59, 59)))


@roles_required("admin", "manager", "employee", "external")
@require_http_methods(["GET", "POST"])
def documents_list_create(request):
    if request.method == "GET":
        policies = list(Policy.objects.filter(enabled=True))
        docs = Document.objects.select_related("owner").order_by("-created_at")
        # Listing ignores the time and IP conditions; those are enforced on download
        visible = [_doc_json(d) for d in docs
                   if decide(request.user, d, request, policies, check_env=False)[0]]
        return JsonResponse({"documents": visible})

    # POST = upload
    if request.user.role not in ("admin", "manager"):
        log_event(request, request.user.email, "document_upload", "not allowed", "denied")
        return JsonResponse({"error": "Your role cannot upload documents"}, status=403)

    title = (request.POST.get("title") or "").strip()
    description = (request.POST.get("description") or "").strip()
    sensitivity = request.POST.get("sensitivity", "internal")
    department = request.POST.get("department", "")
    shared = request.POST.get("shared_externally") == "true"
    upload = request.FILES.get("file")

    if not title or len(title) > 200:
        return JsonResponse({"error": "Title is required (up to 200 characters)"}, status=400)
    if len(description) > 2000:
        return JsonResponse({"error": "Description is too long"}, status=400)
    if sensitivity not in SENSITIVITIES:
        return JsonResponse({"error": "Choose a valid sensitivity level"}, status=400)
    if department and department not in DEPARTMENTS:
        return JsonResponse({"error": "Choose a valid department"}, status=400)
    if upload is None:
        return JsonResponse({"error": "Choose a file to upload"}, status=400)

    ext = os.path.splitext(upload.name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        return JsonResponse({"error": "File type not allowed"}, status=400)
    if upload.size > MAX_UPLOAD_BYTES:
        return JsonResponse({"error": "File is larger than 10 MB"}, status=400)
    if not _content_matches(upload, ext):
        log_event(request, request.user.email, "document_upload",
                  f"content does not match {ext}", "denied")
        return JsonResponse({"error": f"File content does not match the {ext} type"}, status=400)

    if shared and request.user.role != "admin":
        return JsonResponse({"error": "Only an admin can share documents externally"}, status=403)
    if shared and sensitivity == "restricted":
        return JsonResponse({"error": "Restricted documents cannot be shared externally"}, status=400)
    try:
        expiry = _parse_expiry(request.POST.get("external_expires_at"))
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)

    doc = Document.objects.create(
        title=title, description=description, sensitivity=sensitivity, department=department,
        file=upload, owner=request.user,
        shared_externally=shared, external_expires_at=expiry if shared else None,
    )
    log_event(request, request.user.email, "document_upload", f"{doc.id}: {doc.title}", "success")
    return JsonResponse(_doc_json(doc), status=201)


@roles_required("admin", "manager", "employee", "external")
def document_download(request, doc_id):
    doc = Document.objects.filter(id=doc_id).first()

    # A missing document and a forbidden one look the same, so IDs cannot be probed
    if doc is None:
        log_event(request, request.user.email, "document_download",
                  f"id {doc_id} (not found)", "denied")
        return JsonResponse({"error": "Access denied"}, status=403)

    policies = list(Policy.objects.filter(enabled=True))
    target = f"{doc.id}: {doc.title}"

    # Static attributes first (role, department, clearance, level)
    static_ok, static_reason = decide(request.user, doc, request, policies, check_env=False)
    if not static_ok:
        log_event(request, request.user.email, "document_download",
                  f"{target} ({static_reason})", "denied")
        return JsonResponse({"error": "Access denied"}, status=403)

    # Then the environment (hour and IP address)
    allowed, reason = decide(request.user, doc, request, policies)
    if not allowed:
        log_event(request, request.user.email, "document_download",
                  f"{target} ({reason})", "denied")
        return JsonResponse({"error": f"Access denied: {reason}"}, status=403)

    try:
        handle = doc.file.open("rb")
    except FileNotFoundError:
        return JsonResponse({"error": "File is missing on the server"}, status=404)

    log_event(request, request.user.email, "document_download", f"{target} ({reason})", "allowed")
    return FileResponse(handle, as_attachment=True, filename=os.path.basename(doc.file.name))