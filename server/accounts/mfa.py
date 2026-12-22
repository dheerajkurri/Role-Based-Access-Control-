import base64
import hmac
import io
import secrets
import time

import pyotp
import qrcode
import qrcode.image.svg
from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.sessions.models import Session
from django.utils import timezone

from .models import RecoveryCode, User

STEP_SECONDS = 30
RECOVERY_CODE_COUNT = 8
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no look-alike characters


def _fernet():
    return Fernet(settings.TOTP_ENCRYPTION_KEY.encode())


def encrypt_secret(secret):
    return _fernet().encrypt(secret.encode()).decode()


def decrypt_secret(token):
    try:
        return _fernet().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError):
        return None


def new_secret():
    return pyotp.random_base32()  # 32 characters = 160 bits


def provisioning_uri(email, secret):
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=settings.TOTP_ISSUER)


def qr_data_uri(uri):
    img = qrcode.make(uri, image_factory=qrcode.image.svg.SvgPathImage)
    buf = io.BytesIO()
    img.save(buf)
    return "data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode()


def matching_step(secret, code):
    """The 30-second step the code belongs to (this one or a neighbour), or None."""
    code = (code or "").strip().replace(" ", "")
    if not (code.isdigit() and len(code) == 6):
        return None
    totp = pyotp.TOTP(secret)
    now_step = int(time.time() // STEP_SECONDS)
    matched = None
    for step in (now_step - 1, now_step, now_step + 1):
        if hmac.compare_digest(totp.generate_otp(step), code):  # constant-time compare
            matched = step
    return matched


def check_totp(user, code):
    """True if the code is valid AND has not been used before (replay protection)."""
    secret = decrypt_secret(user.totp_secret_enc) if user.totp_secret_enc else None
    if not secret:
        return False
    step = matching_step(secret, code)
    if step is None:
        return False
    # Atomic compare-and-set: only the first request with this code wins
    updated = User.objects.filter(pk=user.pk, totp_last_step__lt=step).update(totp_last_step=step)
    if updated != 1:
        return False
    user.totp_last_step = step
    return True


def generate_recovery_codes(user):
    """Replace the user's recovery codes. Returns the plain codes, shown to the user once."""
    RecoveryCode.objects.filter(user=user).delete()
    codes = []
    for _ in range(RECOVERY_CODE_COUNT):
        raw = "".join(secrets.choice(_ALPHABET) for _ in range(10))
        RecoveryCode.objects.create(user=user, code_hash=make_password(raw))
        codes.append(raw[:5] + "-" + raw[5:])
    return codes


def use_recovery_code(user, code):
    candidate = (code or "").upper().replace("-", "").replace(" ", "")
    if len(candidate) != 10:
        return False
    for rc in RecoveryCode.objects.filter(user=user, used_at__isnull=True):
        if check_password(candidate, rc.code_hash):
            updated = RecoveryCode.objects.filter(pk=rc.pk, used_at__isnull=True) \
                                          .update(used_at=timezone.now())
            return updated == 1
    return False


def recovery_codes_left(user):
    return RecoveryCode.objects.filter(user=user, used_at__isnull=True).count()


def end_sessions(user):
    """Sign the user out everywhere."""
    for s in Session.objects.filter(expire_date__gt=timezone.now()):
        if s.get_decoded().get("_auth_user_id") == str(user.pk):
            s.delete()