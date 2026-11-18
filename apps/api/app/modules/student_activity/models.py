from __future__ import annotations

import uuid

from sqlalchemy import BigInteger, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class StudentActivitySlot(Base):
    __tablename__ = "student_activity_slots"

    school_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("schools.id"), primary_key=True)
    student_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("student_profiles.id"), primary_key=True
    )
    started_at_epoch: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    book_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("books.id"))
