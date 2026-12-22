import io
import json
import tempfile
import zipfile
from datetime import timedelta

from django.contrib.auth.hashers import make_password
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.urls import get_resolver
from django.utils import timezone

from .abac import seed_default_policies
from .audit import verify_chain
from .models import AuditLog, DeleteRequest, Document, DocumentShare, Policy, User

PW = "Real!Pass-2026"
SECRET = b"REAL-SECRET-CONTENT"


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(),
                   PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class GhostTests(TestCase):
    def setUp(self):
        cache.clear()
        seed_default_policies()
        self.u = {r: User.objects.create_user(f"{r}@t.com", PW, role=r)
                  for r in ("admin", "manager", "employee", "auditor", "external")}
        self.docs = {ext: self.make("Plan " + ext, "f." + ext)
                     for ext in ("txt", "pdf", "docx", "xlsx", "png")}
        self.doc = self.docs["txt"]
        self.admin = self.client_for("admin")
        r = self.post(self.admin, "/api/ghost/", {"title": "Salary list 2026", "sensitivity": "internal"})
        self.assertEqual(r.status_code, 201)
        self.trap = Document.objects.get(is_trap=True)

    def make(self, title, name, level="public"):
        return Document.objects.create(title=title, sensitivity=level, shared_externally=True,
                                       owner=self.u["admin"], file=SimpleUploadedFile(name, SECRET))

    def client_for(self, role):
        c = Client()
        c.force_login(self.u[role])
        s = c.session
        s["mfa_verified"] = True
        s.save()
        return c

    def post(self, c, url, data=None):
        return c.post(url, json.dumps(data or {}), content_type="application/json")

    def get_file(self, c, doc):
        r = c.get(f"/api/documents/{doc.id}/download/")
        return r, (b"".join(r.streaming_content) if r.streaming else r.content)

    def titles(self, c):
        return [d["title"] for d in c.get("/api/documents/").json()["documents"]]

    def spring(self, role="manager"):
        c = self.client_for(role)
        r, body = self.get_file(c, self.trap)
        self.assertEqual(r.status_code, 200)
        self.assertTrue(body.startswith(b"%PDF"))
        return c

    def test_normal_user_gets_real_files_until_the_trap(self):
        c = self.client_for("manager")
        self.assertEqual(self.get_file(c, self.doc)[1], SECRET)
        before = self.titles(c)
        self.assertIn("Salary list 2026", before)
        self.get_file(c, self.trap)
        self.assertEqual(self.titles(c), before)               # same names, nothing to notice
        self.assertNotIn(SECRET, self.get_file(c, self.doc)[1])  # but fake content

    def test_fake_files_have_the_right_type(self):
        c = self.spring()
        self.assertTrue(self.get_file(c, self.docs["pdf"])[1].startswith(b"%PDF"))
        for ext, part in (("docx", "word/document.xml"), ("xlsx", "xl/workbook.xml")):
            body = self.get_file(c, self.docs[ext])[1]
            self.assertIn(part, zipfile.ZipFile(io.BytesIO(body)).namelist())
        self.assertEqual(self.get_file(c, self.docs["png"])[0].status_code, 503)

    def test_nobody_is_told_it_is_a_trap(self):
        c = self.client_for("manager")
        for text in (c.get("/api/documents/").content, c.get("/api/me/").content):
            self.assertNotIn(b"trap", text.lower())
        c = self.spring()
        for url in ("/api/documents/", "/api/me/", "/api/shares/", "/api/delete-requests/"):
            text = c.get(url).content.lower()
            self.assertNotIn(b"trap", text)
            self.assertNotIn(b"ghost", text)

    def test_every_session_and_new_logins_stay_trapped(self):
        other = self.client_for("manager")
        self.spring()
        self.assertNotIn(SECRET, self.get_file(other, self.doc)[1])
        fresh = Client()
        self.assertEqual(self.post(fresh, "/api/login/", {"email": "manager@t.com", "password": PW}).status_code, 200)
        self.assertNotIn(SECRET, self.get_file(fresh, self.doc)[1])
        self.assertEqual(self.get_file(self.client_for("employee"), self.doc)[1], SECRET)

    def test_no_address_leaks_or_changes_anything(self):
        share = DocumentShare.objects.create(document=self.doc, email="manager@t.com",
                                             allowed_ip="127.0.0.1", permission="edit",
                                             expires_at=timezone.now() + timedelta(hours=1))
        c = self.spring()
        later = self.make("LATER-DOCUMENT", "l.txt")
        def state():
            return (Policy.objects.count(), User.objects.count(), Document.objects.count(),
                    DeleteRequest.objects.count(), self.u["manager"].__class__.objects.get(
                        email="manager@t.com").password,
                    Document.objects.get(id=self.doc.id).file.name)
        before = state()
        count = 0
        for p in get_resolver("accounts.urls").url_patterns:
            route = "/" + str(p.pattern)
            if "login" in route or "logout" in route:
                continue
            for a in ("<int:doc_id>", "<int:user_id>", "<int:policy_id>", "<int:request_id>", "<int:risk_id>"):
                route = route.replace(a, str(self.doc.id))
            route = route.replace("<str:token>", share.token)
            for method in ("get", "post", "put", "patch", "delete"):
                r = getattr(c, method)(route)
                body = b"".join(r.streaming_content) if r.streaming else r.content
                self.assertNotIn(SECRET, body, (method, route))
                self.assertNotIn(b"LATER-DOCUMENT", body, (method, route))
                count += 1
        self.assertGreater(count, 100)
        self.assertEqual(c.get("/admin/").status_code, 404)
        self.assertEqual(self.get_file(c, later)[0].status_code, 403)
        self.assertEqual(before, state())

    def test_changes_are_only_pretended(self):
        c = self.spring()
        r = c.post("/api/documents/", {"title": "My virus", "sensitivity": "internal",
                                       "file": SimpleUploadedFile("v.txt", b"x")})
        self.assertEqual(r.status_code, 201)
        self.assertIn("My virus", self.titles(c))
        self.assertFalse(Document.objects.filter(title="My virus").exists())
        url = f"/api/documents/{self.doc.id}/delete-request/"
        self.assertEqual(self.post(c, url).status_code, 201)
        self.assertEqual(self.post(c, url).status_code, 409)
        self.assertEqual(c.get("/api/delete-requests/").json()["pending"], 1)
        self.assertFalse(DeleteRequest.objects.exists())

    def test_admin_watches_and_releases(self):
        c = self.spring()
        self.get_file(c, self.doc)
        c.get("/api/users/")
        data = self.admin.get("/api/ghost/").json()["trapped"]
        self.assertEqual([(t["email"], t["why"]) for t in data],
                         [("manager@t.com", 'Opened the trap file "Salary list 2026"')])
        steps = [s["text"] for s in data[0]["steps"]]
        self.assertIn("Opened: Plan txt", steps)
        self.assertIn("Tried a forbidden address: GET /api/users/", steps)
        rules = [a["rule"] for a in self.admin.get("/api/alerts/").json()["alerts"]]
        self.assertIn("Intruder trapped", rules)
        release = f"/api/ghost/{self.u['manager'].id}/release/"
        for role in ("employee", "auditor"):
            self.assertEqual(self.post(self.client_for(role), release).status_code, 403)
        self.assertEqual(self.post(c, release).status_code, 403)      # cannot release themselves
        self.assertEqual(self.post(self.admin, release).status_code, 200)
        self.assertEqual(self.get_file(c, self.doc)[1], SECRET)
        rules = [a["rule"] for a in self.admin.get("/api/alerts/").json()["alerts"]]
        self.assertNotIn("Intruder trapped", rules)
        self.assertTrue(verify_chain()["ok"])

    def test_admin_can_open_a_trap_safely(self):
        self.assertEqual(self.get_file(self.admin, self.trap)[0].status_code, 200)
        self.assertEqual(self.get_file(self.admin, self.doc)[1], SECRET)

    def test_a_trap_the_user_cannot_see_does_not_fire(self):
        self.get_file(self.client_for("external"), self.trap)
        self.assertFalse(User.objects.filter(ghost_since__isnull=False).exists())

    def test_only_admin_places_traps_and_auditor_can_watch(self):
        for role in ("manager", "auditor"):
            self.assertEqual(self.post(self.client_for(role), "/api/ghost/",
                             {"title": "x", "sensitivity": "public"}).status_code, 403)
        self.assertEqual(self.client_for("auditor").get("/api/ghost/").status_code, 200)

    def test_safety_password_wins_over_the_trap(self):
        User.objects.filter(email="manager@t.com").update(duress_hash=make_password("Safety!Pass-2026"))
        c = Client()
        self.post(c, "/api/login/", {"email": "manager@t.com", "password": "Safety!Pass-2026"})
        self.assertNotIn("Plan txt", self.titles(c))
        self.get_file(c, self.trap)
        self.assertFalse(User.objects.filter(ghost_since__isnull=False).exists())
