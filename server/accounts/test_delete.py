import json
import tempfile

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings

from .abac import seed_default_policies
from .audit import verify_chain
from .models import AuditLog, DeleteRequest, Document, User


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class DeleteTests(TestCase):
    def setUp(self):
        cache.clear()
        seed_default_policies()
        self.users = {r: User.objects.create_user(f"{r}@t.com", "x", role=r)
                      for r in ("admin", "manager", "employee", "external", "auditor")}
        self.doc = self.make("pub", "public", shared=True)
        self.secret = self.make("res", "restricted")

    def make(self, title, level, shared=False):
        return Document.objects.create(
            title=title, sensitivity=level, shared_externally=shared,
            owner=self.users["admin"], file=SimpleUploadedFile(title + ".txt", b"data"))

    def sign_in(self, role):
        self.client.force_login(self.users[role])
        session = self.client.session
        session["mfa_verified"] = True
        session.save()

    def post(self, url, data=None):
        return self.client.post(url, json.dumps(data or {}), content_type="application/json")

    def ask(self, role, doc=None, reason=""):
        self.sign_in(role)
        return self.post(f"/api/documents/{(doc or self.doc).id}/delete-request/",
                         {"reason": reason})

    def exists(self, doc=None):
        return Document.objects.filter(id=(doc or self.doc).id).exists()

    def test_admin_deletes_record_and_file(self):
        storage, name = self.doc.file.storage, self.doc.file.name
        self.sign_in("admin")
        with self.captureOnCommitCallbacks(execute=True):
            r = self.client.delete(f"/api/documents/{self.doc.id}/")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(self.exists())
        self.assertFalse(storage.exists(name))

    def test_other_roles_cannot_delete_directly(self):
        for role in ("manager", "employee", "external", "auditor"):
            self.sign_in(role)
            r = self.client.delete(f"/api/documents/{self.doc.id}/")
            self.assertEqual(r.status_code, 403, role)
        self.assertTrue(self.exists())

    def test_owner_who_is_not_admin_still_needs_approval(self):
        Document.objects.filter(id=self.doc.id).update(owner=self.users["manager"])
        self.sign_in("manager")
        self.assertEqual(self.client.delete(f"/api/documents/{self.doc.id}/").status_code, 403)
        self.assertTrue(self.exists())

    def test_request_keeps_document_until_admin_approves(self):
        r = self.ask("employee", reason="old copy")
        self.assertEqual(r.status_code, 201)
        self.assertTrue(self.exists())
        self.sign_in("admin")
        data = self.client.get("/api/delete-requests/").json()
        self.assertEqual(data["pending"], 1)
        self.assertEqual(data["requests"][0]["reason"], "old copy")
        name, storage = self.doc.file.name, self.doc.file.storage
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(
                self.post(f"/api/delete-requests/{r.json()['id']}/approve/").status_code, 200)
        self.assertFalse(self.exists())
        self.assertFalse(storage.exists(name))
        item = DeleteRequest.objects.get()
        self.assertEqual((item.status, item.document_title), ("approved", "pub"))

    def test_reject_keeps_document_and_allows_a_new_request(self):
        rid = self.ask("employee").json()["id"]
        self.sign_in("admin")
        self.assertEqual(self.post(f"/api/delete-requests/{rid}/reject/").status_code, 200)
        self.assertTrue(self.exists())
        self.assertEqual(self.post(f"/api/delete-requests/{rid}/approve/").status_code, 409)
        self.assertTrue(self.exists())
        self.assertEqual(self.ask("employee").status_code, 201)

    def test_only_admin_can_decide(self):
        rid = self.ask("employee").json()["id"]
        for role in ("manager", "employee", "external", "auditor"):
            self.sign_in(role)
            for action in ("approve", "reject"):
                r = self.post(f"/api/delete-requests/{rid}/{action}/")
                self.assertEqual(r.status_code, 403, (role, action))
        self.assertTrue(self.exists())
        self.assertEqual(DeleteRequest.objects.get().status, "pending")

    def test_admin_without_2fa_is_blocked(self):
        self.client.force_login(self.users["admin"])
        self.assertEqual(self.client.delete(f"/api/documents/{self.doc.id}/").status_code, 403)
        self.assertTrue(self.exists())

    def test_cannot_ask_about_a_hidden_document(self):
        hidden = self.ask("employee", self.secret)
        missing = self.post("/api/documents/99999/delete-request/")
        self.assertEqual(hidden.status_code, 403)
        self.assertEqual(hidden.json(), missing.json())
        self.assertFalse(DeleteRequest.objects.exists())

    def test_duplicate_request_is_refused(self):
        self.ask("employee")
        self.assertEqual(self.ask("employee").status_code, 409)
        self.assertEqual(self.ask("manager").status_code, 201)

    def test_delete_closes_every_open_request(self):
        self.ask("employee")
        self.ask("manager")
        self.sign_in("admin")
        self.client.delete(f"/api/documents/{self.doc.id}/")
        self.assertEqual(DeleteRequest.objects.filter(status="approved").count(), 2)

    def test_users_see_only_their_own_requests(self):
        self.ask("employee")
        self.sign_in("manager")
        self.assertEqual(self.client.get("/api/delete-requests/").json()["requests"], [])

    def test_everything_is_in_the_audit_log(self):
        rid = self.ask("employee").json()["id"]
        self.sign_in("admin")
        self.post(f"/api/delete-requests/{rid}/approve/")
        actions = set(AuditLog.objects.values_list("action", flat=True))
        self.assertLessEqual({"document_delete_request", "document_delete"}, actions)
        self.assertTrue(verify_chain()["ok"])
