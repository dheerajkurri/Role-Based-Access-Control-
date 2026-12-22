import os
import secrets
import sys
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env_list(name, default=""):
    return [v.strip() for v in os.environ.get(name, default).split(",") if v.strip()]


def env_bool(name, default="False"):
    return os.environ.get(name, default).strip().lower() == "true"


# ---------- Secrets and mode (read from server/.env, never from the code) ----------
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    raise RuntimeError("DJANGO_SECRET_KEY is missing. Add it to server/.env")

DEBUG = env_bool("DJANGO_DEBUG")
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:5173")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "accounts",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "accounts.edit_api.InAppOnlyMiddleware",
    "accounts.duress.DuressMiddleware",  # these two must stay last, in this order
    "accounts.ghost.GhostMiddleware",
]

# Checks the normal password first, then the safety password (Duress Mode)
AUTHENTICATION_BACKENDS = ["accounts.duress.DuressBackend"]

ROOT_URLCONF = "rbac_project.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "rbac_project.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
        "OPTIONS": {
            "timeout": 20,                    # wait for the lock instead of failing early
            "transaction_mode": "IMMEDIATE",  # make writers queue up
        },
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
     "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_USER_MODEL = "accounts.User"

PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

# Uploaded files are never served directly, only through the download endpoint
MEDIA_ROOT = BASE_DIR / "media"

# ---------- Sessions and cookies ----------
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 30 * 60          # sign out after 30 minutes of inactivity
SESSION_SAVE_EVERY_REQUEST = True     # every request restarts the 30 minutes
SESSION_EXPIRE_AT_BROWSER_CLOSE = True

# Starting the server again signs everyone out. The value is made once per "runserver" and
# passed on to its reloader, so saving a code file does not sign anyone out.
if "runserver" in sys.argv:
    os.environ.setdefault("PORTAL_START", secrets.token_hex(16))
SERVER_START = os.environ.get("PORTAL_START", "")

# ---------- Response headers ----------
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_REFERRER_POLICY = "same-origin"

# ---------- HTTPS (set DJANGO_HTTPS=True when the site is served over HTTPS) ----------
HTTPS = env_bool("DJANGO_HTTPS")
SESSION_COOKIE_SECURE = HTTPS
CSRF_COOKIE_SECURE = HTTPS
SECURE_SSL_REDIRECT = HTTPS
SECURE_HSTS_SECONDS = 31536000 if HTTPS else 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = HTTPS
SECURE_HSTS_PRELOAD = HTTPS

# ---------- Context rules: extra checks on top of the role check ----------
# ---------- Policy time zone (used by ABAC policies that have an hours window) ----------
POLICY_TIMEZONE = "Asia/Kolkata"

# ---------- Two-factor authentication (TOTP) ----------
TOTP_ISSUER = "Myth Solution Pvt Ltd"
TOTP_ENCRYPTION_KEY = os.environ.get("TOTP_ENCRYPTION_KEY", "")
if not TOTP_ENCRYPTION_KEY:
    raise RuntimeError("TOTP_ENCRYPTION_KEY is missing. Add it to server/.env")
MFA_REQUIRED_ROLES = ["admin", "auditor"]
