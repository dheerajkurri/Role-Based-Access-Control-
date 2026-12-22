import ipaddress
import os
import socket

from django.core.wsgi import get_wsgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'rbac_project.settings')

django_app = get_wsgi_application()


def is_this_computer(value):
    try:
        ip = ipaddress.ip_address(value.strip())
    except ValueError:
        return False
    ip = getattr(ip, 'ipv4_mapped', None) or ip
    return ip.is_loopback


def network_ip():
    """This computer's current Wi-Fi or hotspot address. No data is sent."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(('8.8.8.8', 80))
            return s.getsockname()[0]
        except OSError:  # not connected to any network
            return '127.0.0.1'


def application(environ, start_response):
    """When the app is opened with localhost, use this computer's real network IP
    instead of 127.0.0.1. Requests from other devices are left unchanged."""
    visitor = environ.get('HTTP_X_FORWARDED_FOR', '').split(',')[-1]
    if is_this_computer(environ.get('REMOTE_ADDR', '')) \
            and (not visitor or is_this_computer(visitor)):
        environ['REMOTE_ADDR'] = network_ip()
        environ.pop('HTTP_X_FORWARDED_FOR', None)
    return django_app(environ, start_response)