"""Database models for users, learning content, and progress."""
from datetime import datetime, timezone

from flask_login import UserMixin
from sqlalchemy import CheckConstraint, Index, UniqueConstraint, func
from werkzeug.security import check_password_hash, generate_password_hash

from database import db


def utcnow():
    return datetime.now(timezone.utc)


class User(UserMixin, db.Model):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("username", name="uq_users_username"),
        UniqueConstraint("email", name="uq_users_email"),
        CheckConstraint("role IN ('user', 'admin')", name="ck_users_role"),
        Index("ix_users_role_active", "role", "is_active"),
    )

    id = db.Column(db.Integer, primary_key=True)
    full_name = db.Column(db.String(120), nullable=False)
    username = db.Column(db.String(40), nullable=False)
    email = db.Column(db.String(254), nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(10), nullable=False, default="user")
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    learning_progress = db.relationship("LearningProgress", back_populates="user", cascade="all, delete-orphan")

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)

    def get_id(self):
        return str(self.id)

    def to_dict(self):
        return {
            "id": self.id,
            "full_name": self.full_name,
            "username": self.username,
            "email": self.email,
            "role": self.role,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class Category(db.Model):
    __tablename__ = "categories"
    __table_args__ = (
        UniqueConstraint("main_category", "name", name="uq_categories_group_name"),
        Index("ix_categories_main_name", "main_category", "name"),
    )

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    main_category = db.Column(db.String(80), nullable=False)
    description = db.Column(db.Text, nullable=False, default="")
    thumbnail_url = db.Column(db.String(500), nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    videos = db.relationship("Video", back_populates="category")


class Video(db.Model):
    __tablename__ = "videos"
    __table_args__ = (
        Index("ix_videos_category_published", "category_id", "is_published"),
        Index("ix_videos_created_at", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(180), nullable=False)
    description = db.Column(db.Text, nullable=False, default="")
    youtube_url = db.Column(db.String(500), nullable=False)
    youtube_video_id = db.Column(db.String(20), nullable=False, index=True)
    thumbnail_url = db.Column(db.String(500), nullable=False, default="")
    instructor_name = db.Column(db.String(120), nullable=False)
    difficulty_level = db.Column(db.String(30), nullable=False, default="Beginner")
    category_id = db.Column(db.Integer, db.ForeignKey("categories.id", ondelete="RESTRICT"), nullable=False)
    is_published = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)
    category = db.relationship("Category", back_populates="videos")
    learning_progress = db.relationship("LearningProgress", back_populates="video", cascade="all, delete-orphan")


class LearningProgress(db.Model):
    __tablename__ = "learning_progress"
    __table_args__ = (
        UniqueConstraint("user_id", "video_id", name="uq_progress_user_video"),
        Index("ix_progress_user_watched", "user_id", "last_watched_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    video_id = db.Column(db.Integer, db.ForeignKey("videos.id", ondelete="CASCADE"), nullable=False)
    is_completed = db.Column(db.Boolean, nullable=False, default=False)
    last_watched_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    completed_at = db.Column(db.DateTime(timezone=True), nullable=True)
    user = db.relationship("User", back_populates="learning_progress")
    video = db.relationship("Video", back_populates="learning_progress")
