"""Lectura de fichas escaneadas: el modelo se reemplaza por uno falso que
devuelve lo que "leyó"; se prueba lo que hace el servidor con eso."""

from __future__ import annotations

from types import SimpleNamespace

from anthropic.lib._parse._transform import transform_schema

from app.core.config import get_settings
from app.modules.admissions import ocr
from tests.test_admissions import _setup

PATH = "/api/v1/admissions/ocr"
IMAGE = {"image": {"media_type": "image/jpeg", "data": "A" * 200}}


class FakeMessages:
    def __init__(self, page: ocr.OcrPage | None = None, stop_reason: str = "end_turn"):
        self.page = page
        self.stop_reason = stop_reason
        self.calls: list[dict] = []

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(
            model=kwargs["model"],
            stop_reason=self.stop_reason,
            parsed_output=self.page,
            usage=SimpleNamespace(input_tokens=1800, output_tokens=900),
        )


def _use(monkeypatch, client, fake, api_key="sk-ant-test"):
    monkeypatch.setattr(
        ocr, "_client", lambda key: SimpleNamespace(beta=SimpleNamespace(messages=fake))
    )
    settings = get_settings().model_copy(update={"anthropic_api_key": api_key})
    client.app.dependency_overrides[get_settings] = lambda: settings


def _page(values: dict[str, str], uncertain: tuple[str, ...] = ()) -> ocr.OcrPage:
    return ocr.OcrPage.model_validate({
        "is_admission_form": True,
        "values": [
            {"path": path, "value": value, "uncertain": path in uncertain}
            for path, value in values.items()
        ],
    })


def test_schema_stays_small_and_covers_every_form_field():
    # La API rechaza esquemas cuya gramática compilada es muy grande: por eso
    # la respuesta es una lista plana y no la ficha anidada.
    assert len(str(transform_schema(ocr.OcrPage))) < 6000
    assert "school_use.documents_due_date" in ocr.FIELD_BY_PATH
    assert "emergency.authorized_pickups.3.dui" in ocr.FIELD_BY_PATH
    assert len(ocr.FIELDS) == 79


def test_page_one_prefills_form_and_sends_catalog(db_session, client, unique_suffix, monkeypatch):
    _, _, headers = _setup(db_session, unique_suffix)
    fake = FakeMessages(_page({
        "entry_type": "new",
        "student.first_names": " Gabriela María ",
        "student.last_names": "Mena Soto",
        "student.nie": "4521876",
        "student.birth_date": "2011-06-12",
        "student.sex": "F",
        "residence.zone": "urban",
        "academic.program": "general_software",  # antes que el bachillerato a propósito
        "academic.grade": "first",
        "academic.track": "general_diploma",
        "family.household_members": "4",
        "family.student_works": "false",
        "guardian.whatsapp": "true",
    }, uncertain=("student.nie",)))
    _use(monkeypatch, client, fake)

    response = client.post(PATH, headers=headers, json=IMAGE)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["is_admission_form"] is True
    form = body["form"]
    assert form["student"]["first_names"] == "Gabriela María"
    assert form["student"]["birth_date"] == "2011-06-12"
    assert form["academic"] == {"grade": "first", "track": "general_diploma", "program": "general_software"}
    assert form["family"] == {"household_members": 4, "student_works": False}
    assert form["guardian"] == {"whatsapp": True}
    assert body["uncertain"] == ["student.nie"]
    assert body["fields_read"] == 13
    # El catálogo del colegio va al modelo para que devuelva códigos válidos,
    # y la imagen viaja tal cual.
    call = fake.calls[0]
    assert "general_software" in call["system"][1]["text"]
    assert call["messages"][0]["content"][0]["source"]["data"] == "A" * 200
    assert call["output_format"] is ocr.OcrPage


def test_invalid_values_are_dropped_and_flagged(db_session, client, unique_suffix, monkeypatch):
    _, _, headers = _setup(db_session, unique_suffix)
    fake = FakeMessages(_page({
        "student.first_names": "Hugo",
        "student.birth_date": "2090-01-01",
        "student.email": "hugo@",
        "student.sex": "X",
        "academic.track": "astronomia",
        "academic.program": "general_software",
        "family.household_members": "99",
        "guardian.email": "sara@correo.com",
        "emergency.authorized_pickups.0.relationship": "Tío",
        "emergency.authorized_pickups.1.full_name": "Ana Soto",
        "emergency.authorized_pickups.1.dui": "01234567-8",
        "school_use.enrollment_date": "07/12/2026",
        "school_use.shift": "Matutino",
    }, uncertain=("emergency.authorized_pickups.1.dui",)))
    _use(monkeypatch, client, fake)

    body = client.post(PATH, headers=headers, json=IMAGE).json()

    form = body["form"]
    assert form["student"] == {"first_names": "Hugo"}
    assert "academic" not in form
    assert "family" not in form
    assert form["guardian"] == {"email": "sara@correo.com"}
    # El autorizado sin nombre se descarta y el siguiente pasa a ser el primero.
    assert form["emergency"]["authorized_pickups"] == [{"full_name": "Ana Soto", "dui": "01234567-8"}]
    assert body["school_use"] == {"shift": "Matutino"}
    assert set(body["uncertain"]) == {
        "student.birth_date", "student.email", "student.sex", "academic.track", "academic.program",
        "family.household_members", "school_use.enrollment_date",
        "emergency.authorized_pickups.0.dui",
    }


def test_without_api_key_answers_503(db_session, client, unique_suffix, monkeypatch):
    _, _, headers = _setup(db_session, unique_suffix)
    fake = FakeMessages(_page({}))
    _use(monkeypatch, client, fake, api_key=None)

    response = client.post(PATH, headers=headers, json=IMAGE)

    assert response.status_code == 503
    assert "llave" in response.json()["error"]["message"]
    assert fake.calls == []


def test_refusal_and_bad_images_are_explained(db_session, client, unique_suffix, monkeypatch):
    _, _, headers = _setup(db_session, unique_suffix)
    _use(monkeypatch, client, FakeMessages(None, stop_reason="refusal"))
    assert client.post(PATH, headers=headers, json=IMAGE).status_code == 422

    bad = {"image": {"media_type": "application/pdf", "data": "A" * 200}}
    assert client.post(PATH, headers=headers, json=bad).status_code == 422


def test_requires_admissions_permission(db_session, client, unique_suffix, monkeypatch):
    _, _, headers = _setup(db_session, unique_suffix, role="teacher")
    fake = FakeMessages(_page({}))
    _use(monkeypatch, client, fake)

    assert client.post(PATH, headers=headers, json=IMAGE).status_code == 403
    assert fake.calls == []
