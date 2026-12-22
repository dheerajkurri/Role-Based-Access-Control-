from django.conf import settings
from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.db import models
from django.utils import timezone
from django.utils.crypto import salted_hmac


DEPARTMENTS = ["Finance", "HR", "IT", "Operations", "Sales", "Legal"]
DEPARTMENT_CHOICES = [(d, d) for d in DEPARTMENTS]
LEVEL_CHOICES = [
    ("public", "Public"),
    ("internal", "Internal"),
    ("confidential", "Confidential"),
    ("restricted", "Restricted"),
]


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra):
        if not email:
            raise ValueError("Email is required")
        user = self.model(email=self.normalize_email(email), **extra)
        user.set_password(password)
        user.save()
        return user

    def create_superuser(self, email, password=None, **extra):
        extra.setdefault("is_staff", True)
        extra.setdefault("is_superuser", True)
        extra.setdefault("role", "admin")
        return self.create_user(email, password, **extra)


class User(AbstractUser):
    username = None
    email = models.EmailField(unique=True)

    ROLE_CHOICES = [
        ("admin", "Admin"),
        ("manager", "Manager"),
        ("employee", "Employee"),
        ("auditor", "Auditor"),
        ("external", "External Viewer"),
    ]
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default="employee")

    # Attributes used by the ABAC policies (blank clearance = the default for the role)
    department = models.CharField(max_length=30, blank=True, choices=DEPARTMENT_CHOICES)
    clearance = models.CharField(max_length=20, blank=True, choices=LEVEL_CHOICES)

    # Login lockout
    failed_attempts = models.PositiveIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)

    # Two-factor authentication (TOTP). The secret is stored encrypted.
    totp_secret_enc = models.TextField(blank=True)
    totp_enabled = models.BooleanField(default=False)
    totp_last_step = models.BigIntegerField(default=0)

    # Duress Mode: hash of the optional safety password (see duress.py)
    duress_hash = models.CharField(max_length=255, blank=True, default="")

    # Ghost Mode: set while this account is trapped in the fake portal (see ghost.py)
    ghost_since = models.DateTimeField(null=True, blank=True)
    is_decoy = models.BooleanField(default=False)  # a fake account that nobody uses (risk.py)

    # Warnings this admin has already seen: {warning: logins} (see banner.py)
    seen_warnings = models.JSONField(default=dict, blank=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    objects = UserManager()

    def _get_session_auth_hash(self, secret=None):
        """Django compares this with the value saved at login. It includes the server start,
        so a login from before a restart is no longer valid."""
        value = super()._get_session_auth_hash(secret=secret)
        if not settings.SERVER_START:
            return value
        return salted_hmac("accounts.server-start", value + settings.SERVER_START,
                           secret=secret, algorithm="sha256").hexdigest()

    def is_locked(self):
        return self.locked_until is not None and self.locked_until > timezone.now()

    def __str__(self):
        return f"{self.email} ({self.role})"


class RecoveryCode(models.Model):
    """Single-use backup codes for 2FA. Only a hash of each code is stored."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                             related_name="recovery_codes")
    code_hash = models.CharField(max_length=255)
    used_at = models.DateTimeField(null=True, blank=True)


class KnownLogin(models.Model):
    """A device or IP address this user normally logs in from (see risk.py)."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                             related_name="known_logins")
    kind = models.CharField(max_length=6, choices=[("device", "Device"), ("ip", "IP")])
    value = models.CharField(max_length=64)  # an IP address, or the hash of the device cookie

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "kind", "value"],
                                               name="one_known_login")]


