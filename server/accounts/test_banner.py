import json

from django.test import Client, TestCase

from .audit import log_event
from .models import User


class BannerTests(TestCase):
    def setUp(self):
        for role in ("admin", "auditor", "manager"):
            User.objects.create_user(f"{role}@t.com", "Real!Pass-2026", role=role)
        self.incident()

    def incident(self):
        log_event(None, "manager@t.com", "duress_login", "safety password used", "alert")

    def login(self, role="admin"):
        c = Client()
        c.force_login(User.objects.get(role=role))
        s = c.session
        s["mfa_verified"] = True
        s.save()
        return c

    def shown(self, c):
        r = c.get("/api/warnings/")
        self.assertEqual(r.status_code, 200)
        return r.json()["warnings"]

    def test_shown_during_two_logins_only(self):
        for expected in (1, 1, 0, 0):
            c = self.login()
            for _ in range(5):                       # opening pages does not use it up
                self.assertEqual(len(self.shown(c)), expected)
        rules = [a["rule"] for a in self.login().get("/api/alerts/").json()["alerts"]]
        self.assertIn("Duress login", rules)         # still on the Alerts page

    def test_a_new_incident_is_shown_again(self):
        for _ in range(3):
            self.shown(self.login())
        self.incident()
        self.assertEqual(len(self.shown(self.login())), 1)

    def test_dismiss_is_final(self):
        c = self.login()
        key = self.shown(c)[0]["key"]
        def dismiss(k):
            return c.post("/api/warnings/", json.dumps({"key": k}), content_type="application/json").status_code
        self.assertEqual(dismiss("unknown"), 404)
        self.assertEqual(dismiss(["x"]), 404)
        self.assertEqual(dismiss(key), 200)
        self.assertEqual(self.shown(c), [])
        self.assertEqual(self.shown(self.login()), [])

    def test_each_person_has_their_own_count(self):
        for _ in range(3):
            self.shown(self.login())
        self.assertEqual(len(self.shown(self.login("auditor"))), 1)
        self.assertEqual(self.login("manager").get("/api/warnings/").status_code, 403)
