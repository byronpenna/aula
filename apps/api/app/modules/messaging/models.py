from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, ForeignKeyConstraint, Index, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, SchoolScopedMixin, UUIDPKMixin


class DirectMessage(UUIDPKMixin, SchoolScopedMixin, Base):
    __tablename__ = "direct_messages"
    __table_args__ = (
        ForeignKeyConstraint(
            ["school_id", "sender_id"],
            ["school_memberships.school_id", "school_memberships.user_id"],
        ),
        ForeignKeyConstraint(
            ["school_id", "recipient_id"],
            ["school_memberships.school_id", "school_memberships.user_id"],
        ),
        Index(
            "ix_direct_messages_thread",
            "school_id",
            "sender_id",
            "recipient_id",
            "created_at",
            "id",
        ),
    )

    sender_id: Mapped[uuid.UUID]
    recipient_id: Mapped[uuid.UUID]
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CourseMessage(UUIDPKMixin, SchoolScopedMixin, Base):
    __tablename__ = "course_messages"
    __table_args__ = (
        Index("ix_course_messages_feed", "school_id", "course_id", "created_at", "id"),
    )

    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id"))
    sender_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
