from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, StringConstraints
from sqlalchemy import and_, case, func, or_, select, tuple_
from sqlalchemy.orm import Session

from app.core.deps import (
    CurrentMembership,
    get_current_membership,
    get_current_user,
    require_permission,
)
from app.core.errors import ForbiddenError, NotFoundError
from app.core.permissions import ASSIGNMENT_MANAGE, COURSE_READ
from app.db.session import get_db
from app.modules.academics import repository as academics_repo
from app.modules.academics.service import require_course_access
from app.modules.identity import repository as identity_repo
from app.modules.identity.models import MembershipRole, Role, SchoolMembership, User
from app.modules.messaging.models import CourseMessage, DirectMessage

router = APIRouter(prefix="/messages", tags=["messaging"])
PAGE_SIZE = 50


class ContactOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    display_name: str
    handle: str | None
    last_message_at: datetime | None


class MessageCreate(BaseModel):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    sender_id: uuid.UUID
    body: str
    created_at: datetime


class MessagePage(BaseModel):
    messages: list[MessageOut]
    next_before: uuid.UUID | None


def require_student(
    current: CurrentMembership = Depends(get_current_membership),
) -> CurrentMembership:
    if "student" not in current.role_codes:
        raise ForbiddenError("La mensajería privada es para estudiantes.")
    return current


def contacts_for(current: CurrentMembership):
    return (
        select(User)
        .join(SchoolMembership, SchoolMembership.user_id == User.id)
        .join(MembershipRole, MembershipRole.membership_id == SchoolMembership.id)
        .join(Role, Role.id == MembershipRole.role_id)
        .where(
            SchoolMembership.school_id == current.school_id,
            SchoolMembership.status == "active",
            Role.code == "student",
            User.status == "active",
            User.id != current.membership.user_id,
        )
    )


def require_contact(db: Session, current: CurrentMembership, peer_id: uuid.UUID) -> None:
    if db.scalar(contacts_for(current).where(User.id == peer_id)) is None:
        raise NotFoundError("El estudiante indicado no está disponible.")


@router.get("/contacts", response_model=list[ContactOut])
def list_contacts(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_student),
):
    user_id = current.membership.user_id
    peer = case(
        (DirectMessage.sender_id == user_id, DirectMessage.recipient_id),
        else_=DirectMessage.sender_id,
    )
    activity = (
        select(peer.label("peer_id"), func.max(DirectMessage.created_at).label("last_message_at"))
        .where(
            DirectMessage.school_id == current.school_id,
            or_(DirectMessage.sender_id == user_id, DirectMessage.recipient_id == user_id),
        )
        .group_by("peer_id")
        .subquery()
    )
    rows = db.execute(
        contacts_for(current)
        .outerjoin(activity, activity.c.peer_id == User.id)
        .add_columns(activity.c.last_message_at)
        .order_by(activity.c.last_message_at.desc().nulls_last(), User.display_name, User.id)
    )
    return [
        ContactOut(
            id=user.id,
            display_name=user.display_name,
            handle=user.handle,
            last_message_at=last_message_at,
        )
        for user, last_message_at in rows
    ]


@router.get("/threads/{peer_id}", response_model=MessagePage)
def read_thread(
    peer_id: uuid.UUID,
    before: uuid.UUID | None = None,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_student),
) -> MessagePage:
    require_contact(db, current, peer_id)
    user_id = current.membership.user_id
    query = select(DirectMessage).where(
        DirectMessage.school_id == current.school_id,
        or_(
            and_(DirectMessage.sender_id == user_id, DirectMessage.recipient_id == peer_id),
            and_(DirectMessage.sender_id == peer_id, DirectMessage.recipient_id == user_id),
        ),
    )
    if before is not None:
        cursor = db.scalar(query.where(DirectMessage.id == before))
        if cursor is None:
            raise NotFoundError("No se encontró la página de mensajes.")
        query = query.where(
            tuple_(DirectMessage.created_at, DirectMessage.id) < (cursor.created_at, cursor.id)
        )

    rows = db.scalars(
        query.order_by(DirectMessage.created_at.desc(), DirectMessage.id.desc()).limit(
            PAGE_SIZE + 1
        )
    ).all()
    return MessagePage(
        messages=[MessageOut.model_validate(row) for row in reversed(rows[:PAGE_SIZE])],
        next_before=rows[PAGE_SIZE - 1].id if len(rows) > PAGE_SIZE else None,
    )


@router.post("/threads/{peer_id}", response_model=MessageOut, status_code=201)
def send_message(
    peer_id: uuid.UUID,
    payload: MessageCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_student),
) -> DirectMessage:
    require_contact(db, current, peer_id)
    message = DirectMessage(
        school_id=current.school_id,
        sender_id=current.membership.user_id,
        recipient_id=peer_id,
        body=payload.body,
    )
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


class CourseMessageOut(MessageOut):
    sender_name: str


class CourseMessagePage(BaseModel):
    messages: list[CourseMessageOut]
    next_before: uuid.UUID | None


def course_access(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> CurrentMembership:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe o no tienes acceso.")
    require_course_access(db, current, current.membership.user_id, course)
    return current


@router.get("/courses/{course_id}", response_model=CourseMessagePage)
def read_course_messages(
    course_id: uuid.UUID,
    before: uuid.UUID | None = None,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(course_access),
) -> CourseMessagePage:
    scope = (CourseMessage.school_id == current.school_id, CourseMessage.course_id == course_id)
    query = (
        select(CourseMessage, User.display_name)
        .join(User, User.id == CourseMessage.sender_id)
        .where(*scope)
    )
    if before is not None:
        cursor = db.scalar(select(CourseMessage).where(*scope, CourseMessage.id == before))
        if cursor is None:
            raise NotFoundError("No se encontró la página de mensajes.")
        query = query.where(
            tuple_(CourseMessage.created_at, CourseMessage.id) < (cursor.created_at, cursor.id)
        )
    rows = db.execute(
        query.order_by(CourseMessage.created_at.desc(), CourseMessage.id.desc()).limit(
            PAGE_SIZE + 1
        )
    ).all()
    return CourseMessagePage(
        messages=[
            CourseMessageOut(**MessageOut.model_validate(message).model_dump(), sender_name=name)
            for message, name in reversed(rows[:PAGE_SIZE])
        ],
        next_before=rows[PAGE_SIZE - 1][0].id if len(rows) > PAGE_SIZE else None,
    )


@router.post("/courses/{course_id}", response_model=CourseMessageOut, status_code=201)
def send_course_message(
    course_id: uuid.UUID,
    payload: MessageCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(course_access),
) -> CourseMessageOut:
    if ASSIGNMENT_MANAGE not in current.permission_codes:
        if "student" not in current.role_codes:
            raise ForbiddenError(
                "Solo el personal y el alumnado inscrito pueden escribir al curso."
            )
        profile = identity_repo.get_student_profile_by_user(db, current.school_id, user.id)
        if profile is None or not academics_repo.is_student_enrolled_in_course(
            db, course_id, profile.id
        ):
            raise ForbiddenError("Debes estar inscrito en el curso para escribir.")
    message = CourseMessage(
        school_id=current.school_id, course_id=course_id, sender_id=user.id, body=payload.body
    )
    db.add(message)
    db.commit()
    db.refresh(message)
    return CourseMessageOut(
        **MessageOut.model_validate(message).model_dump(), sender_name=user.display_name
    )
