"""Files are opened and edited inside the portal. Nothing has to be downloaded."""
import os
import re

from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.http import require_POST

from .abac import decide
from .access import roles_required
from .audit import log_event
from .models import Document, Policy
from .share_api import extension, file_problem

FILE_ADDRESS = re.compile(r"/api/(documents/\d+/download|shares/[^/]+/file)/?")


def _error(message, status=400):
    return JsonResponse({"error": message}, status=status)


class InAppOnlyMiddleware:
    """A file address typed into the browser would download the file, so only the portal's
    own requests are answered. Browsers ask for text/html when they open an address."""
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if FILE_ADDRESS.fullmatch(request.path) \
                and "text/html" in request.headers.get("Accept", ""):
            return _error("Open this file inside the portal", 403)
        return self.get_response(request)


def save_new_version(request, doc_id):
    """Store the uploaded file as the new content of a document.
    Returns an error response, or None if it was saved."""
    upload = request.FILES.get("file")
    with transaction.atomic():
        doc = Document.objects.get(pk=doc_id)
        ext = extension(doc.file.name)
        if not upload or extension(upload.name) != ext:
            return _error(f"Upload a {ext} file")
        problem = file_problem(upload)
        if problem:
            return _error(problem)
        # "base" is the version this person opened. If it changed, do not overwrite it.
        base = request.POST.get("base")
        if base and base != os.path.basename(doc.file.name):
            return _error("Someone else saved this file after you opened it. "
                          "Copy your changes, then open it again.", 409)
        name = re.sub(r"[^A-Za-z0-9]+", "_", doc.title).strip("_")[:60] or "document"
        doc.file.save(name + ext, upload)
    return None


@roles_required("admin", "manager", "employee", "external")
@require_POST
def document_update(request, doc_id):
    """The admin can change every document, other people only the ones they uploaded."""
    user = request.user
    doc = Document.objects.filter(id=doc_id).first()
    if doc is None:
        log_event(request, user.email, "document_update", f"id {doc_id} (not found)", "denied")
        return _error("Access denied", 403)

    target = f"{doc.id}: {doc.title}"
    policies = list(Policy.objects.filter(enabled=True))
    may_open = decide(user, doc, request, policies, check_env=False)[0]
    if not may_open or (user.role != "admin" and doc.owner_id != user.id):
        log_event(request, user.email, "document_update", target, "denied")
        return _error("Access denied", 403)
    allowed, reason = decide(user, doc, request, policies)   # hour and IP address
    if not allowed:
        log_event(request, user.email, "document_update", f"{target} ({reason})", "denied")
        return _error(f"Access denied: {reason}", 403)

    problem = save_new_version(request, doc.id)
    if problem:
        return problem
    doc.refresh_from_db()
    log_event(request, user.email, "document_update", target, "success")
    return JsonResponse({"filename": os.path.basename(doc.file.name)})
