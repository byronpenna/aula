from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

AttendanceStatus = Literal["present", "absent", "late", "justified"]


class RosterStudentOut(BaseModel):
    student_id: uuid.UUID
    display_name: str | None
    status: str | None
    justification: str | None


class AttendanceForDateOut(BaseModel):
    session_id: uuid.UUID | None
    course_id: uuid.UUID
    session_date: date
    students: list[RosterStudentOut]


class AttendanceRecordIn(BaseModel):
    student_id: uuid.UUID
    status: AttendanceStatus
    justification: str | None = None


class TakeAttendanceRequest(BaseModel):
    records: list[AttendanceRecordIn] = Field(min_length=1)


class AttendanceRecordOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    student_id: uuid.UUID
    status: str
    justification: str | None


class AttendanceSessionOut(BaseModel):
    id: uuid.UUID
    course_id: uuid.UUID
    session_date: date
    records: list[AttendanceRecordOut]


class StudentAttendanceHistoryItem(BaseModel):
    session_id: uuid.UUID
    course_id: uuid.UUID
    session_date: date
    status: str
    justification: str | None
    recorded_at: datetime
