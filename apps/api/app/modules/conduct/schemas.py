from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Severity = Literal["minor", "moderate", "severe"]
ReportStatus = Literal["open", "resolved", "voided"]


class ConductCodeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    severity: Severity
    title: str
    description: str | None
    sort_order: int
    status: Literal["active", "archived"]
    system_key: str | None


class ConductCodeCreate(BaseModel):
    code: str = Field(min_length=1, max_length=12)
    severity: Severity
    title: str = Field(min_length=3, max_length=140)
    description: str | None = Field(default=None, max_length=500)
    sort_order: int | None = None


class ConductCodeUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=12)
    severity: Severity | None = None
    title: str | None = Field(default=None, min_length=3, max_length=140)
    description: str | None = Field(default=None, max_length=500)
    sort_order: int | None = None
    status: Literal["active", "archived"] | None = None


class ConductMeasureOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    description: str | None
    sort_order: int
    status: Literal["active", "archived"]


class ConductMeasureCreate(BaseModel):
    name: str = Field(min_length=3, max_length=140)
    description: str | None = Field(default=None, max_length=500)
    sort_order: int | None = None


class ConductMeasureUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=3, max_length=140)
    description: str | None = Field(default=None, max_length=500)
    sort_order: int | None = None
    status: Literal["active", "archived"] | None = None


class ConductReportCreate(BaseModel):
    code_id: uuid.UUID
    occurred_on: date
    course_id: uuid.UUID | None = None
    description: str | None = Field(default=None, max_length=2000)


class ConductReportResolve(BaseModel):
    measure_id: uuid.UUID
    notes: str | None = Field(default=None, max_length=2000)


class ConductReportVoid(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class ConductReportOut(BaseModel):
    id: uuid.UUID
    student_id: uuid.UUID
    student_name: str | None
    code_id: uuid.UUID
    code_label: str
    severity: Severity
    course_id: uuid.UUID | None
    course_name: str | None
    occurred_on: date
    description: str | None
    source: Literal["manual", "automatic"]
    status: ReportStatus
    reported_by_name: str | None
    escalated_into_id: uuid.UUID | None
    measure_id: uuid.UUID | None
    measure_name: str | None
    resolution_notes: str | None
    resolved_at: datetime | None
    void_reason: str | None
    voided_at: datetime | None
    created_at: datetime


class SeverityCounts(BaseModel):
    minor: int = 0
    moderate: int = 0
    severe: int = 0


class StudentConductOut(BaseModel):
    counts: SeverityCounts
    reports: list[ConductReportOut]


class ConductReportCreated(BaseModel):
    report: ConductReportOut
    # Casos generados por acumulación al registrar esta falta (0, 1 o 2).
    escalations: list[ConductReportOut]


class ConductReportPage(BaseModel):
    items: list[ConductReportOut]
    total: int
    page: int
    page_size: int
