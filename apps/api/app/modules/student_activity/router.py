from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_membership
from app.core.errors import ForbiddenError, NotFoundError, UnprocessableError
from app.core.permissions import REPORT_READ
from app.db.session import get_db
from app.modules.books import repository as books_repo
from app.modules.books.models import Book
from app.modules.books.service import require_book_purchase_access
from app.modules.identity import repository as identity_repo
from app.modules.student_activity.models import StudentActivitySlot

router = APIRouter(tags=["student activity"])
SLOT_SECONDS = 15
MAX_SLOT_AGE_SECONDS = 120


class ActivitySlotIn(BaseModel):
    started_at_epoch: int = Field(strict=True, ge=0)
    book_id: uuid.UUID | None = None


class BookActivityOut(BaseModel):
    book_id: uuid.UUID
    title: str
    reading_seconds: int


class ActivitySummaryOut(BaseModel):
    from_date: date
    through_date: date
    active_seconds: int
    reading_seconds: int
    books: list[BookActivityOut]


@router.post("/student-activity/slots", status_code=204, response_model=None)
def record_activity(
    payload: ActivitySlotIn,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(get_current_membership),
) -> None:
    user_id = current.membership.user_id
    if "student" not in current.role_codes:
        raise ForbiddenError("El registro de actividad requiere una cuenta de estudiante.")
    profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
    if profile is None:
        raise NotFoundError("No se encontró el perfil estudiantil.")

    started = payload.started_at_epoch
    now = int(datetime.now(UTC).timestamp())
    if started % SLOT_SECONDS or not now - MAX_SLOT_AGE_SECONDS <= started <= now - SLOT_SECONDS:
        raise UnprocessableError("El intervalo de actividad no es válido o ya venció.")

    if payload.book_id is not None:
        book = books_repo.get_book(db, current.school_id, payload.book_id)
        if book is None or book.file_storage_key is None:
            raise NotFoundError("El libro no está disponible.")
        require_book_purchase_access(db, current, user_id, book)

    statement = insert(StudentActivitySlot).values(
        school_id=current.school_id,
        student_id=profile.id,
        started_at_epoch=started,
        book_id=payload.book_id,
    )
    key = [
        StudentActivitySlot.school_id,
        StudentActivitySlot.student_id,
        StudentActivitySlot.started_at_epoch,
    ]
    if payload.book_id is None:
        statement = statement.on_conflict_do_nothing(index_elements=key)
    else:
        # A reading interval also counts as aula activity. Keep the first book
        # when two tabs report reading during the same interval.
        statement = statement.on_conflict_do_update(
            index_elements=key,
            set_={"book_id": statement.excluded.book_id},
            where=StudentActivitySlot.book_id.is_(None),
        )
    db.execute(statement)
    db.commit()


@router.get("/students/{student_id}/activity", response_model=ActivitySummaryOut)
def read_activity(
    student_id: uuid.UUID,
    from_date: date | None = None,
    through_date: date | None = None,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(get_current_membership),
) -> ActivitySummaryOut:
    profile = identity_repo.get_student_profile(db, student_id)
    if profile is None or profile.school_id != current.school_id:
        raise NotFoundError("No se encontró el perfil estudiantil.")
    is_self = "student" in current.role_codes and profile.user_id == current.membership.user_id
    can_report = REPORT_READ in current.permission_codes and bool(
        {"school_admin", "coordinator"} & current.role_codes
    )
    if not (is_self or can_report):
        raise NotFoundError("No se encontró el perfil estudiantil.")

    end = through_date or datetime.now(UTC).date()
    start = from_date or (end - timedelta(days=min(29, end.toordinal() - 1)))
    if not 0 <= (end - start).days < 366:
        raise UnprocessableError("El rango debe abarcar entre 1 y 366 días.")
    start_epoch = int(datetime.combine(start, time.min, tzinfo=UTC).timestamp())
    end_epoch = int(datetime.combine(end, time.min, tzinfo=UTC).timestamp()) + 86400
    rows = db.execute(
        select(StudentActivitySlot.book_id, Book.title, func.count())
        .outerjoin(Book, Book.id == StudentActivitySlot.book_id)
        .where(
            StudentActivitySlot.school_id == current.school_id,
            StudentActivitySlot.student_id == student_id,
            StudentActivitySlot.started_at_epoch >= start_epoch,
            StudentActivitySlot.started_at_epoch < end_epoch,
        )
        .group_by(StudentActivitySlot.book_id, Book.title)
        .order_by(func.count().desc(), Book.title, StudentActivitySlot.book_id)
    ).all()
    books = [
        BookActivityOut(book_id=book_id, title=title, reading_seconds=count * SLOT_SECONDS)
        for book_id, title, count in rows
        if book_id is not None
    ]
    return ActivitySummaryOut(
        from_date=start,
        through_date=end,
        active_seconds=sum(count for _, _, count in rows) * SLOT_SECONDS,
        reading_seconds=sum(book.reading_seconds for book in books),
        books=books,
    )
