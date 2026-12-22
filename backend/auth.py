"""Authentication API routes and authorization helpers."""
import re
import secrets

from flask import Blueprint, current_app, jsonify, request, session
from flask_login import current_user, login_required, login_user, logout_user
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError

from database import db
from models import User

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,40}$")


def json_error(message, status=400, errors=None):
    body = {"ok": False, "message": message}
    if errors:
        body["errors"] = errors
    return jsonify(body), status


@auth_bp.get("/csrf")
def csrf_token():
    token = session.get("csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["csrf_token"] = token
    return jsonify({"ok": True, "csrf_token": token})


@auth_bp.post("/register")
def register():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return json_error("Send registration details as JSON.", 400)

    full_name = str(data.get("full_name", "")).strip()
    username = str(data.get("username", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")
    confirm_password = data.get("confirm_password", "")
    errors = {}
    if not full_name or len(full_name) > 120:
        errors["full_name"] = "Enter your full name (up to 120 characters)."
    if not USERNAME_RE.fullmatch(username):
        errors["username"] = "Use 3–40 letters, numbers, dots, underscores, or hyphens."
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        errors["email"] = "Enter a valid email address."
    if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
        errors["password"] = "Password must be between 8 and 128 characters."
    if password != confirm_password:
        errors["confirm_password"] = "Passwords do not match."
    if errors:
        return json_error("Please correct the highlighted fields.", 422, errors)

    existing = User.query.filter(
        or_(func.lower(User.username) == username.lower(), func.lower(User.email) == email)
    ).first()
    if existing:
        if existing.username.lower() == username.lower():
            errors["username"] = "That username is already in use."
        if existing.email.lower() == email:
            errors["email"] = "That email address is already registered."
        return json_error("An account with those details already exists.", 409, errors)

    user = User(full_name=full_name, username=username, email=email, role="user")
    user.set_password(password)
    db.session.add(user)
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return json_error("An account with that username or email already exists.", 409)
    return jsonify({"ok": True, "message": "Account created. You can now log in.", "user": user.to_dict()}), 201


@auth_bp.post("/login")
def login():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return json_error("Send login details as JSON.", 400)
    identity = str(data.get("identity", "")).strip()
    password = data.get("password", "")
    if not identity or not isinstance(password, str) or not password:
        errors = {}
        if not identity:
            errors["identity"] = "Email or username is required."
        if not isinstance(password, str) or not password:
            errors["password"] = "Password is required."
        return json_error("Enter your email or username and password.", 422, errors)
    user = User.query.filter(
        or_(func.lower(User.username) == identity.lower(), func.lower(User.email) == identity.lower())
    ).first()
    if not user or not user.check_password(password):
        return json_error("Email/username or password is incorrect.", 401)
    if not user.is_active:
        return json_error("This account is disabled. Contact an administrator.", 403)
    login_user(user, remember=False, fresh=True)
    session.permanent = True
    session["csrf_token"] = secrets.token_urlsafe(32)
    destination = "admin-dashboard.html" if user.role == "admin" else "user-dashboard.html"
    return jsonify({"ok": True, "message": "Logged in successfully.", "user": user.to_dict(), "redirect_url": destination})


@auth_bp.post("/logout")
@login_required
def logout():
    logout_user()
    session.clear()
    return jsonify({"ok": True, "message": "Logged out successfully."})


@auth_bp.get("/me")
def me():
    if not current_user.is_authenticated:
        return json_error("Authentication required.", 401)
    return jsonify({"ok": True, "user": current_user.to_dict()})


def admin_required(view):
    from functools import wraps

    @wraps(view)
    @login_required
    def wrapped(*args, **kwargs):
        if current_user.role != "admin":
            return json_error("Administrator access required.", 403)
        return view(*args, **kwargs)
    return wrapped


@auth_bp.before_app_request
def enforce_csrf_for_mutations():
    if request.method not in {"POST", "PUT", "PATCH", "DELETE"} or not request.path.startswith("/api/"):
        return None
    expected = session.get("csrf_token")
    supplied = request.headers.get("X-CSRF-Token", "")
    if not expected or not secrets.compare_digest(expected, supplied):
        return current_app.make_response((jsonify({"ok": False, "message": "CSRF token missing or invalid. Refresh and try again."}), 403))
    return None
