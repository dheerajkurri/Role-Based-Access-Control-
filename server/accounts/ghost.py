"""Ghost Mode: traps an intruder instead of blocking them.

An account is silently switched to a fake portal when someone opens a trap file, when the
risk score of a login gets too high, or when a fake account is used (see risk.py for the
last two). They still see the file names they saw before, but every file they open is
generated and every change they make is only pretended. The admin watches each step and
can release the account.
"""
import io
import os
import re
import zipfile
from datetime import timedelta
from xml.sax.saxutils import escape

from django.core.files.base import ContentFile
from django.db.models import Max
from django.http import HttpResponse, HttpResponseNotFound, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_http_methods, require_POST

from . import risk
from .abac import decide
from .access import roles_required
from .audit import get_ip, log_event
from .duress import DECOYS, FLAG, _pdf
from .models import AuditLog, DeleteRequest, Document, DocumentShare, User

LOGIN_PATHS = ("/api/login/", "/api/login/totp/")
PASS_THROUGH = ("/api/csrf/", "/api/me/", "/api/login/", "/api/login/totp/", "/api/logout/")
DOWNLOAD = re.compile(r"/api/documents/(\d+)/download/")
FAKE_TEXT = "Draft copy. This version is being updated and will be replaced next week."
BUSY = "The server is busy. Please try again later."


# ---------- Fake files ----------
def _zip(parts):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        for name, body in parts.items():
            z.writestr(name, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body)
    return buffer.getvalue()


