"""Matrícula: ficha interna (aprobada al guardarse) y enlace público para familias
(queda pendiente hasta que alguien con admissions:manage la aprueba)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from app.modules.academics.models import AcademicYear, GradeLevel, Section
from app.modules.billing.models import PaymentPlan, PaymentPlanInstallment
from tests import factories as f

# Año académico, secciones y plan de pagos de cada colegio de prueba, por año
# lectivo: aprobar una matrícula exige inscribirla y cobrar la matrícula.
_YEARS: dict[str, dict[int, dict]] = {}


def _form(**overrides) -> dict:
    form = {
        "entry_type": "new",
        "student": {
            "first_names": "Ana Sofía",
            "last_names": "Martínez López",
            "birth_date": "2011-04-15",
            "sex": "F",
            "nie": "1234567",
        },
        "residence": {"address": "Col. Las Flores, Apopa", "zone": "urban"},
        "academic": {
            "grade": "first",
            "track": "general_diploma",
            "program": "general_software",
        },
        "health": {},
        "family": {"mother": {"full_name": "Rosa López"}, "lives_with": "mother"},
        "guardian": {
            "who": "mother",
            "full_name": "Rosa López",
            "phone": "7777-0000",
            "whatsapp": True,
            "email": "",
        },
        "emergency": {
            "authorized_pickups": [{"full_name": "Carlos López", "relationship": "Tío"}]
        },
        "declaration": {"accepted": True, "guardian_signature_name": "Rosa López"},
        "how_heard": "social",
    }
    form.update(overrides)
    return form


def _setup(db_session, unique_suffix, role="school_admin"):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    user = f.create_user(db_session, display_name="Secretaría", cognito_sub=f"adm-{unique_suffix}")
    f.add_membership(db_session, school=school, user=user, role_codes=[role])
    grade = GradeLevel(school_id=school.id, name="Primer año", sort_order=1)
    db_session.add(grade)
    db_session.flush()
    years = {year: _school_year(db_session, school, grade, year) for year in (2027, 2028)}
    db_session.commit()
    headers = f.auth_headers(user, school_id=school.id)
    _YEARS[headers["Authorization"]] = years
    return school, user, headers


def _school_year(db_session, school, grade, year: int) -> dict:
    """Año con secciones A y B y el plan "Matrícula y mensualidades": $65 de
    matrícula el 5 de enero y 11 mensualidades de $50."""
    academic_year = AcademicYear(
        school_id=school.id, label=str(year), starts_on=date(year, 1, 18),
        ends_on=date(year, 11, 30),
    )
    db_session.add(academic_year)
    db_session.flush()
    sections = [
        Section(school_id=school.id, academic_year_id=academic_year.id,
                grade_level_id=grade.id, name=name)
        for name in ("A", "B")
    ]
    plan = PaymentPlan(
        school_id=school.id, academic_year_id=academic_year.id,
        name=f"Matrícula y mensualidades {year}", total_amount=Decimal("615.00"),
    )
    db_session.add_all([*sections, plan])
    db_session.flush()
    db_session.add_all(
        [PaymentPlanInstallment(school_id=school.id, payment_plan_id=plan.id,
                                due_date=date(year, 1, 5), amount=Decimal("65.00"))]
        + [
            PaymentPlanInstallment(school_id=school.id, payment_plan_id=plan.id,
                                   due_date=date(year, month, 10), amount=Decimal("50.00"))
            for month in range(2, 13)
        ]
    )
    db_session.flush()
    return {"year": academic_year, "sections": sections, "plan": plan}


def _enr(headers, year: int = 2027, section: int = 0, **payment) -> dict:
    """Inscripción y pago de la matrícula para aprobar (por defecto, sección A
    y $100 en efectivo)."""
    data = _YEARS[headers["Authorization"]][year]
    return {
        "section_id": str(data["sections"][section].id),
        "payment_plan_id": str(data["plan"].id),
        "payment": {"method": "cash", "amount_tendered": "100.00", **payment},
    }


def test_internal_admission_is_approved_and_gets_folio(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)

    first = client.post(
        "/api/v1/admissions/applications",
        headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form(), "school_use": {"file_number": "EXP-1"}},
    )
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["status"] == "approved"
    assert body["source"] == "internal"
    assert body["folio"] == 1
    assert body["reviewed_by_name"] == "Secretaría"
    assert body["school_use"]["file_number"] == "EXP-1"
    assert body["form"]["guardian"]["email"] is None

    second = client.post(
        "/api/v1/admissions/applications",
        headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form()},
    )
    assert second.json()["folio"] == 2


def test_public_link_flow_requires_review(db_session, client, unique_suffix):
    school, _, headers = _setup(db_session, unique_suffix)

    link = client.post(
        "/api/v1/admissions/links",
        headers=headers,
        json={"label": "Familias nuevo ingreso", "school_year": 2027},
    ).json()
    token = link["token"]

    info = client.get(f"/public/admissions/{token}")
    assert info.status_code == 200
    body = info.json()
    assert body["school_name"] == school.name
    assert body["school_year"] == 2027
    # Catálogo inicial: los tres tipos de bachillerato, en orden.
    assert [t["code"] for t in body["catalog"]] == ["general", "general_diploma", "technical"]
    assert body["catalog"][0]["programs"] == []
    assert body["catalog"][1]["option_label"] == "Diplomado"
    assert "id" not in body["catalog"][1]["programs"][0]

    sent = client.post(f"/public/admissions/{token}", json=_form())
    assert sent.status_code == 200, sent.text
    assert sent.json()["folio"] == 1

    pending = client.get(
        "/api/v1/admissions/applications", headers=headers, params={"status": "pending_review"}
    ).json()
    assert len(pending) == 1
    app_id = pending[0]["id"]
    assert pending[0]["source"] == "public"

    # El revisor corrige un dato y completa la sección 09 al aprobar.
    corrected = _form()
    corrected["student"]["nie"] = "7654321"
    upd = client.put(
        f"/api/v1/admissions/applications/{app_id}", headers=headers, json={"form": corrected}
    )
    assert upd.status_code == 200, upd.text
    assert upd.json()["form"]["student"]["nie"] == "7654321"

    approved = client.post(
        f"/api/v1/admissions/applications/{app_id}/approve",
        headers=headers,
        json={"school_use": {"documentation": "complete"}, "enrollment": _enr(headers)},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    assert approved.json()["school_use"]["assigned_section"] == "Primer año A"
    assert approved.json()["link_label"] == "Familias nuevo ingreso"

    again = client.post(
        f"/api/v1/admissions/applications/{app_id}/approve", headers=headers, json={"enrollment": _enr(headers)}
    )
    assert again.status_code == 409

    links = client.get("/api/v1/admissions/links", headers=headers).json()
    assert links[0]["submissions"] == 1


def test_reject_requires_notes(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    token = client.post(
        "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
    ).json()["token"]
    client.post(f"/public/admissions/{token}", json=_form())
    app_id = client.get("/api/v1/admissions/applications", headers=headers).json()[0]["id"]

    no_notes = client.post(
        f"/api/v1/admissions/applications/{app_id}/reject", headers=headers, json={"notes": ""}
    )
    assert no_notes.status_code == 422

    rejected = client.post(
        f"/api/v1/admissions/applications/{app_id}/reject",
        headers=headers,
        json={"notes": "Datos de otro estudiante"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"

    edit = client.put(
        f"/api/v1/admissions/applications/{app_id}", headers=headers, json={"form": _form()}
    )
    assert edit.status_code == 409


def test_revoked_or_expired_link_is_not_usable(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    link = client.post(
        "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
    ).json()
    client.post(f"/api/v1/admissions/links/{link['id']}/revoke", headers=headers)
    assert client.get(f"/public/admissions/{link['token']}").status_code == 404
    assert client.post(f"/public/admissions/{link['token']}", json=_form()).status_code == 404

    expired = client.post(
        "/api/v1/admissions/links",
        headers=headers,
        json={
            "label": "Vencido",
            "school_year": 2027,
            "expires_at": (datetime.now(UTC) - timedelta(minutes=1)).isoformat(),
        },
    ).json()
    assert client.get(f"/public/admissions/{expired['token']}").status_code == 404
    assert client.get("/public/admissions/no-existe").status_code == 404


def test_public_form_validates_required_fields(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    token = client.post(
        "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
    ).json()["token"]

    no_declaration = _form(declaration={"accepted": False, "guardian_signature_name": "X"})
    assert client.post(f"/public/admissions/{token}", json=no_declaration).status_code == 422

    bad_program = _form(
        academic={"grade": "first", "track": "general_diploma", "program": "astronomia"}
    )
    assert client.post(f"/public/admissions/{token}", json=bad_program).status_code == 422

    # Diplomado de otro tipo de bachillerato.
    mixed = _form(
        academic={"grade": "first", "track": "technical", "program": "general_software"}
    )
    assert client.post(f"/public/admissions/{token}", json=mixed).status_code == 422

    # El tipo con opciones exige elegir una; el que no tiene, no acepta ninguna.
    missing = _form(academic={"grade": "first", "track": "technical"})
    assert client.post(f"/public/admissions/{token}", json=missing).status_code == 422
    general_with_option = _form(
        academic={"grade": "first", "track": "general", "program": "general_software"}
    )
    assert client.post(f"/public/admissions/{token}", json=general_with_option).status_code == 422

    general = _form(academic={"grade": "first", "track": "general", "program": None})
    assert client.post(f"/public/admissions/{token}", json=general).status_code == 200

    extra = _form(is_admin=True)
    assert client.post(f"/public/admissions/{token}", json=extra).status_code == 422


def test_teacher_cannot_manage_admissions(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix, role="teacher")
    assert client.get("/api/v1/admissions/applications", headers=headers).status_code == 403
    assert (
        client.post(
            "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
        ).status_code
        == 403
    )


def test_other_school_cannot_see_application(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    created = client.post(
        "/api/v1/admissions/applications",
        headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form()},
    ).json()

    _, _, other_headers = _setup(db_session, f"{unique_suffix}-b")
    resp = client.get(f"/api/v1/admissions/applications/{created['id']}", headers=other_headers)
    assert resp.status_code == 404


def test_catalog_is_configurable(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    catalog = client.get("/api/v1/admissions/catalog", headers=headers).json()
    assert [t["name"] for t in catalog] == [
        "Bachillerato General",
        "Bachillerato General con Diplomado",
        "Bachillerato Técnico Vocacional",
    ]

    # Nuevo tipo de bachillerato con opciones: se crea con código estable y al final.
    catalog = client.post(
        "/api/v1/admissions/catalog/tracks",
        headers=headers,
        json={"name": "Bachillerato en Artes", "option_label": "Mención"},
    ).json()
    arts = catalog[-1]
    assert arts["code"] == "bachillerato_en_artes"
    assert arts["programs"] == []

    catalog = client.post(
        f"/api/v1/admissions/catalog/tracks/{arts['id']}/programs",
        headers=headers,
        json={"name": "Música"},
    ).json()
    music = catalog[-1]["programs"][0]
    assert music["code"] == "bachillerato_en_artes_musica"

    token = client.post(
        "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
    ).json()["token"]
    form = _form(
        academic={"grade": "first", "track": "bachillerato_en_artes", "program": music["code"]}
    )
    sent = client.post(f"/public/admissions/{token}", json=form)
    assert sent.status_code == 200, sent.text
    app_id = client.get("/api/v1/admissions/applications", headers=headers).json()[0]["id"]

    # Desactivar la opción la quita del formulario público y de nuevas solicitudes…
    client.patch(
        f"/api/v1/admissions/catalog/programs/{music['id']}",
        headers=headers,
        json={"active": False},
    )
    public = client.get(f"/public/admissions/{token}").json()["catalog"]
    assert "bachillerato_en_artes" not in [t["code"] for t in public]
    assert client.post(f"/public/admissions/{token}", json=form).status_code == 422

    # …pero la ficha que ya la eligió se puede seguir corrigiendo.
    form["student"]["nie"] = "999"
    upd = client.put(
        f"/api/v1/admissions/applications/{app_id}", headers=headers, json={"form": form}
    )
    assert upd.status_code == 200, upd.text

    # Renombrar no cambia el código.
    general_id = catalog[0]["id"]
    renamed = client.patch(
        f"/api/v1/admissions/catalog/tracks/{general_id}",
        headers=headers,
        json={"name": "Bachillerato General (sin diplomado)"},
    ).json()
    assert renamed[0]["code"] == "general"
    assert renamed[0]["name"] == "Bachillerato General (sin diplomado)"

    # Un tipo sin opciones no admite agregar opciones.
    resp = client.post(
        f"/api/v1/admissions/catalog/tracks/{general_id}/programs",
        headers=headers,
        json={"name": "X"},
    )
    assert resp.status_code == 409


def test_teacher_cannot_change_catalog(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix, role="teacher")
    assert client.get("/api/v1/admissions/catalog", headers=headers).status_code == 403
    assert (
        client.post(
            "/api/v1/admissions/catalog/tracks", headers=headers, json={"name": "X"}
        ).status_code
        == 403
    )


def test_catalog_is_per_school(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    _, _, other_headers = _setup(db_session, f"{unique_suffix}-b")
    track_id = client.get("/api/v1/admissions/catalog", headers=headers).json()[0]["id"]
    resp = client.patch(
        f"/api/v1/admissions/catalog/tracks/{track_id}",
        headers=other_headers,
        json={"name": "Ajeno"},
    )
    assert resp.status_code == 404


# ---- Matrícula → Alumnos ----


def _students(client, headers) -> list[dict]:
    resp = client.get("/api/v1/students", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _technical_form(first_names="Luis Alberto", birth_date="2010-02-01") -> dict:
    form = _form(academic={"grade": "first", "track": "technical", "program": "technical_health"})
    form["student"] = {**form["student"], "first_names": first_names, "birth_date": birth_date}
    return form


def test_approving_public_admission_creates_student_with_specialty(
    db_session, client, unique_suffix
):
    _, _, headers = _setup(db_session, unique_suffix)
    token = client.post(
        "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
    ).json()["token"]
    client.post(f"/public/admissions/{token}", json=_technical_form())
    app_id = client.get("/api/v1/admissions/applications", headers=headers).json()[0]["id"]

    # Pendiente: todavía no es alumno.
    assert _students(client, headers) == []

    approved = client.post(
        f"/api/v1/admissions/applications/{app_id}/approve", headers=headers, json={"enrollment": _enr(headers)}
    )
    assert approved.status_code == 200, approved.text
    student_id = approved.json()["student_profile_id"]
    assert student_id

    [student] = _students(client, headers)
    assert student["id"] == student_id
    assert student["student_number"] == "2027-0001"
    assert student["first_name"] == "Luis Alberto"
    assert student["birth_date"] == "2010-02-01"
    assert student["track_name"] == "Bachillerato Técnico Vocacional"
    assert student["option_label"] == "Especialidad"
    assert student["program_name"] == "Salud y Bienestar Social"

    # Corregir la especialidad en la ficha aprobada corrige al alumno.
    corrected = _technical_form()
    corrected["academic"]["program"] = "technical_autotronics"
    client.put(f"/api/v1/admissions/applications/{app_id}", headers=headers, json={"form": corrected})
    assert _students(client, headers)[0]["program_code"] == "technical_autotronics"


def test_internal_admission_uses_file_number_and_links_returning_student(
    db_session, client, unique_suffix
):
    _, _, headers = _setup(db_session, unique_suffix)
    created = client.post(
        "/api/v1/admissions/applications",
        headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form(), "school_use": {"file_number": "EXP-77"}},
    ).json()
    [student] = _students(client, headers)
    assert created["student_profile_id"] == student["id"]
    assert student["student_number"] == "EXP-77"
    assert student["program_name"] == "Desarrollo de Software"

    # Misma alumna al año siguiente (antiguo ingreso), sin expediente anotado y con
    # los nombres escritos sin tildes: se vincula, no se duplica.
    again = _form(entry_type="returning")
    again["student"] = {**again["student"], "first_names": "ana sofia"}
    again["academic"] = {"grade": "second", "track": "general", "program": None}
    second = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2028, "enrollment": _enr(headers, 2028), "form": again},
    ).json()
    students = _students(client, headers)
    assert len(students) == 1
    assert second["student_profile_id"] == student["id"]
    assert students[0]["track_name"] == "Bachillerato General"
    assert students[0]["program_name"] is None


def test_file_number_of_another_student_blocks_approval(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    client.post(
        "/api/v1/admissions/applications",
        headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form(), "school_use": {"file_number": "EXP-1"}},
    )
    token = client.post(
        "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
    ).json()["token"]
    client.post(f"/public/admissions/{token}", json=_technical_form())
    pending = client.get(
        "/api/v1/admissions/applications", headers=headers, params={"status": "pending_review"}
    ).json()[0]["id"]

    clash = client.post(
        f"/api/v1/admissions/applications/{pending}/approve",
        headers=headers,
        json={"school_use": {"file_number": "EXP-1"}, "enrollment": _enr(headers)},
    )
    assert clash.status_code == 409
    assert "EXP-1" in clash.json()["error"]["message"]
    detail = client.get(f"/api/v1/admissions/applications/{pending}", headers=headers).json()
    assert detail["status"] == "pending_review"
    assert len(_students(client, headers)) == 1

    ok = client.post(
        f"/api/v1/admissions/applications/{pending}/approve",
        headers=headers,
        json={"school_use": {"file_number": "EXP-2"}, "enrollment": _enr(headers)},
    )
    assert ok.status_code == 200, ok.text
    assert len(_students(client, headers)) == 2


def test_add_student_for_application_approved_before(db_session, client, unique_suffix):
    from app.modules.admissions.models import AdmissionApplication

    _, _, headers = _setup(db_session, unique_suffix)
    created = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form()},
    ).json()
    # Simula una ficha aprobada antes de este cambio: sin alumno vinculado.
    application = db_session.get(AdmissionApplication, created["id"])
    application.student_profile_id = None
    db_session.commit()

    added = client.post(
        f"/api/v1/admissions/applications/{created['id']}/student", headers=headers
    )
    assert added.status_code == 200, added.text
    assert added.json()["student_profile_id"] == created["student_profile_id"]
    repeat = client.post(
        f"/api/v1/admissions/applications/{created['id']}/student", headers=headers
    )
    assert repeat.status_code == 409


def test_student_specialty_is_editable_and_validated(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    student = client.post(
        "/api/v1/students", headers=headers,
        json={"student_number": "A-1", "first_name": "Pedro"},
    ).json()
    url = f"/api/v1/students/{student['id']}"

    missing = client.patch(url, headers=headers, json={"track_code": "technical"})
    assert missing.status_code == 422
    wrong = client.patch(
        url, headers=headers,
        json={"track_code": "technical", "program_code": "general_software"},
    )
    assert wrong.status_code == 422

    ok = client.patch(
        url, headers=headers,
        json={"track_code": "technical", "program_code": "technical_management"},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["program_name"] == "Gestión Organizacional"

    cleared = client.patch(url, headers=headers, json={"track_code": None, "program_code": None})
    assert cleared.json()["track_code"] is None
    # El catálogo también se puede leer con enrollment:manage (pantalla de Alumnos).
    assert client.get("/api/v1/admissions/catalog", headers=headers).status_code == 200


# ---- Matrícula → Tutores ----


def _guardians(client, headers) -> list[dict]:
    resp = client.get("/api/v1/guardians", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _with_guardian(form: dict, **guardian) -> dict:
    form["guardian"] = {**form["guardian"], **guardian}
    return form


def test_approval_creates_guardian_and_links_it(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    form = _form()
    form["family"]["mother"] = {
        "full_name": "Rosa López", "workplace": "Alcaldía de Apopa", "occupation": "Contadora",
    }
    form = _with_guardian(form, dui="01234567-8", email="rosa@example.com", address="Apopa")
    created = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": form},
    ).json()
    assert created["guardian_profile_id"]

    [guardian] = _guardians(client, headers)
    assert guardian["id"] == created["guardian_profile_id"]
    assert guardian["full_name"] == "Rosa López"
    assert guardian["phone"] == "7777-0000"
    assert guardian["national_id"] == "01234567-8"
    assert guardian["email"] == "rosa@example.com"
    assert guardian["profession"] == "Contadora"
    assert guardian["workplace"] == "Alcaldía de Apopa"

    links = client.get(
        f"/api/v1/students/{created['student_profile_id']}/guardians", headers=headers
    ).json()
    assert [(link["guardian_id"], link["relationship_label"]) for link in links] == [
        (guardian["id"], "madre")
    ]


def test_siblings_share_guardian_but_other_dui_is_another_person(
    db_session, client, unique_suffix
):
    _, _, headers = _setup(db_session, unique_suffix)

    def enroll(first_names, birth_date, **guardian):
        form = _with_guardian(_technical_form(first_names, birth_date), **guardian)
        return client.post(
            "/api/v1/admissions/applications", headers=headers,
            json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": form},
        ).json()

    first = enroll("Luis", "2010-01-01", dui="01234567-8")
    # Hermano: mismo DUI escrito distinto → mismo tutor, vinculado a ambos.
    sibling = enroll("Marta", "2011-05-05", dui="012345678", phone="7000-1111")
    assert sibling["guardian_profile_id"] == first["guardian_profile_id"]
    # Mismo nombre y celular pero otro DUI → otra persona.
    other = enroll("Pablo", "2012-03-03", dui="99999999-9")
    assert other["guardian_profile_id"] != first["guardian_profile_id"]

    guardians = {g["id"]: g for g in _guardians(client, headers)}
    assert len(guardians) == 2
    shared = guardians[first["guardian_profile_id"]]
    assert {s["id"] for s in shared["students"]} == {
        first["student_profile_id"], sibling["student_profile_id"],
    }
    # El celular ya registrado no se pisa con el de la segunda ficha.
    assert shared["phone"] == "7777-0000"


def test_add_student_completes_missing_guardian(db_session, client, unique_suffix):
    from app.modules.admissions.models import AdmissionApplication

    _, _, headers = _setup(db_session, unique_suffix)
    created = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form()},
    ).json()
    # Ficha aprobada con alumno pero sin tutor (aprobada antes de este cambio).
    application = db_session.get(AdmissionApplication, created["id"])
    application.guardian_profile_id = None
    db_session.commit()
    client.patch(
        f"/api/v1/students/{created['student_profile_id']}", headers=headers,
        json={"track_code": "general", "program_code": None},
    )

    added = client.post(f"/api/v1/admissions/applications/{created['id']}/student", headers=headers)
    assert added.status_code == 200, added.text
    assert added.json()["guardian_profile_id"] == created["guardian_profile_id"]
    # El alumno ya existía: su bachillerato editado en Alumnos no se toca.
    assert _students(client, headers)[0]["track_code"] == "general"
    links = client.get(
        f"/api/v1/students/{created['student_profile_id']}/guardians", headers=headers
    ).json()
    assert len(links) == 1


# ---- Vista previa de aprobación y registros creados ----


def _pending_public(client, headers, form) -> str:
    token = client.post(
        "/api/v1/admissions/links", headers=headers, json={"label": "L", "school_year": 2027}
    ).json()["token"]
    client.post(f"/public/admissions/{token}", json=form)
    return client.get(
        "/api/v1/admissions/applications", headers=headers, params={"status": "pending_review"}
    ).json()[0]["id"]


def test_preview_shows_new_records_and_writes_nothing(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    app_id = _pending_public(client, headers, _technical_form())
    url = f"/api/v1/admissions/applications/{app_id}/approval-preview"

    preview = client.post(url, headers=headers, json={})
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["blocking_error"] is None
    assert body["student"]["action"] == "create"
    assert body["student"]["student_number"] == "2027-0001"
    assert body["student"]["program_name"] == "Salud y Bienestar Social"
    assert body["student"]["option_label"] == "Especialidad"
    assert body["guardian"]["action"] == "create"
    assert body["guardian"]["relationship"] == "madre"

    # Refleja lo que hay en pantalla aunque no esté guardado.
    edited = _technical_form()
    edited["academic"]["program"] = "technical_autotronics"
    unsaved = client.post(
        url, headers=headers,
        json={"form": edited, "school_use": {"file_number": "EXP-9"}},
    ).json()
    assert unsaved["student"]["program_name"] == "Autotrónica"
    assert unsaved["student"]["student_number"] == "EXP-9"

    assert _students(client, headers) == []
    assert _guardians(client, headers) == []


def test_preview_reuses_existing_records_and_reports_clash(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    # Hermana ya matriculada: misma madre, registrada sin correo.
    client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _with_guardian(_form(), dui="01234567-8"),
              "school_use": {"file_number": "EXP-1"}},
    )
    sibling = _with_guardian(
        _technical_form("Marta", "2012-06-06"), dui="012345678", email="rosa@example.com"
    )
    app_id = _pending_public(client, headers, sibling)
    url = f"/api/v1/admissions/applications/{app_id}/approval-preview"

    body = client.post(url, headers=headers, json={}).json()
    assert body["student"]["action"] == "create"
    assert body["guardian"]["action"] == "reuse"
    assert body["guardian"]["fills"] == ["correo"]
    assert body["guardian"]["link_exists"] is False

    clash = client.post(url, headers=headers, json={"school_use": {"file_number": "EXP-1"}}).json()
    assert "EXP-1" in clash["blocking_error"]


def test_records_show_what_approval_created_or_linked(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    first = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2027, "enrollment": _enr(headers, 2027), "form": _form()},
    ).json()
    records = first["records"]
    assert records["student"]["created"] is True
    assert records["student"]["program_name"] == "Desarrollo de Software"
    assert records["guardian"]["created"] is True
    assert records["guardian"]["relationship"] == "madre"

    # La misma alumna en una segunda ficha: los registros ya existían.
    second = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2028, "enrollment": _enr(headers, 2028), "form": _form(entry_type="returning")},
    ).json()
    assert second["records"]["student"]["id"] == records["student"]["id"]
    assert second["records"]["student"]["created"] is False
    assert second["records"]["guardian"]["created"] is False

    pending = _pending_public(client, headers, _technical_form())
    detail = client.get(f"/api/v1/admissions/applications/{pending}", headers=headers).json()
    assert detail["records"] is None


# ---- Inscripción y pago de la matrícula ----


def _billing_plan(client, headers, year_id, student_id) -> dict:
    resp = client.get(
        f"/api/v1/academic-years/{year_id}/students/{student_id}/payment-plan", headers=headers
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_internal_admission_enrolls_assigns_plan_and_charges_fee(
    db_session, client, unique_suffix
):
    _, _, headers = _setup(db_session, unique_suffix)
    year = _YEARS[headers["Authorization"]][2027]["year"]
    created = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2027, "form": _form(), "enrollment": _enr(headers, section=1)},
    )
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["school_use"]["assigned_section"] == "Primer año B"
    record = body["records"]["enrollment"]
    assert record["section_name"] == "B"
    assert record["plan_name"] == "Matrícula y mensualidades 2027"
    assert record["enrollment_fee"] == "65.00"
    assert record["payment"]["method"] == "cash"
    assert record["payment"]["amount_total"] == "65.00"
    assert record["payment"]["change_given"] == "35.00"

    # En Contabilidad: inscrito, con el plan y solo la matrícula pagada.
    enrolled = client.get(
        f"/api/v1/academic-years/{year.id}/enrolled-students", headers=headers
    ).json()
    assert [(s["id"], s["has_payment_plan"]) for s in enrolled] == [
        (body["student_profile_id"], True)
    ]
    plan = _billing_plan(client, headers, year.id, body["student_profile_id"])
    assert [i["status"] for i in plan["installments"]] == ["paid"] + ["pending"] * 11

    # Anular el pago en Contabilidad no choca con la ficha: queda sin pago.
    first = plan["installments"][0]["id"]
    voided = client.delete(f"/api/v1/student-installments/{first}/payments", headers=headers)
    assert voided.status_code == 200, voided.text
    detail = client.get(f"/api/v1/admissions/applications/{body['id']}", headers=headers).json()
    assert detail["records"]["enrollment"]["payment"] is None


def test_approval_requires_valid_enrollment_and_payment(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    app_id = _pending_public(client, headers, _technical_form())
    url = f"/api/v1/admissions/applications/{app_id}/approve"

    assert client.post(url, headers=headers, json={}).status_code == 422
    card = client.post(url, headers=headers, json={"enrollment": _enr(headers, method="card")})
    assert card.status_code == 422
    short = client.post(
        url, headers=headers, json={"enrollment": _enr(headers, amount_tendered="60.00")}
    )
    assert short.status_code == 422
    assert "65.00" in short.json()["error"]["message"]
    # Sección de otro año lectivo.
    wrong_year = _enr(headers)
    wrong_year["section_id"] = _enr(headers, 2028)["section_id"]
    assert client.post(url, headers=headers, json={"enrollment": wrong_year}).status_code == 422

    detail = client.get(f"/api/v1/admissions/applications/{app_id}", headers=headers).json()
    assert detail["status"] == "pending_review"
    assert _students(client, headers) == []

    ok = client.post(
        url, headers=headers,
        json={"enrollment": _enr(headers, method="card", authorization_number="AUT-123")},
    )
    assert ok.status_code == 200, ok.text
    payment = ok.json()["records"]["enrollment"]["payment"]
    assert payment["method"] == "card"
    assert payment["authorization_number"] == "AUT-123"
    assert payment["change_given"] is None


def test_student_already_enrolled_keeps_section_and_is_not_charged_twice(
    db_session, client, unique_suffix
):
    _, _, headers = _setup(db_session, unique_suffix)
    first = client.post(
        "/api/v1/admissions/applications", headers=headers,
        json={"school_year": 2027, "form": _form(), "enrollment": _enr(headers)},
    ).json()
    # Segunda ficha de la misma alumna en el mismo año (p. ej. por el enlace).
    app_id = _pending_public(client, headers, _form())
    preview = client.post(
        f"/api/v1/admissions/applications/{app_id}/approval-preview", headers=headers, json={}
    ).json()
    assert preview["student"]["current_section"] == "Primer año A"

    url = f"/api/v1/admissions/applications/{app_id}/approve"
    other_section = client.post(url, headers=headers, json={"enrollment": _enr(headers, section=1)})
    assert other_section.status_code == 409
    assert "Primer año A" in other_section.json()["error"]["message"]

    same = client.post(url, headers=headers, json={"enrollment": _enr(headers)})
    assert same.status_code == 200, same.text
    # Misma inscripción y el mismo cobro: la matrícula ya estaba pagada.
    assert same.json()["records"]["enrollment"]["payment"] == first["records"]["enrollment"]["payment"]
    year = _YEARS[headers["Authorization"]][2027]["year"]
    plan = _billing_plan(client, headers, year.id, first["student_profile_id"])
    assert sum(1 for i in plan["installments"] if i["status"] == "paid") == 1


def test_link_and_options_show_enrollment_fee(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    options = client.get(
        "/api/v1/admissions/enrollment-options", headers=headers, params={"school_year": 2027}
    )
    assert options.status_code == 200, options.text
    body = options.json()
    assert body["academic_year_label"] == "2027"
    assert [s["name"] for s in body["sections"]] == ["A", "B"]
    assert body["sections"][0]["grade_level_name"] == "Primer año"
    [plan] = body["plans"]
    assert body["default_plan_id"] == plan["id"]
    assert plan["enrollment_fee"] == "65.00"
    assert plan["enrollment_due_date"] == "2027-01-05"

    none = client.get(
        "/api/v1/admissions/enrollment-options", headers=headers, params={"school_year": 2030}
    ).json()
    assert none["academic_year_id"] is None and none["plans"] == []

    link = client.post(
        "/api/v1/admissions/links", headers=headers,
        json={"label": "L", "school_year": 2027, "payment_plan_id": plan["id"]},
    ).json()
    assert link["payment_plan_name"] == "Matrícula y mensualidades 2027"
    assert link["enrollment_fee"] == "65.00"
    public = client.get(f"/public/admissions/{link['token']}").json()
    assert public["enrollment_fee"] == "65.00"

    # Un plan de otro año no se acepta en el enlace.
    other_year_plan = str(_YEARS[headers["Authorization"]][2028]["plan"].id)
    bad = client.post(
        "/api/v1/admissions/links", headers=headers,
        json={"label": "L", "school_year": 2027, "payment_plan_id": other_year_plan},
    )
    assert bad.status_code == 422
