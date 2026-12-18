from django.urls import path

from . import api, audit_api, doc_api

urlpatterns = [
    path("api/csrf/", api.csrf),
    path("api/login/", api.login_api),
    path("api/logout/", api.logout_api),
    path("api/me/", api.me),
    path("api/users/", api.users_api),
    path("api/documents/", doc_api.documents_list_create),
    path("api/documents/<int:doc_id>/download/", doc_api.document_download),
    path("api/audit/", audit_api.audit_list),
    path("api/audit/verify/", audit_api.audit_verify),
    path("api/alerts/", audit_api.alerts_list),
]