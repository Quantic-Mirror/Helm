"""Send a Dhammapada verse or a Quote of the Day into LeafWiki.

Verses go to "Favorite Verses"; quotes go to Thoughts > Quotes.

Server-to-server only (helm container -> leafwiki container over the
internal docker network), so it talks plain HTTP directly to LeafWiki's
own API -- no browser involved, so none of the TLS/cookie-rewriting that
helm_tls_proxy.py does for the iframed Wiki tab applies here.

Auth: LeafWiki has no API-key feature enabled (it's gated behind an
"experimental" LEAFWIKI_ENABLE_API_KEY_MANAGEMENT flag we didn't want to
turn on just for this). Instead we log in as the admin user with
LEAFWIKI_ADMIN_PASSWORD (same credential LeafWiki itself was seeded with)
and reuse the session cookie + CSRF double-submit token for the two
follow-up calls. One extra round trip per click; fine for an
occasionally-clicked button.

Page: a single page at path "favorite-verses" is created on first use via
POST /api/pages/ensure (idempotent -- returns the existing page if already
there) and every subsequent verse is appended to its content.
"""

import json
import os
import urllib.error
import urllib.request
import http.cookiejar
from datetime import datetime, timezone

LEAFWIKI_INTERNAL_URL = os.environ.get("LEAFWIKI_INTERNAL_URL", "http://leafwiki:8080")
LEAFWIKI_ADMIN_USER = os.environ.get("LEAFWIKI_ADMIN_USER", "admin")

FAVORITES_PATH = "favorite-verses"
FAVORITES_TITLE = "Favorite Verses"
QUOTES_PATH = "thoughts/quotes"
QUOTES_TITLE = "Quotes"


class LeafWikiError(Exception):
    pass


def _opener():
    cj = http.cookiejar.CookieJar()
    return cj, urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))


def _request(opener, method, path, body=None, csrf=None, timeout=10):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(LEAFWIKI_INTERNAL_URL + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if csrf:
        req.add_header("X-CSRF-Token", csrf)
    try:
        resp = opener.open(req, timeout=timeout)
        raw = resp.read()
        return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, (json.loads(raw) if raw else {})
        except Exception:
            return e.code, {"error": raw.decode(errors="replace")}
    except urllib.error.URLError as e:
        raise LeafWikiError(f"cannot reach LeafWiki at {LEAFWIKI_INTERNAL_URL}: {e}")


def _login(opener, cj):
    password = os.environ.get("LEAFWIKI_ADMIN_PASSWORD", "")
    if not password:
        raise LeafWikiError("LEAFWIKI_ADMIN_PASSWORD is not set")
    status, body = _request(opener, "POST", "/api/auth/login",
                             {"identifier": LEAFWIKI_ADMIN_USER, "password": password})
    if status != 200:
        raise LeafWikiError(f"LeafWiki login failed ({status}): {body.get('error') or body}")
    csrf = None
    for c in cj:
        if "csrf" in c.name:
            csrf = c.value
            break
    if not csrf:
        raise LeafWikiError("LeafWiki login did not return a CSRF cookie")
    return csrf


def format_entry(text, citation, chapter, url, translator):
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    cite_link = f"[{citation}]({url})" if url else citation
    return (
        f"\n\n---\n\n> {text}\n>\n"
        f"> — {cite_link}, *{chapter}*, trans. {translator} (SuttaCentral, CC0)\n"
        f"> <sub>sent {ts}</sub>"
    )


def _append_to_page(path, title, entry, skip_if=None):
    """Append entry to the page at path. Returns (ok, message).

    skip_if: if this string is already on the page, write nothing.
    """
    cj, opener = _opener()
    try:
        csrf = _login(opener, cj)

        status, page = _request(opener, "POST", "/api/pages/ensure",
                                  {"path": path, "title": title},
                                  csrf=csrf)
        if status != 200 or "id" not in page:
            return False, f"could not create/find wiki page ({status}): {page.get('error') or page}"

        content = page.get("content") or ""
        if skip_if and skip_if in content:
            return True, f"Already in \"{title}\" in the wiki."

        status, updated = _request(opener, "PUT", f"/api/pages/{page['id']}", {
            "version": page.get("version"),
            "title": page.get("title", title),
            "slug": page.get("slug"),
            "content": content + entry,
        }, csrf=csrf)
        if status != 200:
            return False, f"could not update wiki page ({status}): {updated.get('error') or updated}"
        return True, f"Added to \"{title}\" in the wiki."
    except LeafWikiError as e:
        return False, str(e)
    except Exception as e:
        return False, f"unexpected error: {e}"


def send_verse(text, citation, chapter, url, translator):
    """Append one verse to the Favorite Verses page. Returns (ok, message)."""
    if not text or not citation:
        return False, "verse text/citation missing"
    entry = format_entry(text, citation, chapter, url, translator)
    return _append_to_page(FAVORITES_PATH, FAVORITES_TITLE, entry)


def send_quote(text, author):
    """Append one quote to Thoughts > Quotes, once. Returns (ok, message)."""
    text = " ".join((text or "").split())
    author = " ".join((author or "").split()) or "Unknown"
    if not text:
        return False, "quote text missing"
    quoted = f"\u201c{text}\u201d"
    return _append_to_page(QUOTES_PATH, QUOTES_TITLE,
                           f"\n\n{quoted}\n\u2014 {author}", skip_if=quoted)