def _office(title, kind):
    """A small, valid Word or Excel file."""
    base = "application/vnd.openxmlformats-officedocument."
    pkg = "http://schemas.openxmlformats.org/package/2006/"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    main = "word/document.xml" if kind == "docx" else "xl/workbook.xml"
    types = {"docx": [(main, base + "wordprocessingml.document.main+xml")],
             "xlsx": [(main, base + "spreadsheetml.sheet.main+xml"),
                      ("xl/worksheets/sheet1.xml", base + "spreadsheetml.worksheet+xml")]}[kind]
    parts = {
        "[Content_Types].xml":
            f'<Types xmlns="{pkg}content-types"><Default Extension="rels" '
            f'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            + "".join(f'<Override PartName="/{n}" ContentType="{t}"/>' for n, t in types)
            + "</Types>",
        "_rels/.rels":
            f'<Relationships xmlns="{pkg}relationships"><Relationship Id="rId1" '
            f'Type="{rel}/officeDocument" Target="{main}"/></Relationships>',
    }
    lines = (escape(title), escape(FAKE_TEXT))
    if kind == "docx":
        ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        parts[main] = f'<w:document xmlns:w="{ns}"><w:body>' + "".join(
            f"<w:p><w:r><w:t>{t}</w:t></w:r></w:p>" for t in lines) + "</w:body></w:document>"
    else:
        ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        parts[main] = (f'<workbook xmlns="{ns}" xmlns:r="{rel}"><sheets>'
                       f'<sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>')
        parts["xl/_rels/workbook.xml.rels"] = (
            f'<Relationships xmlns="{pkg}relationships"><Relationship Id="rId1" '
            f'Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
        parts["xl/worksheets/sheet1.xml"] = f'<worksheet xmlns="{ns}"><sheetData>' + "".join(
            f'<row r="{i}"><c r="A{i}" t="inlineStr"><is><t>{t}</t></is></c></row>'
            for i, t in enumerate(lines, 1)) + "</sheetData></worksheet>"
    return _zip(parts)


def fake_file(title, filename, inline=False):
    ext = os.path.splitext(filename)[1].lower()
    if ext == ".pdf":
        body, kind = _pdf(title, FAKE_TEXT), "application/pdf"
    elif ext == ".txt":
        body, kind = f"{title}\n\n{FAKE_TEXT}\n".encode(), "text/plain"
    elif ext in (".docx", ".xlsx"):
        body, kind = _office(title, ext[1:]), "application/octet-stream"
    else:  # pictures cannot be faked convincingly
        return _error(BUSY, 503)
    response = HttpResponse(body, content_type=kind)
    how = "inline" if inline and ext in (".pdf", ".txt") else "attachment"
    response["Content-Disposition"] = f'{how}; filename="{filename}"'
    response["Cache-Control"] = "no-store"
    return response


def _error(message, status):
    return JsonResponse({"error": message}, status=status)


# ---------- The switch ----------
class GhostMiddleware:
    """Runs after DuressMiddleware. A trapped account never reaches the real views."""
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path in LOGIN_PATHS:
            return self.login(request)
        user = request.user
        if not user.is_authenticated or user.role not in risk.TRAPPABLE \
                or request.path in PASS_THROUGH:
            return self.get_response(request)

        if user.ghost_since is None:
            m = DOWNLOAD.fullmatch(request.path)
            trap = m and Document.objects.filter(id=m.group(1), is_trap=True).first()
            if not trap or not decide(user, trap, request, check_env=False)[0]:
                response = self.get_response(request)
                risk.after_request(request, response)
                return response
            risk.trap(request, user, f'Opened the trap file "{trap.title}"')
        return Ghost(request).answer()

    def login(self, request):
        forced = request.session.get(FLAG)  # Duress Mode has its own answer
        response = self.get_response(request)
        if response.status_code == 200 and request.user.is_authenticated \
                and not forced and not getattr(request, "duress_login", False):
            risk.after_login(request, response)
        return response


class Ghost:
    """Answers one request of a trapped account."""
    def __init__(self, request):
        self.request, self.user = request, request.user
        self.since = self.user.ghost_since
        saved = request.session.get("ghost") or {}
        if saved.get("since") != self.since.isoformat():
            saved = {"since": self.since.isoformat(), "docs": [], "requests": []}
        self.fake = saved  # things the intruder believes they changed

    def save(self):
        self.request.session["ghost"] = self.fake

    def note(self, text):
        log_event(self.request, self.user.email, "ghost_activity", text, "alert")

    def documents(self):
        """The real documents they could already see. Nothing newer is revealed.
        A fake account has an easy password, so it sees only invented names."""
        if self.user.is_decoy:
            owner = User(email="records@" + self.user.email.split("@")[-1])
            docs = [Document(id=i, title=title, sensitivity=level, owner=owner,
                             file=title.replace(" ", "_") + ".pdf",
                             created_at=self.user.date_joined - timedelta(days=days))
                    for i, title, level, days, _text in reversed(DECOYS)]
        else:
            docs = (Document.objects.select_related("owner")
                    .filter(created_at__lte=self.since).order_by("-created_at"))
        return [d for d in docs if decide(self.user, d, self.request, check_env=False)[0]]

    def answer(self):
        path, method = self.request.path, self.request.method
        if not path.startswith("/api/"):
            self.note(f"Tried the address {path}"[:200])
            return HttpResponseNotFound("Not Found")
        m = DOWNLOAD.fullmatch(path)
        if m:
            return self.download(int(m.group(1)))
        m = re.fullmatch(r"/api/documents/(\d+)/delete-request/", path)
        if m and method == "POST":
            return self.request_delete(int(m.group(1)))
        m = re.fullmatch(r"/api/documents/(\d+)/update/", path)
        if m and method == "POST":
            return self.edit(int(m.group(1)))
        if path == "/api/documents/":
            return self.upload() if method == "POST" else self.list_documents()
        if path == "/api/delete-requests/" and method == "GET":
            return self.list_requests()
        if path == "/api/shares/" and method == "GET":
            return self.list_shares()
        m = re.fullmatch(r"/api/shares/([^/]+)/(file/|update/)?", path)
        if m and method != "DELETE":
            return self.share(m.group(1), m.group(2) or "")
        if path == "/api/safety-password/" and method == "GET":
            return JsonResponse({"enabled": bool(self.user.duress_hash)})
        if path == "/api/safety-password/" or path.startswith("/api/2fa/"):
            self.note("Tried to change the security settings")
            return _error(BUSY, 503)
        self.note(f"Tried a forbidden address: {method} {path}"[:200])
        return _error("Access denied", 403)

    # Documents
    def list_documents(self):
        from .doc_api import _doc_json
        self.note("Looked at the document list")
        return JsonResponse({"documents": self.fake["docs"] +
                             [_doc_json(d) for d in self.documents()]})

    def download(self, doc_id):
        for d in self.fake["docs"]:
            if d["id"] == doc_id:
                self.note(f"Tried to open their own upload: {d['title']}")
                return _error(BUSY, 503)
        doc = next((d for d in self.documents() if d.id == doc_id), None)
        if doc is None:
            self.note(f"Tried to open a hidden document (number {doc_id})")
            return _error("Access denied", 403)
        # Same hour and IP answers as the real portal, so nothing looks different
        allowed, reason = decide(self.user, doc, self.request)
        self.note(f"Opened: {doc.title}" if allowed else f"Tried to open: {doc.title}")
        if not allowed:
            return _error(f"Access denied: {reason}", 403)
        return fake_file(doc.title, os.path.basename(doc.file.name))

    def edit(self, doc_id):
        own = next((d for d in self.documents() if d.id == doc_id
                    and d.owner.email == self.user.email), None)
        fake = next((d for d in self.fake["docs"] if d["id"] == doc_id), None)
        title = own.title if own else fake["title"] if fake else f"document number {doc_id}"
        self.note(f"Tried to change: {title}")
        return _error(BUSY, 503) if own or fake else _error("Access denied", 403)

    def upload(self):
        from .doc_api import ALLOWED_EXTENSIONS, SENSITIVITIES
        if self.user.role != "manager":
            self.note("Tried to upload a file")
            return _error("Your role cannot upload documents", 403)
        post, file = self.request.POST, self.request.FILES.get("file")
        title = (post.get("title") or "").strip()[:200]
        level = post.get("sensitivity", "internal")
        if not title or file is None or level not in SENSITIVITIES:
            return _error("Title and file are required", 400)
        if os.path.splitext(file.name)[1].lower() not in ALLOWED_EXTENSIONS:
            return _error("File type not allowed", 400)
        newest = Document.objects.aggregate(n=Max("id"))["n"] or 0
        doc = {"id": newest + 1 + len(self.fake["docs"]), "title": title,
               "description": (post.get("description") or "")[:500], "sensitivity": level,
               "department": post.get("department", "")[:30], "owner": self.user.email,
               "shared_externally": False, "external_expires_at": None,
               "created_at": timezone.now().isoformat(),
               "filename": os.path.basename(file.name)}
        self.fake["docs"] = [doc] + self.fake["docs"][:19]
        self.save()
        self.note(f"Tried to upload: {title}")
        return JsonResponse(doc, status=201)

    # Delete requests
    def _own_requests(self):
        return DeleteRequest.objects.select_related("document").filter(
            requested_by=self.user, created_at__lte=self.since).order_by("-id")

    def list_requests(self):
        from .delete_api import _request_json
        items = self.fake["requests"] + [_request_json(r) for r in self._own_requests()]
        return JsonResponse({"requests": items,
                             "pending": sum(r["status"] == "pending" for r in items)})

    def request_delete(self, doc_id):
        real = [{"id": d.id, "title": d.title, "sensitivity": d.sensitivity}
                for d in self.documents()]
        doc = next((d for d in self.fake["docs"] + real if d["id"] == doc_id), None)
        if doc is None:
            self.note(f"Tried to delete a hidden document (number {doc_id})")
            return _error("Access denied", 403)
        self.note(f"Tried to delete: {doc['title']}")
        if any(r["document_id"] == doc_id for r in self.fake["requests"]) or \
                self._own_requests().filter(document_id=doc_id, status="pending").exists():
            return _error("You already asked for this document to be deleted", 409)
        newest = DeleteRequest.objects.aggregate(n=Max("id"))["n"] or 0
        item = {"id": newest + 1 + len(self.fake["requests"]), "document_id": doc_id,
                "document_title": doc["title"], "sensitivity": doc["sensitivity"],
                "requested_by": self.user.email, "reason": "", "status": "pending",
                "created_at": timezone.now().isoformat(), "decided_by": "", "decided_at": None}
        self.fake["requests"] = [item] + self.fake["requests"][:49]
        self.save()
        return JsonResponse(item, status=201)

    # Share links
    def _shares(self):
        return (DocumentShare.objects.select_related("document").prefetch_related("edits")
                .filter(email__iexact=self.user.email, created_at__lte=self.since)
                .order_by("-id"))

    def list_shares(self):
        from .share_api import as_json
        items = self._shares().filter(expires_at__gt=timezone.now())
        return JsonResponse({"shares": [as_json(s) for s in items],
                             "documents": [], "my_ip": get_ip(self.request)})

    def share(self, token, part):
        from .share_api import as_json, client_ip, policy_ip_problem
        share = self._shares().filter(token=token).first()
        if share is None:
            self.note("Tried an unknown share link")
            return _error("This link is invalid or was revoked", 404)
        ip, action = client_ip(self.request), "edit" if part == "update/" else "read"
        reason = (share.denial_reason(self.user, ip, action)
                  or policy_ip_problem(self.user, share.document, ip))
        if part:
            verb = "Tried to change" if action == "edit" else "Opened"
            self.note(f"{verb} the shared file: {share.document.title}")
        if reason:
            return _error(reason, 403)
        if part == "file/":
            return fake_file(share.document.title,
                             os.path.basename(share.document.file.name), inline=True)
        return JsonResponse({"ok": True} if part else as_json(share))


# ---------- Admin page ----------
@roles_required("admin", "auditor")
@require_http_methods(["GET", "POST"])
def ghost_overview(request):
    if request.method == "POST":
        return _create_trap(request)

    trapped = []
    for u in User.objects.filter(ghost_since__isnull=False).order_by("-ghost_since"):
        log = AuditLog.objects.filter(user_email=u.email, timestamp__gte=u.ghost_since)
        start = log.filter(action="ghost_start").first()
        if start is None and u.is_decoy:
            continue  # a fake account that is still waiting for a visitor
        steps = log.filter(action="ghost_activity").order_by("-id")
        trapped.append({
            "id": u.id, "email": u.email, "role": u.role, "since": u.ghost_since.isoformat(),
            "why": start.target if start else "", "fake": u.is_decoy, "total": steps.count(),
            "steps": [{"id": e.id, "time": e.timestamp.isoformat(), "text": e.target,
                       "ip": e.ip_address} for e in steps[:60]]})
    traps = [{"id": d.id, "title": d.title, "sensitivity": d.sensitivity,
              "created_at": d.created_at.isoformat()}
             for d in Document.objects.filter(is_trap=True).order_by("-id")]
    return JsonResponse({"trapped": trapped, "traps": traps, **risk.overview()})


def _create_trap(request):
    from .api import _json_body
    if request.user.role != "admin":
        return _error("Access denied", 403)
    data = _json_body(request) or {}
    title = str(data.get("title") or "").strip()
    level = data.get("sensitivity")
    if not title or len(title) > 100:
        return _error("Title is required (up to 100 characters)", 400)
    if level not in ("public", "internal", "confidential"):
        return _error("Choose Public, Internal or Confidential", 400)
    name = (re.sub(r"[^A-Za-z0-9]+", "_", title).strip("_") or "document") + ".pdf"
    doc = Document(title=title, sensitivity=level, owner=request.user, is_trap=True)
    doc.file.save(name, ContentFile(_pdf(title, FAKE_TEXT)), save=True)
    log_event(request, request.user.email, "trap_create", f"{doc.id}: {title}", "success")
    return JsonResponse({"id": doc.id}, status=201)


@roles_required("admin")
@require_POST
def ghost_release(request, user_id):
    user = User.objects.filter(id=user_id, ghost_since__isnull=False).first()
    if user is None:
        return _error("This account is not trapped", 404)
    # A fake account is never opened: it only starts waiting for the next visitor
    user.ghost_since = timezone.now() if user.is_decoy else None
    user.save(update_fields=["ghost_since"])
    risk.reset(user)
    log_event(request, request.user.email, "ghost_release", user.email, "success")
    return JsonResponse({"ok": True})
