"""Matrícula: ficha interna (aprobada al guardarse) y enlace público para familias
(queda pendiente hasta que alguien con admissions:manage la aprueba)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from tests import factories as f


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
        "academic": {"grade": "first", "program": "general_software"},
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
    db_session.commit()
    return school, user, f.auth_headers(user, school_id=school.id)


def test_internal_admission_is_approved_and_gets_folio(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)

    first = client.post(
        "/api/v1/admissions/applications",
        headers=headers,
        json={"school_year": 2027, "form": _form(), "school_use": {"file_number": "EXP-1"}},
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
        json={"school_year": 2027, "form": _form()},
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
    assert info.json() == {"school_name": school.name, "school_year": 2027}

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
        json={"school_use": {"assigned_section": "A", "documentation": "complete"}},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    assert approved.json()["school_use"]["assigned_section"] == "A"
    assert approved.json()["link_label"] == "Familias nuevo ingreso"

    again = client.post(
        f"/api/v1/admissions/applications/{app_id}/approve", headers=headers, json={}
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

    bad_program = _form(academic={"grade": "first", "program": "astronomia"})
    assert client.post(f"/public/admissions/{token}", json=bad_program).status_code == 422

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
        json={"school_year": 2027, "form": _form()},
    ).json()

    _, _, other_headers = _setup(db_session, f"{unique_suffix}-b")
    resp = client.get(f"/api/v1/admissions/applications/{created['id']}", headers=other_headers)
    assert resp.status_code == 404
