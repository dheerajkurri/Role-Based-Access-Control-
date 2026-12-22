import tempfile
from datetime import timedelta

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from .abac import seed_default_policies
from .models import AuditLog, Document, Policy, ShareEdit, User


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(),
                   PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class EditTests(TestCase):
    def setUp(self):
        cache.clear()
        seed_default_policies()
        self.u = {r: User.objects.create_user(f"{r}@t.com", "Real!Pass-2026", role=r)
                  for r in ("admin", "manager", "employee", "auditor", "external")}
        self.mine = self.make("Plan", self.u["manager"])
        self.other = self.make("Rules", self.u["admin"])

    def make(self, title, owner, name="a.txt", body=b"old"):
        return Document.objects.create(title=title, sensitivity="public", owner=owner,
                                       file=SimpleUploadedFile(name, body))

    def client_for(self, role):
        c = Client()
        c.force_login(self.u[role])
        s = c.session
        s["mfa_verified"] = True
        s.save()
        return c

    def save(self, role, doc, body=b"new", name="x.txt", **extra):
        return self.client_for(role).post(f"/api/documents/{doc.id}/update/",
                                          {"file": SimpleUploadedFile(name, body), **extra})

    def content(self, doc):
        with Document.objects.get(id=doc.id).file.open("rb") as f:
            return f.read()

    def test_owner_and_admin_can_edit(self):
        r = self.save("manager", self.mine)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.content(self.mine), b"new")
        self.assertEqual(self.save("admin", self.mine, b"admin").status_code, 200)
        self.assertEqual(self.content(self.mine), b"admin")
        self.assertEqual(AuditLog.objects.filter(action="document_update", result="success").count(), 2)

    def test_everyone_else_is_read_only(self):
        for role in ("manager", "employee", "external", "auditor"):
            self.assertEqual(self.save(role, self.other).status_code, 403, role)
        self.assertEqual(self.content(self.other), b"old")

    def test_policies_still_apply_to_the_owner(self):
        Policy.objects.create(name="Office only", roles=["manager"], levels=["public"],
                              allowed_ips=["10.1.1.1"])
        self.assertEqual(self.save("manager", self.mine).status_code, 403)
        self.assertEqual(self.content(self.mine), b"old")

    def test_wrong_type_or_content_is_refused(self):
        self.assertEqual(self.save("manager", self.mine, name="x.pdf", body=b"%PDF").status_code, 400)
        self.assertEqual(self.save("manager", self.mine, body=b"a\x00b").status_code, 400)
        self.assertEqual(self.content(self.mine), b"old")

    def test_does_not_overwrite_a_newer_version(self):
        base = self.mine.file.name.split("/")[-1]
        new = self.save("manager", self.mine, b"first", base=base).json()["filename"]
        self.assertEqual(self.save("admin", self.mine, b"second", base=base).status_code, 409)
        self.assertEqual(self.content(self.mine), b"first")
        self.assertEqual(self.save("admin", self.mine, b"third", base=new).status_code, 200)

    def test_typed_address_does_not_download(self):
        c = self.client_for("manager")
        url = f"/api/documents/{self.mine.id}/download/"
        self.assertEqual(c.get(url, HTTP_ACCEPT="text/html,*/*").status_code, 403)
        self.assertEqual(c.get(url, HTTP_ACCEPT="*/*").status_code, 200)

    def test_share_links(self):
        word = self.make("Letter", self.u["admin"], "l.docx", b"PK\x03\x04old")
        def share(permission):
            return self.client_for("admin").post("/api/shares/", {
                "document": word.id, "email": "employee@t.com", "allowed_ip": "127.0.0.1",
                "permission": permission, "hours": 1})
        r = share("read")                              # Word can be shared as read only now
        self.assertEqual(r.status_code, 201)
        self.assertTrue(r.json()["filename"].endswith(".docx"))
        c = self.client_for("employee")
        def update(token):
            return c.post(f"/api/shares/{token}/update/",
                          {"file": SimpleUploadedFile("n.docx", b"PK\x03\x04new")})
        self.assertEqual(update(r.json()["token"]).status_code, 403)
        self.assertEqual(update(share("edit").json()["token"]).status_code, 200)
        self.assertEqual(self.content(word), b"PK\x03\x04new")
        self.assertEqual(ShareEdit.objects.count(), 1)

    def test_trapped_account_changes_nothing(self):
        User.objects.filter(role="manager").update(ghost_since=timezone.now() + timedelta(seconds=1))
        self.u["manager"].refresh_from_db()
        self.assertEqual(self.save("manager", self.mine).status_code, 503)
        self.assertEqual(self.save("manager", self.other).status_code, 403)
        self.assertEqual(self.content(self.mine), b"old")
        self.assertTrue(AuditLog.objects.filter(target="Tried to change: Plan").exists())
