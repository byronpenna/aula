from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKeyConstraint, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class NotificationRead(Base):
    __tablename__ = "notification_reads"
    __table_args__ = (
        ForeignKeyConstraint(
            ["school_id", "user_id"],
            ["school_memberships.school_id", "school_memberships.user_id"],
            ondelete="CASCADE",
        ),
    )

    school_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    event_key: Mapped[str] = mapped_column(String(140), primary_key=True)
    read_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
