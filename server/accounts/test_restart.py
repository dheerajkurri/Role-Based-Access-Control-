from django.test import TestCase, override_settings

from .models import User


class RestartTests(TestCase):
    def test_restarting_the_server_signs_everyone_out(self):
        user = User.objects.create_user("m@t.com", "Real!Pass-2026", role="manager")
        with override_settings(SERVER_START="first"):
            self.client.force_login(user)
            for _ in range(2):
                self.assertEqual(self.client.get("/api/me/").status_code, 200)
        with override_settings(SERVER_START="second"):
            self.assertEqual(self.client.get("/api/me/").status_code, 401)
            self.client.force_login(user)
            self.assertEqual(self.client.get("/api/me/").status_code, 200)
