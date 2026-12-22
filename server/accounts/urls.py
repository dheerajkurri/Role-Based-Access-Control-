from django.urls import path

from . import api, audit_api, banner, delete_api, doc_api, duress, edit_api, ghost, mfa_api, policy_api, risk, share_api

urlpatterns = [
    # Login and account
    path("api/csrf/", api.csrf),
    path("api/login/", api.login_api),
    path("api/login/totp/", mfa_api.login_totp),
    path("api/logout/", api.logout_api),
    path("api/me/", api.me),

    # Duress Mode: set the safety password
    path("api/safety-password/", duress.safety_password),

    # Ghost Mode: trap files and trapped accounts
    path("api/ghost/", ghost.ghost_overview),
    path("api/ghost/<int:user_id>/release/", ghost.ghost_release),

    # Ghost Mode: risk score of each login, work hours and fake accounts
    path("api/ghost/logins/<int:risk_id>/move/", risk.login_decide, {"choice": "move"}),
    path("api/ghost/logins/<int:risk_id>/safe/", risk.login_decide, {"choice": "safe"}),
    path("api/ghost/hours/", risk.work_hours),
    path("api/ghost/accounts/", risk.decoy_create),
    path("api/ghost/accounts/<int:user_id>/", risk.decoy_delete),

    # Users
    path("api/users/", api.users_api),
    path("api/users/<int:user_id>/reset-2fa/", mfa_api.reset_user_2fa),

    # Two-factor authentication
    path("api/2fa/setup/", mfa_api.twofa_setup),
    path("api/2fa/enable/", mfa_api.twofa_enable),
    path("api/2fa/disable/", mfa_api.twofa_disable),
    path("api/2fa/recovery-codes/", mfa_api.twofa_new_codes),

    # Policies
    path("api/policies/", policy_api.policies_collection),
    path("api/policies/seed/", policy_api.policies_seed),
    path("api/policies/<int:policy_id>/", policy_api.policy_detail),

    # Documents
    path("api/documents/", doc_api.documents_list_create),
    path("api/documents/<int:doc_id>/download/", doc_api.document_download),
    path("api/documents/<int:doc_id>/update/", edit_api.document_update),

    # Delete, with admin approval
    path("api/documents/<int:doc_id>/", delete_api.document_delete),
    path("api/documents/<int:doc_id>/delete-request/", delete_api.request_delete),
    path("api/delete-requests/", delete_api.delete_requests),
    path("api/delete-requests/<int:request_id>/approve/", delete_api.approve_delete),
    path("api/delete-requests/<int:request_id>/reject/", delete_api.reject_delete),

    # Share links
    path("api/shares/", share_api.shares),
    path("api/shares/<str:token>/", share_api.share_detail),
    path("api/shares/<str:token>/file/", share_api.share_file),
    path("api/shares/<str:token>/update/", share_api.share_update),

    # Audit log and alerts
    path("api/audit/", audit_api.audit_list),
    path("api/audit/verify/", audit_api.audit_verify),
    path("api/alerts/", audit_api.alerts_list),
    path("api/warnings/", banner.warnings),
]
