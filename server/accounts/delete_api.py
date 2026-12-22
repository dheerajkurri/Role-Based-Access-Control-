import json
import logging

from django.db import IntegrityError, transaction
from django.db.models import ProtectedError
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from .abac import decide
from .access import roles_required
from .audit import log_event
from .models import DeleteRequest, Document

logger = logging.getLogger(__name__)


def _request_json(r):
    return {
        "id": r.id,
        "document_id": r.document_id,
        "document_title": r.document_title,
        "sensitivity": r.document.sensitivity if r.document else None,
        "requested_by": r.requester_email,
        "reason": r.reason,
        "status": r.status,
        "created_at": r.created_at.isoformat(),
        "decided_by": r.decided_by_email,
        "decided_at": r.decided_at.isoformat() if r.decided_at else None,
    }


def _remove_file(storage, name):
    try:
        storage.delete(name)
    except OSError:
        logger.exception("Document deleted, but its file could not be removed: %s", name)


def _delete_document(request, doc, detail):
    """Delete the record and its file. Call inside transaction.atomic()."""
    admin = request.user.email
    target = f"{doc.id}: {doc.title}"
    storage, name = doc.file.storage, doc.file.name

    DeleteRequest.objects.filter(document=doc, status="pending").update(
        status="approved", decided_by_email=admin, decided_at=timezone.now())
    doc.delete()
    log_event(request, admin, "document_delete", f"{target} ({detail})", "success")
    if name:
        transaction.on_commit(lambda: _remove_file(storage, name))


@roles_required("admin")
@require_http_methods(["DELETE"])
def document_delete(request, doc_id):
    """Admin only: delete a document straight away."""
    try:
        with transaction.atomic():
            doc = Document.objects.filter(id=doc_id).first()
            if doc is None:
                return JsonResponse({"error": "Document not found"}, status=404)
            _delete_document(request, doc, "deleted by admin")
    except ProtectedError:
        return JsonResponse({"error": "Other records still use this document"}, status=409)
    return JsonResponse({"ok": True})


@roles_required("manager", "employee", "external")
@require_POST
def request_delete(request, doc_id):
    """Everyone else: ask an admin. Nothing is deleted here."""
    user = request.user
    try:
        data = json.loads(request.body or "{}")
    except (json.JSONDecodeError, UnicodeDecodeError):
        data = None
    if not isinstance(data, dict):
        return JsonResponse({"error": "Invalid request"}, status=400)
    reason = str(data.get("reason") or "").strip()
    if len(reason) > 300:
        return JsonResponse({"error": "Reason is too long (up to 300 characters)"}, status=400)

    doc = Document.objects.filter(id=doc_id).first()
    if doc is None or not decide(user, doc, request, check_env=False)[0]:
        log_event(request, user.email, "document_delete_request", f"id {doc_id}", "denied")
        return JsonResponse({"error": "Access denied"}, status=403)

    try:
        with transaction.atomic():
            item = DeleteRequest.objects.create(
                document=doc, document_title=doc.title,
                requested_by=user, requester_email=user.email, reason=reason)
            log_event(request, user.email, "document_delete_request",
                      f"{doc.id}: {doc.title}", "pending")
    except IntegrityError:
        return JsonResponse({"error": "You already asked for this document to be deleted"},
                            status=409)
    return JsonResponse(_request_json(item), status=201)


@roles_required("admin", "manager", "employee", "external")
@require_GET
def delete_requests(request):
    """Admins see every request, other users only their own."""
    items = DeleteRequest.objects.select_related("document").order_by("-id")
    if request.user.role != "admin":
        items = items.filter(requested_by=request.user)
    pending = list(items.filter(status="pending"))
    decided = list(items.exclude(status="pending")[:100])
    return JsonResponse({"requests": [_request_json(r) for r in pending + decided],
                         "pending": len(pending)})


@roles_required("admin")
@require_POST
def approve_delete(request, request_id):
    try:
        with transaction.atomic():
            item = (DeleteRequest.objects.select_related("document")
                    .filter(id=request_id, status="pending").first())
            if item is None or item.document is None:
                return JsonResponse({"error": "This request was already handled"}, status=409)
            _delete_document(request, item.document,
                             f"request #{item.id} by {item.requester_email}")
    except ProtectedError:
        return JsonResponse({"error": "Other records still use this document"}, status=409)
    return JsonResponse({"ok": True})


@roles_required("admin")
@require_POST
def reject_delete(request, request_id):
    with transaction.atomic():
        changed = DeleteRequest.objects.filter(id=request_id, status="pending").update(
            status="rejected", decided_by_email=request.user.email, decided_at=timezone.now())
        if not changed:
            return JsonResponse({"error": "This request was already handled"}, status=409)
        item = DeleteRequest.objects.get(id=request_id)
        log_event(request, request.user.email, "document_delete_reject",
                  f"{item.document_title} (request #{item.id} by {item.requester_email})",
                  "success")
    return JsonResponse({"ok": True})