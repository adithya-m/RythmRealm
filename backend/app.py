"""RythmRealm Flask application and CLI setup commands."""
import getpass
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import click
from datetime import datetime, timezone

from flask import Flask, abort, jsonify, redirect, request, send_from_directory
from flask_login import LoginManager, current_user, login_required
from sqlalchemy import func, inspect, or_, text

from auth import admin_required, auth_bp
from config import BASE_DIR, Config
from database import db
from models import Category, LearningProgress, User, Video

DIFFICULTY_LEVELS = {"Beginner", "Intermediate", "Advanced"}


def extract_youtube_id(value):
    """Return a valid 11-character ID from supported YouTube URL formats."""
    try:
        parsed = urlsplit(str(value).strip())
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"}:
        return None
    host = (parsed.hostname or "").lower()
    allowed = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"}
    if host not in allowed:
        return None
    candidate = ""
    if host.endswith("youtu.be"):
        candidate = parsed.path.strip("/").split("/")[0]
    elif parsed.path == "/watch":
        candidate = parse_qs(parsed.query).get("v", [""])[0]
    else:
        match = re.match(r"^/(?:embed|shorts|live)/([^/?#]+)", parsed.path)
        if match:
            candidate = match.group(1)
    return candidate if re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate) else None


def create_app(test_config=None):
    frontend_dir = BASE_DIR / "frontend"
    instance_dir = BASE_DIR / "instance"
    instance_dir.mkdir(parents=True, exist_ok=True)
    app = Flask(__name__, static_folder=str(frontend_dir), static_url_path="")
    app.config.from_object(Config)
    if test_config:
        app.config.update(test_config)
    if not app.config.get("SECRET_KEY"):
        if app.testing:
            app.config["SECRET_KEY"] = "test-only-secret-key"
        else:
            raise RuntimeError("Set RHYTHMREALM_SECRET_KEY to a long, random secret before starting Flask.")

    db.init_app(app)
    login_manager = LoginManager()
    login_manager.session_protection = "strong"
    login_manager.init_app(app)
    app.extensions["login_manager"] = login_manager

    # create_all does not add columns to an existing SQLite database. Keep this
    # small migration here so Phase 2 databases gain the category thumbnail field.
    with app.app_context():
        db.create_all()
        category_columns = {column["name"] for column in inspect(db.engine).get_columns("categories")}
        if "thumbnail_url" not in category_columns:
            db.session.execute(text("ALTER TABLE categories ADD COLUMN thumbnail_url VARCHAR(500) NOT NULL DEFAULT ''"))
            db.session.commit()

    @login_manager.user_loader
    def load_user(user_id):
        try:
            return db.session.get(User, int(user_id))
        except (TypeError, ValueError):
            return None

    @login_manager.unauthorized_handler
    def unauthorized():
        return jsonify({"ok": False, "message": "Authentication required."}), 401

    @app.before_request
    def protect_frontend_pages():
        page = request.path.lstrip("/")
        if page not in {"admin-dashboard.html", "user-dashboard.html", "video-player.html"}:
            return None
        if not current_user.is_authenticated:
            return redirect("/login.html")
        if page == "admin-dashboard.html" and current_user.role != "admin":
            abort(403)
        return None

    app.register_blueprint(auth_bp)

    @app.get("/")
    def home():
        return send_from_directory(frontend_dir, "index.html")

    @app.get("/api/health")
    def health():
        return jsonify({"ok": True, "service": "RythmRealm API"})

    def serialize_category(category, lesson_count=0):
        return {
            "id": category.id,
            "name": category.name,
            "main_category": category.main_category,
            "description": category.description or "",
            "thumbnail_url": category.thumbnail_url or "",
            "lesson_count": int(lesson_count or 0),
        }

    def serialize_video(video):
        return {
            "id": video.id,
            "title": video.title,
            "description": video.description or "",
            "youtube_url": video.youtube_url,
            "youtube_video_id": video.youtube_video_id,
            "thumbnail_url": video.thumbnail_url or (
                f"https://img.youtube.com/vi/{video.youtube_video_id}/hqdefault.jpg" if video.youtube_video_id else ""
            ),
            "instructor_name": video.instructor_name,
            "difficulty_level": video.difficulty_level,
            "category_id": video.category_id,
            "category_name": video.category.name,
            "main_category": video.category.main_category,
            "created_at": video.created_at.isoformat() if video.created_at else None,
        }

    def serialize_progress(progress):
        item = serialize_video(progress.video)
        item.update({
            "is_completed": bool(progress.is_completed),
            "last_watched_at": progress.last_watched_at.isoformat() if progress.last_watched_at else None,
            "completed_at": progress.completed_at.isoformat() if progress.completed_at else None,
        })
        return item

    @app.get("/api/categories")
    @login_required
    def list_categories():
        main_category = request.args.get("main_category", "").strip()
        query = Category.query
        if main_category:
            query = query.filter(func.lower(Category.main_category) == main_category.lower())
        rows = query.outerjoin(Video, (Video.category_id == Category.id) & (Video.is_published.is_(True))) \
            .with_entities(Category, func.count(Video.id).label("lesson_count")) \
            .group_by(Category.id).order_by(Category.main_category, Category.name).all()
        return jsonify({"ok": True, "categories": [serialize_category(category, count) for category, count in rows]})

    @app.get("/api/categories/<int:category_id>/videos")
    @login_required
    def category_videos(category_id):
        category = db.session.get(Category, category_id)
        if not category:
            return jsonify({"ok": False, "message": "Category not found.", "videos": []}), 404
        videos = Video.query.filter_by(category_id=category.id, is_published=True).order_by(Video.created_at.desc(), Video.id.desc()).all()
        return jsonify({
            "ok": True,
            "category": serialize_category(category, len(videos)),
            "videos": [serialize_video(video) for video in videos],
        })

    @app.get("/api/videos/<int:video_id>")
    @login_required
    def video_detail(video_id):
        video = Video.query.filter_by(id=video_id, is_published=True).first()
        if not video:
            return jsonify({"ok": False, "message": "Published lesson not found."}), 404
        progress = LearningProgress.query.filter_by(user_id=current_user.id, video_id=video.id).first()
        result = serialize_video(video)
        result["is_completed"] = bool(progress and progress.is_completed)
        return jsonify({"ok": True, "video": result})

    @app.get("/api/search")
    @login_required
    def search_videos():
        term = request.args.get("q", "").strip()[:120]
        main_category = request.args.get("main_category", "").strip()[:80]
        category_id = request.args.get("category_id", type=int)
        difficulty = request.args.get("difficulty", "").strip()
        query = Video.query.join(Category).filter(Video.is_published.is_(True))
        if term:
            pattern = f"%{term}%"
            query = query.filter(or_(Video.title.ilike(pattern), Video.instructor_name.ilike(pattern), Category.name.ilike(pattern), Category.main_category.ilike(pattern)))
        if main_category:
            query = query.filter(func.lower(Category.main_category) == main_category.lower())
        if category_id:
            query = query.filter(Video.category_id == category_id)
        if difficulty:
            if difficulty not in DIFFICULTY_LEVELS:
                return jsonify({"ok": False, "message": "Choose a valid difficulty level."}), 422
            query = query.filter(Video.difficulty_level == difficulty)
        videos = query.order_by(Video.created_at.desc(), Video.id.desc()).limit(100).all()
        return jsonify({"ok": True, "videos": [serialize_video(video) for video in videos], "count": len(videos)})

    @app.get("/api/learning/recent")
    @login_required
    def learning_recent():
        progress = LearningProgress.query.join(Video).filter(
            LearningProgress.user_id == current_user.id, Video.is_published.is_(True)
        ).order_by(LearningProgress.last_watched_at.desc(), LearningProgress.id.desc()).limit(50).all()
        return jsonify({"ok": True, "videos": [serialize_progress(item) for item in progress]})

    @app.get("/api/learning/progress")
    @login_required
    def learning_progress():
        total = Video.query.filter_by(is_published=True).count()
        completed_rows = LearningProgress.query.join(Video).filter(
            LearningProgress.user_id == current_user.id, LearningProgress.is_completed.is_(True), Video.is_published.is_(True)
        ).order_by(LearningProgress.completed_at.desc(), LearningProgress.id.desc()).all()
        completed = len(completed_rows)
        completed_ids = [item.video_id for item in completed_rows]
        pending_videos = Video.query.filter(Video.is_published.is_(True), Video.id.notin_(completed_ids)) \
            .order_by(Video.created_at.desc(), Video.id.desc()).limit(100).all()
        pending_items = []
        for video in pending_videos:
            item = serialize_video(video)
            item["is_completed"] = False
            pending_items.append(item)
        return jsonify({"ok": True, "stats": {"total_lessons": total, "completed_lessons": completed,
            "pending_lessons": max(0, total - completed), "completion_percentage": round(completed / total * 100) if total else 0},
            "completed": [serialize_progress(item) for item in completed_rows],
            "pending": pending_items})

    @app.post("/api/learning/complete")
    @login_required
    def learning_complete():
        data = request.get_json(silent=True) or {}
        video_id = data.get("video_id")
        if not isinstance(video_id, int) or isinstance(video_id, bool):
            return jsonify({"ok": False, "message": "A valid video_id is required."}), 422
        video = Video.query.filter_by(id=video_id, is_published=True).first()
        if not video:
            return jsonify({"ok": False, "message": "Published lesson not found."}), 404
        now = datetime.now(timezone.utc)
        progress = LearningProgress.query.filter_by(user_id=current_user.id, video_id=video.id).first()
        if not progress:
            progress = LearningProgress(user_id=current_user.id, video_id=video.id)
            db.session.add(progress)
        progress.is_completed = True
        progress.completed_at = progress.completed_at or now
        progress.last_watched_at = now
        db.session.commit()
        return jsonify({"ok": True, "message": "Lesson marked complete."})

    @app.get("/api/profile")
    @login_required
    def get_profile():
        return jsonify({"ok": True, "user": current_user.to_dict()})

    @app.put("/api/profile")
    @login_required
    def update_profile():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"ok": False, "message": "Send profile details as JSON."}), 400
        full_name = str(data.get("full_name", "")).strip()
        username = str(data.get("username", "")).strip()
        email = str(data.get("email", "")).strip().lower()
        errors = {}
        if not full_name or len(full_name) > 120:
            errors["full_name"] = "Enter your full name (up to 120 characters)."
        if not re.fullmatch(r"[A-Za-z0-9_.-]{3,40}", username):
            errors["username"] = "Use 3–40 letters, numbers, dots, underscores, or hyphens."
        if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            errors["email"] = "Enter a valid email address."
        if User.query.filter(func.lower(User.username) == username.lower(), User.id != current_user.id).first():
            errors["username"] = "That username is already in use."
        if User.query.filter(func.lower(User.email) == email.lower(), User.id != current_user.id).first():
            errors["email"] = "That email is already in use."
        if errors:
            return jsonify({"ok": False, "message": "Please correct the profile details.", "errors": errors}), 422
        current_user.full_name, current_user.username, current_user.email = full_name, username, email
        db.session.commit()
        return jsonify({"ok": True, "message": "Profile updated.", "user": current_user.to_dict()})

    @app.get("/api/dashboard")
    @login_required
    def dashboard_data():
        published_total = Video.query.filter_by(is_published=True).count()
        completed = LearningProgress.query.join(Video).filter(
            LearningProgress.user_id == current_user.id,
            LearningProgress.is_completed.is_(True),
            Video.is_published.is_(True),
        ).count()
        recent_progress = LearningProgress.query.join(Video).filter(
            LearningProgress.user_id == current_user.id,
            Video.is_published.is_(True),
        ).order_by(LearningProgress.last_watched_at.desc(), LearningProgress.id.desc()).limit(5).all()
        continue_progress = LearningProgress.query.join(Video).filter(
            LearningProgress.user_id == current_user.id,
            LearningProgress.is_completed.is_(False),
            Video.is_published.is_(True),
        ).order_by(LearningProgress.last_watched_at.desc(), LearningProgress.id.desc()).limit(5).all()
        recent_videos = Video.query.filter_by(is_published=True).order_by(Video.created_at.desc(), Video.id.desc()).limit(6).all()
        category_rows = Category.query.outerjoin(Video, (Video.category_id == Category.id) & (Video.is_published.is_(True))) \
            .with_entities(Category, func.count(Video.id).label("lesson_count")) \
            .group_by(Category.id).order_by(Category.main_category, Category.name).all()
        def progress_item(progress):
            item = serialize_video(progress.video)
            item.update({
                "is_completed": progress.is_completed,
                "last_watched_at": progress.last_watched_at.isoformat() if progress.last_watched_at else None,
                "completed_at": progress.completed_at.isoformat() if progress.completed_at else None,
            })
            return item
        return jsonify({
            "ok": True,
            "user": current_user.to_dict(),
            "stats": {"total_lessons": published_total, "lessons_completed": completed,
                "lessons_pending": max(0, published_total - completed),
                "completion_percentage": round(completed / published_total * 100) if published_total else 0},
            "categories": [serialize_category(category, count) for category, count in category_rows],
            "recently_watched": [progress_item(progress) for progress in recent_progress],
            "continue_learning": [progress_item(progress) for progress in continue_progress],
            "recently_added": [serialize_video(video) for video in recent_videos],
        })

    @app.post("/api/progress/<int:video_id>/watch")
    @login_required
    def record_video_watch(video_id):
        video = Video.query.filter_by(id=video_id, is_published=True).first()
        if not video:
            return jsonify({"ok": False, "message": "Published lesson not found."}), 404
        progress = LearningProgress.query.filter_by(user_id=current_user.id, video_id=video.id).first()
        if not progress:
            progress = LearningProgress(user_id=current_user.id, video_id=video.id)
            db.session.add(progress)
        progress.last_watched_at = datetime.now(timezone.utc)
        db.session.commit()
        return jsonify({"ok": True, "message": "Learning progress saved."})

    @app.post("/api/progress/<int:video_id>/complete")
    @login_required
    def complete_video(video_id):
        video = Video.query.filter_by(id=video_id, is_published=True).first()
        if not video:
            return jsonify({"ok": False, "message": "Published lesson not found."}), 404
        progress = LearningProgress.query.filter_by(user_id=current_user.id, video_id=video.id).first()
        now = datetime.now(timezone.utc)
        if not progress:
            progress = LearningProgress(user_id=current_user.id, video_id=video.id, last_watched_at=now)
            db.session.add(progress)
        progress.is_completed = True
        progress.completed_at = progress.completed_at or now
        progress.last_watched_at = now
        db.session.commit()
        return jsonify({"ok": True, "message": "Lesson marked complete."})

    @app.get("/api/admin/overview")
    @admin_required
    def admin_overview():
        return jsonify({"ok": True, "message": "Administrator access granted."})

    def admin_json_error(message, status=400, errors=None):
        body = {"ok": False, "message": message}
        if errors:
            body["errors"] = errors
        return jsonify(body), status

    def admin_video_payload(data, existing=None):
        errors = {}
        source = data if isinstance(data, dict) else {}
        title = str(source.get("title", existing.title if existing else "")).strip()
        description = str(source.get("description", existing.description if existing else "")).strip()
        url = str(source.get("youtube_url", existing.youtube_url if existing else "")).strip()
        instructor = str(source.get("instructor_name", existing.instructor_name if existing else "")).strip()
        difficulty = str(source.get("difficulty_level", existing.difficulty_level if existing else "Beginner")).strip()
        thumbnail = str(source.get("thumbnail_url", existing.thumbnail_url if existing else "")).strip()
        category_id = source.get("category_id", existing.category_id if existing else None)
        is_published = source.get("is_published", existing.is_published if existing else False)
        youtube_id = extract_youtube_id(url)
        if not title or len(title) > 180:
            errors["title"] = "Enter a title of up to 180 characters."
        if len(description) > 10000:
            errors["description"] = "Description must be 10,000 characters or fewer."
        if not youtube_id:
            errors["youtube_url"] = "Enter a valid YouTube watch, short, embed, or live URL."
        if not instructor or len(instructor) > 120:
            errors["instructor_name"] = "Enter an instructor name of up to 120 characters."
        if difficulty not in DIFFICULTY_LEVELS:
            errors["difficulty_level"] = "Choose Beginner, Intermediate, or Advanced."
        if thumbnail:
            try:
                parsed_thumbnail = urlsplit(thumbnail)
                if parsed_thumbnail.scheme not in {"http", "https"} or not parsed_thumbnail.netloc or len(thumbnail) > 500:
                    raise ValueError
            except ValueError:
                errors["thumbnail_url"] = "Thumbnail must be a valid HTTP or HTTPS URL under 500 characters."
        if isinstance(category_id, bool):
            category_id = None
        try:
            category_id = int(category_id)
        except (TypeError, ValueError):
            category_id = None
        category = db.session.get(Category, category_id) if category_id else None
        if not category:
            errors["category_id"] = "Select a valid subcategory."
        if not isinstance(is_published, bool):
            errors["is_published"] = "Publish status must be true or false."
        if errors:
            return None, errors
        return {
            "title": title,
            "description": description,
            "youtube_url": url,
            "youtube_video_id": youtube_id,
            "thumbnail_url": thumbnail or f"https://img.youtube.com/vi/{youtube_id}/hqdefault.jpg",
            "instructor_name": instructor,
            "difficulty_level": difficulty,
            "category_id": category.id,
            "is_published": is_published,
        }, None

    def admin_video_dict(video):
        result = serialize_video(video)
        result["is_published"] = video.is_published
        result["updated_at"] = video.updated_at.isoformat() if video.updated_at else None
        return result

    @app.get("/api/admin/dashboard")
    @admin_required
    def admin_dashboard_stats():
        counts = {
            main: Video.query.join(Category).filter(Category.main_category == main).count()
            for main in ("Music", "Dance", "Cultural Arts")
        }
        return jsonify({
            "ok": True,
            "current_user_id": current_user.id,
            "stats": {
                "total_users": User.query.count(),
                "published_videos": Video.query.filter_by(is_published=True).count(),
                "draft_videos": Video.query.filter_by(is_published=False).count(),
                "music_videos": counts["Music"],
                "dance_videos": counts["Dance"],
                "cultural_arts_videos": counts["Cultural Arts"],
                "total_categories": Category.query.count(),
            },
        })

    @app.get("/api/admin/categories")
    @admin_required
    def admin_categories():
        rows = Category.query.outerjoin(Video, Video.category_id == Category.id) \
            .with_entities(Category, func.count(Video.id).label("video_count")) \
            .group_by(Category.id).order_by(Category.main_category, Category.name).all()
        categories = []
        for category, count in rows:
            item = serialize_category(category)
            item["video_count"] = int(count or 0)
            categories.append(item)
        mains = [row[0] for row in db.session.query(Category.main_category).distinct().order_by(Category.main_category).all()]
        return jsonify({"ok": True, "categories": categories, "main_categories": mains})

    @app.post("/api/admin/categories")
    @admin_required
    def create_category():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return admin_json_error("Send category details as JSON.", 400)
        main = str(data.get("main_category", "")).strip()
        name = str(data.get("name", "")).strip()
        description = str(data.get("description", "")).strip()
        errors = {}
        if not main or len(main) > 80:
            errors["main_category"] = "Enter a main category name of up to 80 characters."
        if not name or len(name) > 100:
            errors["name"] = "Enter a subcategory name of up to 100 characters."
        if len(description) > 2000:
            errors["description"] = "Description must be 2,000 characters or fewer."
        if errors:
            return admin_json_error("Please correct the category fields.", 422, errors)
        if Category.query.filter(func.lower(Category.main_category) == main.lower(), func.lower(Category.name) == name.lower()).first():
            return admin_json_error("That subcategory already exists under this main category.", 409)
        category = Category(main_category=main, name=name, description=description)
        db.session.add(category)
        db.session.commit()
        return jsonify({"ok": True, "message": "Category created.", "category": serialize_category(category)}), 201

    @app.put("/api/admin/categories/<int:category_id>")
    @admin_required
    def update_category(category_id):
        category = db.session.get(Category, category_id)
        if not category:
            return admin_json_error("Category not found.", 404)
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return admin_json_error("Send category details as JSON.", 400)
        main = str(data.get("main_category", category.main_category)).strip()
        name = str(data.get("name", category.name)).strip()
        description = str(data.get("description", category.description or "")).strip()
        if not main or len(main) > 80 or not name or len(name) > 100 or len(description) > 2000:
            return admin_json_error("Category fields exceed their allowed length or are empty.", 422)
        duplicate = Category.query.filter(
            Category.id != category.id,
            func.lower(Category.main_category) == main.lower(),
            func.lower(Category.name) == name.lower(),
        ).first()
        if duplicate:
            return admin_json_error("That subcategory already exists under this main category.", 409)
        category.main_category, category.name, category.description = main, name, description
        db.session.commit()
        return jsonify({"ok": True, "message": "Category updated.", "category": serialize_category(category)})

    @app.delete("/api/admin/categories/<int:category_id>")
    @admin_required
    def delete_category(category_id):
        category = db.session.get(Category, category_id)
        if not category:
            return admin_json_error("Category not found.", 404)
        count = Video.query.filter_by(category_id=category.id).count()
        if count:
            return admin_json_error(f"This category still contains {count} video(s). Reassign or delete them before deleting the category.", 409)
        db.session.delete(category)
        db.session.commit()
        return jsonify({"ok": True, "message": "Category deleted."})

    @app.get("/api/admin/videos")
    @admin_required
    def admin_list_videos():
        query = Video.query.join(Category)
        search = request.args.get("q", "").strip()
        main_category = request.args.get("main_category", "").strip()
        category_id = request.args.get("category_id", type=int)
        status = request.args.get("status", "").strip().lower()
        if search:
            like = f"%{search}%"
            query = query.filter(or_(Video.title.ilike(like), Video.instructor_name.ilike(like), Category.name.ilike(like)))
        if main_category:
            query = query.filter(Category.main_category == main_category)
        if category_id:
            query = query.filter(Video.category_id == category_id)
        if status == "published":
            query = query.filter(Video.is_published.is_(True))
        elif status in {"draft", "unpublished"}:
            query = query.filter(Video.is_published.is_(False))
        videos = query.order_by(Video.created_at.desc(), Video.id.desc()).all()
        return jsonify({"ok": True, "videos": [admin_video_dict(video) for video in videos]})

    @app.post("/api/admin/videos")
    @admin_required
    def create_video():
        data = request.get_json(silent=True)
        payload, errors = admin_video_payload(data)
        if errors:
            return admin_json_error("Please correct the video fields.", 422, errors)
        video = Video(**payload)
        db.session.add(video)
        db.session.commit()
        return jsonify({"ok": True, "message": "Video created.", "video": admin_video_dict(video)}), 201

    @app.put("/api/admin/videos/<int:video_id>")
    @admin_required
    def update_video(video_id):
        video = db.session.get(Video, video_id)
        if not video:
            return admin_json_error("Video not found.", 404)
        payload, errors = admin_video_payload(request.get_json(silent=True), existing=video)
        if errors:
            return admin_json_error("Please correct the video fields.", 422, errors)
        for key, value in payload.items():
            setattr(video, key, value)
        db.session.commit()
        return jsonify({"ok": True, "message": "Video updated.", "video": admin_video_dict(video)})

    @app.patch("/api/admin/videos/<int:video_id>/publish")
    @admin_required
    def set_video_publish_status(video_id):
        video = db.session.get(Video, video_id)
        if not video:
            return admin_json_error("Video not found.", 404)
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return admin_json_error("Send publish status as JSON.", 400)
        published = data.get("is_published")
        if not isinstance(published, bool):
            return admin_json_error("Publish status must be true or false.", 422)
        video.is_published = published
        db.session.commit()
        return jsonify({"ok": True, "message": "Video published." if published else "Video unpublished.", "video": admin_video_dict(video)})

    @app.delete("/api/admin/videos/<int:video_id>")
    @admin_required
    def delete_video(video_id):
        video = db.session.get(Video, video_id)
        if not video:
            return admin_json_error("Video not found.", 404)
        db.session.delete(video)
        db.session.commit()
        return jsonify({"ok": True, "message": "Video deleted."})

    @app.get("/api/admin/users")
    @admin_required
    def admin_list_users():
        query = User.query
        search = request.args.get("q", "").strip()
        status = request.args.get("status", "").strip().lower()
        if search:
            like = f"%{search}%"
            query = query.filter(or_(User.full_name.ilike(like), User.username.ilike(like), User.email.ilike(like)))
        if status == "active":
            query = query.filter(User.is_active.is_(True))
        elif status == "inactive":
            query = query.filter(User.is_active.is_(False))
        return jsonify({"ok": True, "users": [dict(user.to_dict(), is_active=user.is_active) for user in query.order_by(User.created_at.desc()).all()]})

    @app.patch("/api/admin/users/<int:user_id>/status")
    @admin_required
    def update_user_status(user_id):
        user = db.session.get(User, user_id)
        if not user:
            return admin_json_error("User not found.", 404)
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return admin_json_error("Send account status as JSON.", 400)
        active = data.get("is_active")
        if not isinstance(active, bool):
            return admin_json_error("Account status must be true or false.", 422)
        if user.id == current_user.id and not active:
            return admin_json_error("You cannot deactivate your own administrator account.", 409)
        if user.role == "admin" and user.is_active and not active:
            other_active_admins = User.query.filter(User.role == "admin", User.is_active.is_(True), User.id != user.id).count()
            if not other_active_admins:
                return admin_json_error("At least one active administrator must remain.", 409)
        user.is_active = active
        db.session.commit()
        return jsonify({"ok": True, "message": "Account activated." if active else "Account deactivated.", "user": dict(user.to_dict(), is_active=user.is_active)})

    @app.errorhandler(404)
    def not_found(error):
        if request.path.startswith("/api/"):
            return jsonify({"ok": False, "message": "API endpoint not found."}), 404
        return jsonify({"ok": False, "message": "Page not found."}), 404

    @app.errorhandler(413)
    def too_large(error):
        return jsonify({"ok": False, "message": "Request is too large."}), 413

    @app.errorhandler(500)
    def server_error(error):
        db.session.rollback()
        app.logger.exception("Unhandled server error")
        if request.path.startswith("/api/"):
            return jsonify({"ok": False, "message": "An unexpected server error occurred."}), 500
        return "An unexpected server error occurred.", 500

    @app.cli.command("init-db")
    def init_db_command():
        """Create all database tables."""
        with app.app_context():
            db.create_all()
            category_columns = {column["name"] for column in inspect(db.engine).get_columns("categories")}
            if "thumbnail_url" not in category_columns:
                db.session.execute(text("ALTER TABLE categories ADD COLUMN thumbnail_url VARCHAR(500) NOT NULL DEFAULT ''"))
                db.session.commit()
        click.echo("Database tables created.")

    @app.cli.command("create-admin")
    @click.option("--full-name", prompt="Administrator full name")
    @click.option("--username", prompt="Administrator username")
    @click.option("--email", prompt="Administrator email")
    def create_admin_command(full_name, username, email):
        """Create an administrator account interactively (no public signup)."""
        username = username.strip()
        email = email.strip().lower()
        if not full_name.strip() or not re.fullmatch(r"[A-Za-z0-9_.-]{3,40}", username):
            raise click.ClickException("Provide a full name and a username of 3–40 letters, numbers, dots, underscores, or hyphens.")
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise click.ClickException("Provide a valid email address.")
        if User.query.filter(func.lower(User.username) == username.lower()).first():
            raise click.ClickException("That username is already in use.")
        if User.query.filter(func.lower(User.email) == email).first():
            raise click.ClickException("That email address is already registered.")
        password = getpass.getpass("Administrator password (8+ characters): ")
        confirm = getpass.getpass("Confirm password: ")
        if len(password) < 8:
            raise click.ClickException("Password must contain at least 8 characters.")
        if password != confirm:
            raise click.ClickException("Passwords do not match.")
        user = User(full_name=full_name.strip(), username=username, email=email, role="admin")
        user.set_password(password)
        db.session.add(user)
        db.session.commit()
        click.echo(f"Administrator '{username}' created.")

    @app.cli.command("seed-categories")
    def seed_categories_command():
        """Insert the Phase 1 learning categories when they are absent."""
        items = {
            "Music": {
                "Carnatic Music": "Learn raga, tala and expressive South Indian classical music.",
                "Hindustani Classical Music": "Explore North Indian ragas, improvisation and rhythmic cycles.",
                "Western Classical Music": "Study notation, harmony and the traditions of Western classical music.",
                "Western Music": "Build practical skills across contemporary Western styles.",
                "Instrumental Music": "Develop technique, musicianship and confident instrument practice.",
                "Vocal Training": "Strengthen breath, pitch, tone and vocal expression.",
                "Music Theory": "Understand rhythm, melody, harmony and musical structure.",
                "Indian Folk Music": "Discover regional folk songs, instruments and musical traditions.",
            },
            "Dance": {
                "Bharatanatyam": "Learn expressive movement, rhythm and classical technique.",
                "Hip-Hop": "Build groove, musicality and foundations of hip-hop dance.",
                "Contemporary": "Explore fluid, expressive movement and modern dance technique.",
                "Kathak": "Practice rhythm, footwork, spins and narrative gesture.",
                "Kuchipudi": "Discover the expressive movement and storytelling of Kuchipudi.",
                "Ballet": "Develop alignment, balance and classical ballet foundations.",
                "Bollywood": "Learn energetic choreography inspired by Indian cinema.",
                "Folk Dance": "Celebrate regional traditions through community dance.",
                "Freestyle": "Find your own movement vocabulary and confidence.",
                "Jazz Dance": "Practice sharp lines, isolations and rhythmic jazz movement.",
            },
            "Cultural Arts": {
                "Theatre and Drama": "Explore acting, character, stage presence and dramatic storytelling.",
                "Painting and Drawing": "Build visual skills with line, colour and composition.",
                "Photography": "Practice visual storytelling, composition and light.",
                "Sculpture": "Shape ideas through form, material and three-dimensional design.",
                "Traditional Arts": "Learn craft practices rooted in living cultural traditions.",
                "Storytelling": "Develop voice, structure and memorable storytelling.",
                "Creative Writing": "Explore imagination, language and the craft of writing.",
                "Folk Arts": "Discover community art forms, craft and cultural expression.",
            },
        }
        legacy_names = {
            ("Music", "Carnatic"): "Carnatic Music",
            ("Music", "Hindustani"): "Hindustani Classical Music",
            ("Music", "Western Classical"): "Western Classical Music",
            ("Music", "Instrumental"): "Instrumental Music",
            ("Cultural Arts", "Theatre"): "Theatre and Drama",
            ("Cultural Arts", "Painting"): "Painting and Drawing",
        }
        added = 0
        for main_category, categories in items.items():
            for category in Category.query.filter_by(main_category=main_category).all():
                renamed = legacy_names.get((main_category, category.name))
                if renamed:
                    category.name = renamed
                if category.name in categories:
                    category.description = categories[category.name]
            for name, description in categories.items():
                if not Category.query.filter_by(main_category=main_category, name=name).first():
                    db.session.add(Category(name=name, main_category=main_category, description=description))
                    added += 1
        db.session.commit()
        click.echo(f"Added {added} categories.")

    return app


app = create_app()

if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true")
