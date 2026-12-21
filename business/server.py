# SPDX-License-Identifier: AGPL-3.0-only
"""Loopback-only ARTEX Business pilot. No scanner or target-network access."""
import argparse
import getpass
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
DB_DEFAULT = Path.home() / ".local/share/artex-business/portal.sqlite3"
LIMIT = 350_000
COOKIE = "artex_session"
PLANS = {"review": "Basic security review — €99", "audit": "Security audit — €299", "monitor": "Monitoring enquiry — €149/month"}
LEVELS = {"critical", "high", "medium", "low", "other"}
PROGRESS = {"Open", "In progress", "Completed (not retested)"}
PBKDF2_ITERATIONS = 600_000

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, organization TEXT NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('customer','analyst'))
);
CREATE TABLE IF NOT EXISTS sessions(
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS requests(
 id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES users(id),
 organization TEXT NOT NULL, scope TEXT NOT NULL, plan TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','approved','declined','withdrawn','reported')),
 created INTEGER NOT NULL, reviewed INTEGER, reviewer_id TEXT REFERENCES users(id),
 authorization_ref TEXT, report TEXT, published INTEGER
);
CREATE INDEX IF NOT EXISTS requests_customer_idx ON requests(customer_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires);
"""

class ApiError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message

def require(condition, status, message):
    if not condition:
        raise ApiError(status, message)

def text(value, name, size, optional=False):
    require(isinstance(value, str), 400, f"{name} must be text.")
    value = value.strip()
    require((optional or bool(value)) and len(value) <= size and "\x00" not in value, 400, f"Invalid {name}.")
    return value

def email(value):
    value = text(value, "email", 254).lower()
    require(bool(re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value)), 400, "Enter a valid email address.")
    return value

def password(value):
    require(isinstance(value, str) and 12 <= len(value) <= 128, 400, "Password must contain 12–128 characters.")
    return value

def hash_password(value, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", value.encode(), bytes.fromhex(salt), PBKDF2_ITERATIONS).hex()
    return salt + ":" + digest

def matches(value, stored):
    return hmac.compare_digest(hash_password(value, stored.split(":")[0]), stored)

def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()

def init_db(path):
    path = Path(path).expanduser().resolve()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    old_umask = os.umask(0o077)
    try:
        with sqlite3.connect(path) as db:
            db.executescript(SCHEMA)
        path.chmod(0o600)
    finally:
        os.umask(old_umask)
    return path

@contextmanager
def tx(path):
    db = sqlite3.connect(path, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        with db:
            yield db
    finally:
        db.close()

def create_user(db, address, org, secret, role="customer"):
    identifier = secrets.token_hex(16)
    try:
        db.execute("INSERT INTO users VALUES(?,?,?,?,?)",
                   (identifier, email(address), text(org, "organization", 120), hash_password(password(secret)), role))
    except sqlite3.IntegrityError:
        raise ApiError(409, "Account could not be created. Try signing in instead.")
    return identifier

def public_user(row):
    return {"email": row["email"], "organization": row["organization"], "role": row["role"]}

def public_request(row, analyst=False):
    record = {k: row[k] for k in ("id", "organization", "scope", "plan", "status", "created", "reviewed", "published")}
    record["report"] = json.loads(row["report"]) if row["report"] and row["status"] == "reported" else None
    if analyst:
        record["authorization_ref"] = row["authorization_ref"]
    return record

def validate_report(value, row):
    require(isinstance(value, dict) and value.get("sample") is False, 400, "Use a real, reviewed action plan, not demonstration data.")
    require(value.get("client") == row["organization"] and value.get("scope") == row["scope"], 400, "The report client and scope must match the approved request exactly.")
    entries = value.get("entries")
    require(isinstance(entries, list) and 1 <= len(entries) <= 100, 400, "Report must contain 1–100 reviewed actions.")
    clean = []
    for item in entries:
        require(isinstance(item, dict) and set(item) == {"title","severity","action","owner","progress"},
                400, "Import an ARTEX customer-safe review package, not raw findings.")
        require(isinstance(item.get("severity"), str) and isinstance(item.get("progress"), str) and item["severity"] in LEVELS and item["progress"] in PROGRESS, 400, "Invalid report severity or progress.")
        clean.append({"title": text(item["title"], "title", 240),
                      "severity": item["severity"], "action": text(item["action"], "action", 1500),
                      "owner": text(item["owner"], "owner", 120, True), "progress": item["progress"]})
    return {"client": row["organization"], "scope": row["scope"], "preparedAt": int(time.time()), "entries": clean}

class PortalServer(ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self, address, db_path):
        super().__init__(address, Handler)
        self.db_path = db_path
        self.attempts = {}
        self.rate_lock = threading.Lock()
        port = self.server_address[1]
        self.hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        self.origins = {"http://" + host for host in self.hosts}
        self.dummy_hash = hash_password(secrets.token_hex(20))

    def throttle(self, key, maximum, period=300):
        with self.rate_lock:
            now = time.monotonic()
            self.attempts = {k: v for k, v in self.attempts.items() if now - v[0] < period}
            start, count = self.attempts.get(key, (now, 0))
            require(count < maximum, 429, "Too many attempts. Try again later.")
            self.attempts[key] = (start, count + 1)

ASSETS = {"/": ("portal.html", "text/html"), "/portal.html": ("portal.html", "text/html"),
          "/portal.mjs": ("portal.mjs", "text/javascript"), "/portal.css": ("portal.css", "text/css"),
          "/index.html": ("index.html", "text/html"), "/app.mjs": ("app.mjs", "text/javascript"),
          "/model.mjs": ("model.mjs", "text/javascript"), "/styles.css": ("styles.css", "text/css")}

class Handler(BaseHTTPRequestHandler):
    server_version = "ARTEX-Business"
    def log_message(self, *_):
        pass  # Do not log client content, URLs, or cookies.

    def respond(self, status, data, content_type="application/json; charset=utf-8", cookie=None):
        payload = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(payload)

    def session_token(self):
        try:
            jar = SimpleCookie(self.headers.get("Cookie", ""))
            value = jar[COOKIE].value if COOKIE in jar else ""
            return value if re.fullmatch(r"[A-Za-z0-9_-]{40,100}", value) else ""
        except Exception:
            return ""

    def user(self, db, optional=False):
        token = self.session_token()
        row = db.execute("SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires>?",
                         (token_hash(token), int(time.time()))).fetchone()
        require(optional or row is not None, 401, "Sign in first.")
        return row

    def login(self, db, user_id):
        token = secrets.token_urlsafe(32)
        db.execute("DELETE FROM sessions WHERE expires<=? OR token_hash=?", (int(time.time()), token_hash(self.session_token())))
        db.execute("INSERT INTO sessions VALUES(?,?,?)", (token_hash(token), user_id, int(time.time()) + 28800))
        return f"{COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800"

    def body(self):
        require(self.headers.get("Content-Type", "").split(";")[0].strip().lower() == "application/json", 415, "JSON required.")
        require(self.headers.get("X-Artex-Request") == "1", 403, "Missing request protection.")
        origin = self.headers.get("Origin")
        require(origin is None or origin in self.server.origins, 403, "Origin not allowed.")
        require(self.headers.get("Sec-Fetch-Site") not in ("cross-site", "same-site"), 403, "Cross-origin request denied.")
        try:
            size = int(self.headers.get("Content-Length", "-1"))
            require(0 < size <= LIMIT and not self.headers.get("Transfer-Encoding"), 413, "Invalid request size.")
            value = json.loads(self.rfile.read(size))
            require(isinstance(value, dict), 400, "JSON object required.")
            return value
        except (ValueError, UnicodeError):
            raise ApiError(400, "Invalid JSON.")

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def dispatch(self, method):
        self.connection.settimeout(15)
        try:
            require(self.headers.get("Host") in self.server.hosts, 403, "Host not allowed. Use the loopback URL.")
            url = urlsplit(self.path)
            require(not url.query and not url.fragment and not url.netloc, 400, "Invalid request path.")
            path = url.path
            if method == "GET" and path in ASSETS:
                name, mime = ASSETS[path]
                self.respond(200, (ROOT/name).read_bytes(), mime + "; charset=utf-8")
                return
            data = self.body() if method == "POST" else {}
            with tx(self.server.db_path) as db:
                result, status, cookie = self.route(method, path, data, db)
            self.respond(status, result, cookie=cookie)
        except ApiError as exc:
            self.respond(exc.status, {"error": exc.message})
        except (TimeoutError, BrokenPipeError, ConnectionResetError):
            return
        except Exception:
            self.respond(500, {"error": "Request failed. Please try again."})

    def route(self, method, path, data, db):
        if method == "POST" and path == "/api/register":
            self.server.throttle("register:"+self.client_address[0], 8)
            user_id = create_user(db, data.get("email"), data.get("organization"), data.get("password"))
            row = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
            return public_user(row), 201, self.login(db, user_id)
        if method == "POST" and path == "/api/login":
            self.server.throttle("login:"+self.client_address[0], 15)
            address, secret = email(data.get("email")), password(data.get("password"))
            row = db.execute("SELECT * FROM users WHERE email=?", (address,)).fetchone()
            good = matches(secret, row["password_hash"] if row else self.server.dummy_hash)
            require(row is not None and good, 401, "Invalid email or password.")
            return public_user(row), 200, self.login(db, row["id"])
        if method == "GET" and path == "/api/session":
            row = self.user(db, optional=True)
            return {"user": public_user(row) if row else None, "plans": PLANS}, 200, None
        if method == "POST" and path == "/api/logout":
            db.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash(self.session_token()),))
            return {"ok": True}, 200, f"{COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
        row = self.user(db)
        analyst = row["role"] == "analyst"
        if method == "GET" and path == "/api/requests":
            sql = "SELECT * FROM requests" if analyst else "SELECT * FROM requests WHERE customer_id=?"
            rows = db.execute(sql + " ORDER BY created DESC, id DESC", () if analyst else (row["id"],)).fetchall()
            return {"requests": [public_request(x, analyst) for x in rows]}, 200, None
        if method == "POST" and path == "/api/requests":
            require(not analyst, 403, "Only customer accounts can submit enquiries.")
            require(data.get("attested") is True, 400, "Confirm authority to request the assessment.")
            scope = text(data.get("scope"), "scope", 500)
            plan = data.get("plan")
            require(isinstance(plan, str) and plan in PLANS, 400, "Choose a service.")
            count = db.execute("SELECT COUNT(*) FROM requests WHERE customer_id=? AND status IN ('pending','approved')", (row["id"],)).fetchone()[0]
            require(count < 20, 409, "Too many active enquiries.")
            ident = secrets.token_hex(16)
            db.execute("INSERT INTO requests(id,customer_id,organization,scope,plan,status,created) VALUES(?,?,?,?,?,'pending',?)",
                       (ident, row["id"],row["organization"],scope,plan,int(time.time())))
            return {"id": ident}, 201, None
        match = re.fullmatch(r"/api/requests/([0-9a-f]{32})/(review|publish|withdraw)", path)
        require(method == "POST" and match is not None, 404, "Not found.")
        ident, action = match.groups()
        request = db.execute("SELECT * FROM requests WHERE id=?", (ident,)).fetchone()
        require(request is not None and (analyst or request["customer_id"] == row["id"]), 404, "Not found.")
        now = int(time.time())
        if action == "withdraw":
            require(not analyst and request["status"] in ("pending","approved"), 409, "Only the customer may withdraw an active enquiry.")
            cur = db.execute("UPDATE requests SET status='withdrawn' WHERE id=? AND status IN ('pending','approved')", (ident,))
        elif action == "review":
            require(analyst, 403, "Analyst access required.")
            require(request["status"] == "pending", 409, "Enquiry is no longer pending.")
            decision = data.get("decision")
            require(decision in ("approved","declined"), 400, "Invalid decision.")
            reference = None
            if decision == "approved":
                require(data.get("verified") is True, 400, "Independently verify written authorization before approving.")
                reference = text(data.get("reference"), "authorization reference", 300)
            cur = db.execute("UPDATE requests SET status=?, reviewed=?, reviewer_id=?, authorization_ref=? WHERE id=? AND status='pending'",
                             (decision,now,row["id"],reference,ident))
        else:
            require(analyst, 403, "Analyst access required.")
            require(request["status"] == "approved" and request["authorization_ref"], 409, "Verified authorization required before sharing a report.")
            require(data.get("redacted") is True, 400, "Manually review and redact the report first.")
            report = validate_report(data.get("report"), request)
            cur = db.execute("UPDATE requests SET status='reported', report=?, published=? WHERE id=? AND status='approved'",
                             (json.dumps(report, ensure_ascii=False),now,ident))
        require(cur.rowcount == 1, 409, "Request changed. Refresh and try again.")
        return {"ok": True}, 200, None

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DB_DEFAULT)
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--create-analyst", metavar="EMAIL")
    args = parser.parse_args()
    db_path = init_db(args.db)
    if args.create_analyst:
        secret = getpass.getpass("Analyst password (12+ characters): ")
        require(secret == getpass.getpass("Confirm password: "), 400, "Passwords do not match.")
        with tx(db_path) as db:
            create_user(db,args.create_analyst,"ARTEX Business",secret,"analyst")
        print("Analyst account created.")
        return
    # Intentionally bind only to loopback; production publication requires a different deployment review.
    with PortalServer(("127.0.0.1",args.port), db_path) as server:
        print(f"ARTEX Business pilot: http://127.0.0.1:{server.server_address[1]}", flush=True)
        server.serve_forever()

if __name__ == "__main__":
    try:
        main()
    except ApiError as exc:
        raise SystemExit(exc.message)
