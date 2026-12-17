from django.contrib.auth.views import LoginView
from django.shortcuts import render
from django.urls import reverse

from .decorators import role_required

DASHBOARDS = {
    "admin": "admin_dashboard",
    "manager": "manager_dashboard",
    "employee": "employee_dashboard",
    "auditor": "auditor_dashboard",
    "external": "external_dashboard",
}


class RoleLoginView(LoginView):
    template_name = "accounts/login.html"
    redirect_authenticated_user = True

    def get_success_url(self):
        return self.get_redirect_url() or reverse(DASHBOARDS[self.request.user.role])


def _dashboard(request, title, description):
    return render(request, "accounts/dashboard.html",
                  {"title": title, "description": description})


@role_required("admin")
def admin_dashboard(request):
    return _dashboard(request, "Admin Dashboard",
                      "Manage users, roles, documents, logs and alerts.")


@role_required("manager")
def manager_dashboard(request):
    return _dashboard(request, "Manager Dashboard",
                      "Upload and manage team documents, approve access requests.")


@role_required("employee")
def employee_dashboard(request):
    return _dashboard(request, "Employee Dashboard",
                      "View the documents assigned to you.")


@role_required("auditor")
def auditor_dashboard(request):
    return _dashboard(request, "Auditor Dashboard",
                      "Read-only access to audit logs and alerts.")


@role_required("external")
def external_dashboard(request):
    return _dashboard(request, "External Viewer",
                      "Read-only access to documents shared with you.")