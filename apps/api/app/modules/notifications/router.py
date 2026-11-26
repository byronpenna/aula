from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_membership
from app.db.session import get_db
from app.modules.notifications.models import NotificationRead
from app.modules.notifications.service import FEED_LIMIT, Notification, build_feed

router = APIRouter(prefix="/notifications", tags=["notifications"])


class NotificationPage(BaseModel):
    items: list[Notification]
    unread: int


class MarkRead(BaseModel):
    keys: list[Annotated[str, StringConstraints(min_length=1, max_length=140)]] = Field(
        min_length=1, max_length=FEED_LIMIT
    )


@router.get("", response_model=NotificationPage)
def read_notifications(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(get_current_membership),
) -> NotificationPage:
    items = build_feed(db, current)
    read_keys = set()
    if items:
        read_keys = set(
            db.scalars(
                select(NotificationRead.event_key).where(
                    NotificationRead.school_id == current.school_id,
                    NotificationRead.user_id == current.membership.user_id,
                    NotificationRead.event_key.in_([item.key for item in items]),
                )
            )
        )
    for item in items:
        item.read = item.key in read_keys
    return NotificationPage(items=items, unread=len(items) - len(read_keys))


@router.post("/read", status_code=204, response_model=None)
def mark_notifications_read(
    payload: MarkRead,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(get_current_membership),
) -> None:
    requested = set(payload.keys)
    matches = [item.key for item in build_feed(db, current) if item.key in requested]
    if not matches:
        return
    db.execute(
        insert(NotificationRead)
        .values(
            [
                {
                    "school_id": current.school_id,
                    "user_id": current.membership.user_id,
                    "event_key": key,
                }
                for key in matches
            ]
        )
        .on_conflict_do_nothing()
    )
    db.commit()
