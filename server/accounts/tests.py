import json
import tempfile
from datetime import timedelta

import pyotp
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from .abac import seed_default_policies
from .audit import log_event, verify_chain
from .mfa import encrypt_secret, generate_recovery_codes
from .models import AuditLog, Document, DocumentShare, Policy, User

PW = "Str0ng!Pass-2026"


def post_json(client, url, payload):
    return client.post(url, data=json.dumps(payload), content_type="application/json")


@override_settings(
    MEDIA_ROOT=tempfile.mkdtemp(),
    PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"],  # faster tests
)
class SecurityTests(TestCase):
    def setUp(self):
        cache.clear()
        seed_default_policies()
        self.admin = User.objects.create_user("admin@t.com", PW, role="admin")
        self.manager = User.objects.create_user("manager@t.com", PW, role="manager")
        self.employee = User.objects.create_user("employee@t.com", PW, role="employee")
        self.external = User.objects.create_user("external@t.com", PW, role="external")
        self.auditor = User.objects.create_user("auditor@t.com", PW, role="auditor")

        def make(title, level, department="", shared=False):
            return Document.objects.create(
                title=title, sensitivity=level, department=department,
                shared_externally=shared, owner=self.admin,
                file=SimpleUploadedFile(title + ".txt", b"data"))

        self.public = make("pub", "public", shared=True)
        self.internal = make("fin", "internal", department="Finance")
        self.restricted = make("res", "restricted")

    # ---- helpers ----
    def login(self, email, password=PW, client=None):
        return post_json(client or self.client, "/api/login/",
                         {"email": email, "password": password})

    def sign_in(self, user, client=None):
        """Sign in as a user whose 2FA is already satisfied."""
        client = client or self.client
        client.force_login(user)
        session = client.session
        session["mfa_verified"] = True
        session.save()

    def enrol_totp(self, user):
        secret = pyotp.random_base32()
        user.totp_secret_enc = encrypt_secret(secret)
        user.totp_enabled = True
        user.save()
        return secret

    # ---- access control ----
    def test_anonymous_is_blocked(self):
        self.assertEqual(self.client.get("/api/documents/").status_code, 401)

    def test_employee_cannot_download_restricted(self):
        self.sign_in(self.employee)
        r = self.client.get(f"/api/documents/{self.restricted.id}/download/")
        self.assertEqual(r.status_code, 403)
        self.assertTrue(AuditLog.objects.filter(
            user_email="employee@t.com", action="document_download",
            result="denied").exists())

    def test_missing_and_forbidden_documents_look_the_same(self):
        self.sign_in(self.employee)
        forbidden = self.client.get(f"/api/documents/{self.restricted.id}/download/")
        missing = self.client.get("/api/documents/99999/download/")
        self.assertEqual(forbidden.status_code, missing.status_code)
        self.assertEqual(forbidden.json(), missing.json())

    def test_employee_cannot_open_audit_api(self):
        self.sign_in(self.employee)
        self.assertEqual(self.client.get("/api/audit/").status_code, 403)

    def test_only_admin_can_create_users(self):
        self.sign_in(self.manager)
        r = post_json(self.client, "/api/users/",
                      {"email": "x@t.com", "password": PW, "role": "admin"})
        self.assertEqual(r.status_code, 403)

    def test_external_sees_only_shared_documents(self):
        self.sign_in(self.external)
        docs = self.client.get("/api/documents/").json()["documents"]
        self.assertEqual([d["title"] for d in docs], ["pub"])

    def test_department_attribute_controls_access(self):
        hr = User.objects.create_user("hr@t.com", PW, role="employee", department="HR")
        fin = User.objects.create_user("fin@t.com", PW, role="employee", department="Finance")
        url = f"/api/documents/{self.internal.id}/download/"
        self.sign_in(hr)
        self.assertEqual(self.client.get(url).status_code, 403)
        self.sign_in(fin)
        self.assertEqual(self.client.get(url).status_code, 200)

    def test_no_policies_means_no_access(self):
        Policy.objects.all().delete()
        self.sign_in(self.admin)
        self.assertEqual(self.client.get("/api/documents/").json()["documents"], [])

    # ---- login, lockout and two-factor ----
    def test_lockout_after_five_failures(self):
        for _ in range(5):
            self.assertEqual(self.login("employee@t.com", "wrong-password").status_code, 401)
        self.assertEqual(self.login("employee@t.com").status_code, 423)
        self.assertTrue(AuditLog.objects.filter(action="account_locked").exists())

    def test_admin_must_enrol_before_using_the_api(self):
        r = self.login("admin@t.com")
        self.assertTrue(r.json()["mfa_setup_required"])
        blocked = self.client.get("/api/users/")
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["code"], "mfa_required")

    def test_totp_login_and_replay_protection(self):
        secret = self.enrol_totp(self.admin)
        self.assertTrue(self.login("admin@t.com").json()["needs_totp"])
        self.assertEqual(self.client.get("/api/users/").status_code, 401)  # not signed in yet

        code = pyotp.TOTP(secret).now()
        self.assertEqual(post_json(self.client, "/api/login/totp/", {"code": code}).status_code, 200)
        self.assertEqual(self.client.get("/api/users/").status_code, 200)

        other = Client()
        self.login("admin@t.com", client=other)
        replay = post_json(other, "/api/login/totp/", {"code": code})
        self.assertEqual(replay.status_code, 401)  # the same code cannot be used twice

    def test_wrong_totp_code_is_rejected(self):
        self.enrol_totp(self.admin)
        self.login("admin@t.com")
        r = post_json(self.client, "/api/login/totp/", {"code": "000000"})
        self.assertEqual(r.status_code, 401)
        self.assertEqual(self.client.get("/api/users/").status_code, 401)

    def test_recovery_code_works_only_once(self):
        self.enrol_totp(self.admin)
        codes = generate_recovery_codes(self.admin)
        self.login("admin@t.com")
        first = post_json(self.client, "/api/login/totp/", {"recovery_code": codes[0]})
        self.assertEqual(first.status_code, 200)

        other = Client()
        self.login("admin@t.com", client=other)
        again = post_json(other, "/api/login/totp/", {"recovery_code": codes[0]})
        self.assertEqual(again.status_code, 401)

    # ---- uploads ----
    def test_upload_content_must_match_the_file_type(self):
        self.sign_in(self.manager)
        bad = self.client.post("/api/documents/", {
            "title": "x", "sensitivity": "internal",
            "file": SimpleUploadedFile("x.pdf", b"this is not a pdf")})
        self.assertEqual(bad.status_code, 400)
        good = self.client.post("/api/documents/", {
            "title": "ok", "sensitivity": "internal",
            "file": SimpleUploadedFile("ok.txt", b"hello")})
        self.assertEqual(good.status_code, 201)

    # ---- audit chain ----
    def test_audit_chain_detects_tampering(self):
        for _ in range(3):
            log_event(None, "x@t.com", "login", "", "success")
        self.assertTrue(verify_chain()["ok"])
        target = AuditLog.objects.order_by("id")[1]
        AuditLog.objects.filter(id=target.id).update(result="edited")
        self.assertFalse(verify_chain()["ok"])

    def test_audit_entry_cannot_be_modified_by_the_app(self):
        entry = log_event(None, "x@t.com", "login", "", "success")
        entry.result = "edited"
        with self.assertRaises(PermissionError):
            entry.save()

    # ---- share links ----
    def make_share(self, email="employee@t.com", ip="127.0.0.1", hours=1):
        return DocumentShare.objects.create(
            document=self.internal, email=email, allowed_ip=ip, permission="read",
            expires_at=timezone.now() + timedelta(hours=hours))

    def test_share_opens_for_assigned_user_and_ip(self):
        share = self.make_share()
        self.sign_in(self.employee)
        self.assertEqual(self.client.get(f"/api/shares/{share.token}/file/").status_code, 200)

    def test_share_refuses_a_different_user(self):
        share = self.make_share()
        self.sign_in(self.manager)
        self.assertEqual(self.client.get(f"/api/shares/{share.token}/file/").status_code, 403)

    def test_share_refuses_a_different_ip(self):
        share = self.make_share(ip="10.9.9.9")
        self.sign_in(self.employee)
        self.assertEqual(self.client.get(f"/api/shares/{share.token}/file/").status_code, 403)

    def test_share_refuses_after_expiry(self):
        share = self.make_share(hours=-1)
        self.sign_in(self.employee)
        self.assertEqual(self.client.get(f"/api/shares/{share.token}/file/").status_code, 403)