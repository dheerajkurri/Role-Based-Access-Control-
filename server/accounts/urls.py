from django.urls import path
from django.contrib.auth.views import LogoutView
from django.views.generic import RedirectView

from . import views, api

urlpatterns = [
    path("", RedirectView.as_view(pattern_name="login"), name="home"),
    path("login/", views.RoleLoginView.as_view(), name="login"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("dashboard/admin/", views.admin_dashboard, name="admin_dashboard"),
    path("dashboard/manager/", views.manager_dashboard, name="manager_dashboard"),
    path("dashboard/employee/", views.employee_dashboard, name="employee_dashboard"),
    path("dashboard/auditor/", views.auditor_dashboard, name="auditor_dashboard"),
    path("dashboard/external/", views.external_dashboard, name="external_dashboard"),

    # API used by the React front end
    path("api/csrf/", api.csrf),
    path("api/login/", api.login_api),
    path("api/logout/", api.logout_api),
    path("api/me/", api.me),
]