import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from app.core.config import get_settings
from app.modules.learning.models import Assignment
from app.modules.reports import assistant
from tests import factories as f

PATH = "/api/v1/reports/assistant"
FILTERS = {"from_date": "2026-02-01", "through_date": "2026-02-28"}


class FakeMessages:
    def __init__(self):
        self.calls = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(
            model=kwargs["model"],
            stop_reason="end_turn",
            content=[
                SimpleNamespace(type="thinking", thinking=""),
                SimpleNamespace(type="text", text="Hay 1 alumno con entregas vencidas."),
            ],
            usage=SimpleNamespace(input_tokens=10, output_tokens=5, cache_read_input_tokens=0),
        )


def _setup(db_session, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    accounts = {}
    for name, role in [("Admin", "school_admin"), ("Ana", "student")]:
        user = f.create_user(db_session, display_name=name, cognito_sub=f"{name}-{unique_suffix}")
        f.add_membership(db_session, school=school, user=user, role_codes=[role])
        accounts[name] = user, f.auth_headers(user, school_id=school.id)
    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t-{unique_suffix}")
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)
    f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=accounts["Ana"][0],
        student_number="CARNE-001",
    )
    due = datetime(2026, 2, 10, tzinfo=UTC)
    db_session.add_all(
        Assignment(
            school_id=school.id,
            course_id=structure["course"].id,
            title=f"Tarea {i}",
            due_at=due - timedelta(days=i),
            status="published",
        )
        for i in range(2)
    )
    db_session.commit()
    return accounts


def _use_fake_client(monkeypatch, api_key="sk-ant-test"):
    fake = FakeMessages()
    monkeypatch.setattr(
        assistant, "_client", lambda key: SimpleNamespace(beta=SimpleNamespace(messages=fake))
    )
    settings = get_settings().model_copy(update={"anthropic_api_key": api_key})
    return fake, settings


def test_assistant_sends_report_context_without_student_names(
    db_session, client, unique_suffix, monkeypatch
):
    accounts = _setup(db_session, unique_suffix)
    fake, settings = _use_fake_client(monkeypatch)
    client.app.dependency_overrides[get_settings] = lambda: settings

    response = client.post(
        PATH,
        headers=accounts["Admin"][1],
        json={
            **FILTERS,
            "question": "¿Cuántos alumnos tienen tareas vencidas?",
            "history": [
                {"role": "user", "content": "Hola"},
                {"role": "assistant", "content": "¿En qué te ayudo?"},
            ],
        },
    )

    assert response.status_code == 200, response.text
    assert response.json()["answer"] == "Hay 1 alumno con entregas vencidas."
    assert response.headers["cache-control"] == "no-store"
    call = fake.calls[0]
    assert call["model"] == "claude-opus-5-5"
    assert [m["role"] for m in call["messages"]] == ["user", "assistant", "user"]
    assert call["messages"][-1]["content"] == "¿Cuántos alumnos tienen tareas vencidas?"
    report_block = call["system"][1]["text"]
    context = json.loads(report_block.removeprefix("<reporte>\n").removesuffix("\n</reporte>"))
    assert context["consolidado"]["total"]["students"] == 1
    assert context["consolidado"]["total"]["overdue"] == 2
    assert context["seguimiento_temprano"]["total_cases"] == 1
    case = context["seguimiento_temprano"]["cases"][0]
    assert case["student_number"] == "CARNE-001"
    assert "student_name" not in case
    assert "Ana" not in report_block


def test_assistant_requires_key_report_access_and_valid_range(
    db_session, client, unique_suffix, monkeypatch
):
    accounts = _setup(db_session, unique_suffix)
    fake, settings = _use_fake_client(monkeypatch, api_key=None)
    client.app.dependency_overrides[get_settings] = lambda: settings
    body = {**FILTERS, "question": "Resumen"}

    unconfigured = client.post(PATH, headers=accounts["Admin"][1], json=body)
    assert unconfigured.status_code == 503
    assert unconfigured.json()["error"]["code"] == "AI_ASSISTANT_UNAVAILABLE"
    assert client.post(PATH, headers=accounts["Ana"][1], json=body).status_code == 403
    bad_range = {**body, "from_date": "2026-03-01"}
    assert client.post(PATH, headers=accounts["Admin"][1], json=bad_range).status_code == 422
    too_long = {**body, "question": "x" * 1001}
    assert client.post(PATH, headers=accounts["Admin"][1], json=too_long).status_code == 422
    assert fake.calls == []
