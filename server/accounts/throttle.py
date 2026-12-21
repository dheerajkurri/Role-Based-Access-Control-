from django.core.cache import cache


def _key(request, scope):
    return f"throttle:{scope}:{request.META.get('REMOTE_ADDR', 'unknown')}"


def is_blocked(request, scope, limit):
    return cache.get(_key(request, scope), 0) >= limit


def register_failure(request, scope, window_seconds):
    key = _key(request, scope)
    try:
        cache.incr(key)
    except ValueError:  # key missing or expired: start a new window
        cache.set(key, 1, window_seconds)


def clear_failures(request, scope):
    cache.delete(_key(request, scope))