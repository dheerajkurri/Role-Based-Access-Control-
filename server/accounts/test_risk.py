import json
import tempfile
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth.hashers import make_password
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings

from .abac import seed_default_policies
from .audit import verify_chain
from .models import Document, KnownLogin, LoginRisk, User

PW = "Real!Pass-2026"
SECRET = b"REAL-SECRET-CONTENT"


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(),
                   PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class RiskTests(TestCase):
    def setUp(self):
        cache.clear()
        seed_default_policies()
        clock = patch("accounts.risk._outside_work_hours", side_effect=lambda: self.late)
        clock.start()
        self.addCleanup(clock.stop)
        self.late = False
        for role in ("admin", "manager", "employee", "auditor", "external"):
            User.objects.create_user(f"{role}@t.com", PW, role=role)
        self.doc = Document.objects.create(
            title="Client contract", sensitivity="public", owner=User.objects.get(role="admin"),
            file=SimpleUploadedFile("c.txt", SECRET))
        self.admin = Client()
        self.admin.force_login(User.objects.get(role="admin"))
        s = self.admin.session
        s["mfa_verified"] = True
        s.save()
        self.owner = Client()           # the real manager, on their usual browser
        self.login(self.owner)

    def post(self, c, url, data=None, **extra):
        return c.post(url, json.dumps(data or {}), content_type="application/json", **extra)

    def login(self, c, email="manager@t.com", password=PW, wrong=0, ip="127.0.0.1"):
        for _ in range(wrong):
            self.assertEqual(self.post(c, "/api/login/", {"email": email, "password": "no"},
                                       REMOTE_ADDR=ip).status_code, 401)
        r = self.post(c, "/api/login/", {"email": email, "password": password}, REMOTE_ADDR=ip)
        self.assertEqual(r.status_code, 200, r.content)
        return c

    def score(self):
        r = LoginRisk.objects.order_by("-id").first()
        return r.score if r else 0

    def trapped(self, email="manager@t.com"):
        return User.objects.get(email=email).ghost_since is not None

    def real(self, c):
        r = c.get(f"/api/documents/{self.doc.id}/download/")
        return (b"".join(r.streaming_content) if r.streaming else r.content) == SECRET

    def page(self):
        return self.admin.get("/api/ghost/").json()

    def rules(self):
        return [a["rule"] for a in self.admin.get("/api/alerts/").json()["alerts"]]

    # Honest users
    def test_usual_browser_scores_nothing(self):
        self.login(self.owner)
        self.assertEqual(self.score(), 0)
        self.assertTrue(self.real(self.owner))

    def test_new_phone_is_only_30_and_is_remembered(self):
        phone = self.login(Client())
        self.assertEqual(self.score(), 30)
        self.assertEqual(self.page()["logins"], [])
        self.login(phone)
        self.assertEqual(LoginRisk.objects.count(), 0)

    def test_two_wrong_passwords_do_not_count(self):
        self.login(self.owner, wrong=2)
        self.assertEqual(self.score(), 0)

    def test_old_wrong_passwords_are_not_counted_again(self):
        self.login(self.owner, wrong=3)
        self.assertEqual(self.score(), 30)
        self.login(self.owner)
        self.assertEqual(LoginRisk.objects.count(), 0)

    def test_normal_pages_of_each_role_give_no_points(self):
        for role, urls in {"manager": ("documents", "delete-requests", "shares", "safety-password"),
                           "employee": ("documents", "delete-requests", "shares"),
                           "external": ("documents", "shares")}.items():
            c = self.login(Client(), f"{role}@t.com")
            LoginRisk.objects.all().delete()
            for u in urls:
                self.assertEqual(c.get(f"/api/{u}/").status_code, 200, (role, u))
            self.assertEqual(LoginRisk.objects.count(), 0, role)

    def test_old_admin_tab_in_the_same_browser_gives_no_points(self):
        for _ in range(3):
            for url in ("/api/ghost/", "/api/alerts/", "/api/warnings/"):
                self.assertEqual(self.owner.get(url).status_code, 403)
        self.assertEqual(self.score(), 0)
        self.owner.get("/api/users/")
        self.assertEqual(self.score(), 20)

    def test_expired_form_token_is_not_a_sign(self):
        c = self.login(Client(enforce_csrf_checks=False))
        c.handler.enforce_csrf_checks = True
        before = self.score()
        self.assertEqual(self.post(c, "/api/safety-password/").status_code, 403)
        self.assertEqual(self.score(), before)

    # Intruders
    def test_warning_then_admin_moves_them(self):
        hacker = self.login(Client(), wrong=3)
        self.assertFalse(self.trapped())
        row = self.page()["logins"][0]
        self.assertEqual((row["email"], row["score"], len(row["reasons"])), ("manager@t.com", 60, 2))
        self.assertIn("Suspicious login", self.rules())
        for role in ("employee", "auditor"):
            c = Client()
            c.force_login(User.objects.get(role=role))
            self.assertEqual(self.post(c, f"/api/ghost/logins/{row['id']}/move/").status_code, 403)
        self.assertTrue(self.real(hacker))
        self.assertEqual(self.post(self.admin, f"/api/ghost/logins/{row['id']}/move/").status_code, 200)
        self.assertFalse(self.real(hacker))
        self.assertIn("Moved by the admin", self.page()["trapped"][0]["why"])
        self.assertNotIn("Suspicious login", self.rules())
        self.assertIn("Intruder trapped", self.rules())
        self.assertTrue(verify_chain()["ok"])

    def test_trapped_from_the_first_screen_without_touching_anything(self):
        self.late = True
        hacker = self.login(Client(), wrong=3)
        self.assertTrue(self.trapped())                 # 30 + 30 + 20 = 80
        self.assertIn("Risk score 80", self.page()["trapped"][0]["why"])
        self.assertFalse(self.real(hacker))
        for url in ("/api/me/", "/api/documents/"):
            text = hacker.get(url).content.lower()
            for word in (b"trap", b"ghost", b"risk", b"decoy"):
                self.assertNotIn(word, text)

    def test_new_address_adds_ten_and_suspicious_device_is_not_remembered(self):
        known = KnownLogin.objects.count()
        hacker = self.login(Client(), ip="10.9.8.7")
        self.assertEqual(self.score(), 40)
        self.assertEqual(KnownLogin.objects.count(), known)
        self.login(hacker, ip="10.9.8.7")
        self.assertEqual(self.score(), 40)               # still suspicious, listed once
        self.assertEqual(len(self.page()["logins"]), 1)

    def test_forbidden_pages_raise_the_score_once_each(self):
        c = self.login(Client())                         # 30
        for _ in range(3):
            c.get("/api/users/")
        self.assertEqual(self.score(), 50)
        self.assertFalse(self.trapped())
        c.get("/api/policies/")
        self.assertTrue(self.trapped())                  # 70
        self.assertFalse(self.real(c))

    def test_opening_many_files_quickly(self):
        docs = [Document.objects.create(title=f"D{i}", sensitivity="public",
                                        owner=User.objects.get(role="admin"),
                                        file=SimpleUploadedFile("d.txt", SECRET)) for i in range(11)]
        def opened(doc):
            self.assertEqual(self.owner.get(f"/api/documents/{doc.id}/download/").status_code, 200)
        for _ in range(12):
            opened(docs[0])                              # the same file again is normal
        for d in docs[1:9]:
            opened(d)
        self.assertEqual(self.score(), 0)
        opened(docs[9])
        self.assertEqual(self.score(), 40)
        opened(docs[10])
        self.assertEqual(self.score(), 40)

    def test_safe_button_remembers_the_device(self):
        c = self.login(Client(), wrong=3)
        row = self.page()["logins"][0]
        self.assertEqual(self.post(self.admin, f"/api/ghost/logins/{row['id']}/safe/").status_code, 200)
        self.assertEqual(self.page()["logins"], [])
        self.assertNotIn("Suspicious login", self.rules())
        self.assertTrue(self.real(c))
        self.login(c)
        self.assertEqual(LoginRisk.objects.count(), 0)

    def test_release_starts_again_from_zero(self):
        self.late = True
        c = self.login(Client(), wrong=3)
        uid = User.objects.get(role="manager").id
        self.assertEqual(self.post(self.admin, f"/api/ghost/{uid}/release/").status_code, 200)
        self.assertTrue(self.real(c))
        c.get("/api/users/")
        self.assertEqual(self.score(), 20)
        self.assertFalse(self.trapped())

    def test_admin_logins_are_never_trapped(self):
        self.late = True
        self.login(Client(), "admin@t.com")
        self.login(Client(), "admin@t.com", wrong=3)
        self.assertFalse(self.trapped("admin@t.com"))

    def test_safety_password_is_left_to_duress_mode(self):
        User.objects.filter(role="manager").update(duress_hash=make_password("Safety!Pass-2026"))
        self.late = True
        self.login(Client(), password="Safety!Pass-2026", wrong=3)
        self.assertFalse(self.trapped())
        self.assertIn("Duress login", self.rules())

    # Fake accounts
    def test_fake_account(self):
        url = "/api/ghost/accounts/"
        data = {"email": "backup@t.com", "password": "Welcome1"}
        self.assertEqual(self.post(self.owner, url, data).status_code, 403)
        self.assertEqual(self.post(self.admin, url, data).status_code, 201)
        self.assertEqual(self.post(self.admin, url, data).status_code, 400)
        self.assertEqual(self.page()["trapped"], [])     # waiting, nobody inside yet

        c = self.login(Client(), "backup@t.com", "Welcome1")
        docs = c.get("/api/documents/").json()["documents"]
        self.assertTrue(docs)
        self.assertNotIn("Client contract", [d["title"] for d in docs])   # no real names
        r = c.get(f"/api/documents/{docs[-1]['id']}/download/")
        self.assertTrue(r.content.startswith(b"%PDF"))
        self.assertEqual(c.get(f"/api/documents/{self.doc.id}/download/").status_code in (200, 403), True)
        self.assertFalse(self.real(c))
        info = self.page()["trapped"][0]
        self.assertIn("fake account", info["why"])

        uid = info["id"]                                 # release only arms it again
        self.post(self.admin, f"/api/ghost/{uid}/release/")
        self.assertEqual(self.page()["trapped"], [])
        self.assertFalse(self.real(c))
        self.login(Client(), "backup@t.com", "Welcome1")
        self.assertEqual(len(self.page()["trapped"]), 1)

        manager = User.objects.get(role="manager", is_decoy=False)
        self.assertEqual(self.admin.delete(f"{url}{manager.id}/").status_code, 404)
        self.assertEqual(self.admin.delete(f"{url}{uid}/").status_code, 200)
        self.assertEqual(c.get("/api/documents/").status_code, 401)


class WorkHoursTests(TestCase):
    def test_hours(self):
        from datetime import datetime, timezone as tz

        from .models import GhostSettings
        from .risk import _outside_work_hours
        cases = [(7, 21, 12, False), (7, 21, 2, True), (7, 21, 21, True), (7, 21, 7, False),
                 (20, 6, 23, False), (20, 6, 3, False), (20, 6, 12, True), (0, 24, 3, False)]
        for start, end, hour, expected in cases:
            GhostSettings.objects.update_or_create(pk=1, defaults={"start": start, "end": end})
            now = datetime(2026, 12, 23, hour, 0, tzinfo=tz(timedelta(hours=5, minutes=30)))
            with patch("accounts.risk.timezone.now", return_value=now):
                self.assertEqual(_outside_work_hours(), expected, (start, end, hour))
