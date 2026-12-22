import json
import tempfile
from unittest.mock import patch

import pyotp
from django.contrib.auth.hashers import make_password
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.urls import get_resolver

from .abac import seed_default_policies
from .audit import verify_chain
from .mfa import encrypt_secret
from .models import AuditLog, DeleteRequest, Document, Policy, User

REAL, SAFE = "Real!Pass-2026", "Safety!Pass-2026"


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(),
                   PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class DuressTests(TestCase):
    def setUp(self):
        cache.clear()
        seed_default_policies()
        self.users = {}
        for role in ("admin", "manager", "employee", "auditor", "external"):
            self.users[role] = User.objects.create_user(
                f"{role}@t.com", REAL, role=role, duress_hash=make_password(SAFE))
        self.secrets = {}
        for role in ("admin", "auditor"):
            u, s = self.users[role], pyotp.random_base32()
            u.totp_secret_enc, u.totp_enabled = encrypt_secret(s), True
            u.save()
            self.secrets[role] = s
        self.doc = Document.objects.create(
            title="REAL-SECRET", sensitivity="public", shared_externally=True,
            owner=self.users["admin"], file=SimpleUploadedFile("r.txt", b"REAL-SECRET"))

    def post(self, url, data, c=None):
        return (c or self.client).post(url, json.dumps(data), content_type="application/json")

    def login(self, role, password, c=None):
        r = self.post("/api/login/", {"email": f"{role}@t.com", "password": password}, c)
        if r.json().get("needs_totp"):
            User.objects.filter(email=f"{role}@t.com").update(totp_last_step=0)
            r = self.post("/api/login/totp/", {"code": pyotp.TOTP(self.secrets[role]).now()}, c)
        self.assertEqual(r.status_code, 200)
        return r

    def titles(self, c=None):
        return [d["title"] for d in (c or self.client).get("/api/documents/").json()["documents"]]

    def test_login_answer_looks_identical(self):
        for role in self.users:
            real = self.login(role, REAL, Client()).json()
            self.assertEqual(real, self.login(role, SAFE, Client()).json())

    def test_real_password_shows_real_and_safety_shows_decoys(self):
        self.login("manager", REAL)
        self.assertIn("REAL-SECRET", self.titles())
        self.login("manager", SAFE)
        self.assertNotIn("REAL-SECRET", self.titles())
        self.assertGreater(len(self.titles()), 2)
        self.login("manager", REAL)
        self.assertIn("REAL-SECRET", self.titles())

    def test_no_address_leaks_or_changes_real_data(self):
        """Every API route, every role, every method."""
        routes = []
        for p in get_resolver("accounts.urls").url_patterns:
            route = "/" + str(p.pattern)
            for a in ("<int:doc_id>", "<int:user_id>", "<int:policy_id>", "<int:request_id>"):
                route = route.replace(a, "1")
            route = route.replace("/1/", f"/{self.doc.id}/").replace("<str:token>", "abc")
            if "login" not in route and "logout" not in route:
                routes.append(route)
        self.assertGreater(len(routes), 20)
        before = (Policy.objects.count(), User.objects.count(), Document.objects.count())
        for role in self.users:
            c = Client()
            self.login(role, SAFE, c)
            for route in routes + ["/admin/", "/admin/accounts/user/"]:
                for method in ("get", "post", "put", "patch", "delete"):
                    r = getattr(c, method)(route)
                    self.assertNotIn(b"REAL-SECRET", r.content, (role, method, route))
                    self.assertNotIn(b"duress", r.content.lower(), (role, method, route))
                    others = [u for u in self.users if u != role]
                    for o in others:
                        self.assertNotIn(f"{o}@t.com".encode(), r.content, (role, method, route))
        self.assertEqual(before, (Policy.objects.count(), User.objects.count(),
                                  Document.objects.count()))
        self.assertFalse(DeleteRequest.objects.exists())

    def test_real_file_cannot_be_downloaded(self):
        self.login("manager", SAFE)
        r = self.client.get(f"/api/documents/{self.doc.id}/download/")
        self.assertNotIn(b"REAL-SECRET", r.content)

    def test_decoy_download_is_a_pdf(self):
        self.login("manager", SAFE)
        d = self.client.get("/api/documents/").json()["documents"][0]
        r = self.client.get(f"/api/documents/{d['id']}/download/")
        self.assertTrue(r.content.startswith(b"%PDF"))

    def test_admin_gets_an_alert_but_the_forced_admin_does_not(self):
        self.login("manager", SAFE)
        self.titles()
        c = Client()
        self.login("admin", REAL, c)
        found = [a for a in c.get("/api/alerts/").json()["alerts"] if a["rule"] == "Duress login"]
        self.assertEqual([a["user_email"] for a in found], ["manager@t.com"])
        self.assertIn("1 request(s)", found[0]["detail"])
        self.login("admin", SAFE, c)
        self.assertEqual(c.get("/api/alerts/").json()["alerts"], [])
        self.assertTrue(verify_chain()["ok"])

    def test_safety_password_still_needs_the_2fa_code(self):
        self.assertTrue(self.post("/api/login/", {"email": "admin@t.com", "password": SAFE})
                        .json()["needs_totp"])
        self.assertEqual(self.client.get("/api/users/").status_code, 401)
        self.assertTrue(AuditLog.objects.filter(action="duress_login",
                                                user_email="admin@t.com").exists())

    def test_mark_survives_when_another_user_was_signed_in(self):
        self.login("employee", REAL)
        self.login("admin", SAFE)
        self.assertNotIn("REAL-SECRET", self.titles())

    def test_cannot_escape_with_the_real_password_alone(self):
        self.login("admin", SAFE)
        self.post("/api/login/", {"email": "admin@t.com", "password": REAL})
        self.assertEqual(self.client.get("/api/users/").status_code, 401)
        self.post("/api/login/", {"email": "admin@t.com", "password": "wrong"})
        self.assertEqual(self.client.get("/api/documents/").status_code, 401)

    def test_setting_it(self):
        User.objects.update(duress_hash="")
        self.login("employee", REAL)
        url = "/api/safety-password/"
        self.assertFalse(self.client.get(url).json()["enabled"])
        self.assertEqual(self.post(url, {"password": "wrong", "safety_password": SAFE}).status_code, 400)
        self.assertEqual(self.post(url, {"password": REAL, "safety_password": REAL}).status_code, 400)
        self.assertEqual(self.post(url, {"password": REAL, "safety_password": "short"}).status_code, 400)
        self.assertEqual(self.post(url, {"password": REAL, "safety_password": SAFE}).status_code, 200)
        self.assertNotIn(SAFE, User.objects.get(email="employee@t.com").duress_hash)
        self.login("employee", SAFE)
        self.assertEqual(self.client.get(url).status_code, 404)  # hidden while forced
        self.login("employee", REAL)
        self.assertFalse(self.post(url, {"password": REAL, "safety_password": ""}).json()["enabled"])
        r = self.post("/api/login/", {"email": "employee@t.com", "password": SAFE})
        self.assertEqual(r.status_code, 401)