class LoginRisk(models.Model):
    """The risk score of one login, with the reasons for it."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                             related_name="login_risks")
    score = models.PositiveIntegerField(default=0)
    reasons = models.JSONField(default=list)
    ip = models.CharField(max_length=45, blank=True)
    device = models.CharField(max_length=64, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class GhostSettings(models.Model):
    """One row: the normal work hours used by the risk score."""
    start = models.PositiveSmallIntegerField(default=7)
    end = models.PositiveSmallIntegerField(default=21)

    @classmethod
    def load(cls):
        return cls.objects.get_or_create(pk=1)[0]


class Policy(models.Model):
    """An ABAC rule. Access is allowed only if a matching policy has all its conditions met."""
    name = models.CharField(max_length=100, unique=True)
    description = models.CharField(max_length=255, blank=True)
    enabled = models.BooleanField(default=True)
    # Who and what the policy applies to (an empty list means any)
    roles = models.JSONField(default=list, blank=True)
    levels = models.JSONField(default=list, blank=True)
    # Conditions that must all be true
    require_clearance = models.BooleanField(default=True)
    require_same_department = models.BooleanField(default=False)
    hours_start = models.PositiveSmallIntegerField(null=True, blank=True)
    hours_end = models.PositiveSmallIntegerField(null=True, blank=True)
    allowed_ips = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class AuditLog(models.Model):
    """Each entry stores the hash of the previous entry (a hash chain).
    The application can only add entries, never edit or delete them."""
    timestamp = models.DateTimeField(default=timezone.now)
    user_email = models.CharField(max_length=254, blank=True)
    action = models.CharField(max_length=50)
    target = models.CharField(max_length=255, blank=True)
    result = models.CharField(max_length=20)
    ip_address = models.CharField(max_length=45, blank=True, null=True)
    prev_hash = models.CharField(max_length=64)
    entry_hash = models.CharField(max_length=64)

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise PermissionError("Audit log entries cannot be modified")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError("Audit log entries cannot be deleted")

    def __str__(self):
        return f"#{self.id} {self.action} {self.result}"


class Document(models.Model):
    SENSITIVITY_CHOICES = LEVEL_CHOICES
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    sensitivity = models.CharField(max_length=20, choices=LEVEL_CHOICES, default="internal")
    department = models.CharField(max_length=30, blank=True, choices=DEPARTMENT_CHOICES)
    file = models.FileField(upload_to="documents/")
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT,
                              related_name="documents")
    shared_externally = models.BooleanField(default=False)
    external_expires_at = models.DateTimeField(null=True, blank=True)
    is_trap = models.BooleanField(default=False)  # Ghost Mode trap file, never shown as one
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.title
import secrets
from django.utils import timezone as dj_timezone


def make_share_token():
    return secrets.token_urlsafe(32)


class DocumentShare(models.Model):
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="shares")
    email = models.EmailField()
    allowed_ip = models.GenericIPAddressField()
    permission = models.CharField(max_length=4, choices=[("read", "Read"), ("edit", "Edit")], default="read")
    token = models.CharField(max_length=64, unique=True, default=make_share_token)
    expires_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    def denial_reason(self, user, ip, action="read"):
        if user.email.lower() != self.email.lower():
            return "This link was not shared with you"
        if ip != self.allowed_ip:
            return "Access is not allowed from this IP address"
        if dj_timezone.now() >= self.expires_at:
            return "This link has expired"
        if action == "edit" and self.permission != "edit":
            return "You have read-only access"
        return None
        
class ShareEdit(models.Model):
    share = models.ForeignKey(DocumentShare, on_delete=models.CASCADE, related_name="edits")
    edited_by = models.EmailField()
    edited_at = models.DateTimeField(auto_now_add=True)
    seen = models.BooleanField(default=False)
    

class DeleteRequest(models.Model):
    """A non-admin asks for a document to be deleted. Only an admin can approve it."""
    STATUS_CHOICES = [
        ("pending", "Pending"),
        ("approved", "Approved"),
        ("rejected", "Rejected"),
    ]
    document = models.ForeignKey(Document, null=True, blank=True, on_delete=models.SET_NULL,
                                 related_name="delete_requests")
    document_title = models.CharField(max_length=200)
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True,
                                     on_delete=models.SET_NULL, related_name="delete_requests")
    requester_email = models.CharField(max_length=254)
    reason = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="pending")
    created_at = models.DateTimeField(auto_now_add=True)
    decided_by_email = models.CharField(max_length=254, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["document", "requested_by"],
                                    condition=models.Q(status="pending"),
                                    name="one_pending_delete_request"),
        ]

    def __str__(self):
        return f"{self.document_title} ({self.status})"
