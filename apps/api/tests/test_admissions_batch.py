"""Matrícula > Carga masiva: CSV → vista previa → confirmar."""

from __future__ import annotations

from tests.test_admissions import _YEARS, _guardians, _setup, _students

HEADER = (
    "tipo_ingreso,nombres,apellidos,fecha_nacimiento,sexo,grado,bachillerato,opcion,"
    "expediente,seccion,representante,representante_parentesco,representante_celular,"
    "representante_dui,forma_pago,autorizacion"
)


def _batch(headers, rows: list[str], **extra) -> dict:
    data = _YEARS[headers["Authorization"]][2027]
    return {
        "school_year": 2027,
        "payment_plan_id": str(data["plan"].id),
        "default_section_id": str(data["sections"][0].id),
        "paid_at": "2026-12-07",
        "csv_text": "\n".join([HEADER, *rows]) + "\n",
        **extra,
    }


ANA = ("nuevo,Ana Sofía,Martínez López,15/04/2011,F,1,Bachillerato General con Diplomado,"
       "Desarrollo de Software,,,Rosa López,madre,7777-0000,01234567-8,efectivo,")
LUIS = ("nuevo,Luis,Martínez López,01/02/2010,M,2,technical,technical_health,"
        "EXP-9,Primer año · B,Rosa López,madre,7777-0000,012345678,tarjeta,AUT-1")


def test_preview_writes_nothing_and_apply_registers_everything(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    payload = _batch(headers, [ANA, LUIS])

    preview = client.post("/api/v1/admissions/batch/preview", headers=headers, json=payload)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["enrollment_fee"] == "65.00"
    ana, luis = body["rows"]
    assert ana["action"] == "create" and ana["message"] is None
    assert ana["student_number"] == "2027-0001"
    assert ana["section"] == "Primer año · A"
    assert ana["academic"] == "Primer año · Bachillerato General con Diplomado · Desarrollo de Software"
    assert ana["guardian_action"] == "create"
    assert ana["payment"] == "Efectivo $65.00"
    assert luis["student_number"] == "EXP-9"
    assert luis["section"] == "Primer año · B"
    # Hermano: mismo DUI escrito distinto → el tutor de la fila anterior.
    assert luis["guardian_action"] == "batch"
    assert luis["payment"] == "Tarjeta $65.00 · aut. AUT-1"
    assert _students(client, headers) == []

    applied = client.post(
        "/api/v1/admissions/batch/apply", headers=headers,
        json={**payload, "preview_token": body["preview_token"]},
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["created"] == 2
    students = {s["student_number"]: s for s in _students(client, headers)}
    assert set(students) == {"2027-0001", "EXP-9"}
    assert len(_guardians(client, headers)) == 1
    fichas = client.get("/api/v1/admissions/applications", headers=headers).json()
    assert {f["status"] for f in fichas} == {"approved"}
    detail = client.get(f"/api/v1/admissions/applications/{fichas[0]['id']}", headers=headers).json()
    assert detail["records"]["enrollment"]["payment"]["amount_total"] == "65.00"


def test_row_errors_block_apply(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    rows = [
        ANA,
        ANA,  # repetida
        "nuevo,Pedro,Gómez,31/02/2011,M,1,general,,,,Marta,madre,7000-0000,,efectivo,",
        "nuevo,Pedro,Gómez,01/02/2011,M,1,astronomia,,,,Marta,madre,7000-0000,,efectivo,",
        "nuevo,Pedro,Gómez,01/02/2011,M,1,general,,,Z,Marta,madre,7000-0000,,efectivo,",
        "nuevo,Pedro,Gómez,01/02/2011,M,1,general,,,,Marta,madre,7000-0000,,tarjeta,",
        "nuevo,Pedro,,01/02/2011,M,1,general,,,,Marta,madre,,,efectivo,",
    ]
    payload = _batch(headers, rows)
    body = client.post("/api/v1/admissions/batch/preview", headers=headers, json=payload).json()
    actions = [row["action"] for row in body["rows"]]
    assert actions == ["create"] + ["error"] * 6
    messages = [row["message"] for row in body["rows"][1:]]
    assert "se repite" in messages[0]
    assert "Fecha de nacimiento" in messages[1]
    assert "astronomia" in messages[2]
    assert "sección «Z»" in messages[3]
    assert "autorización" in messages[4]
    assert "apellidos" in messages[5] and "celular" in messages[5]

    blocked = client.post(
        "/api/v1/admissions/batch/apply", headers=headers,
        json={**payload, "preview_token": body["preview_token"]},
    )
    assert blocked.status_code == 422
    assert _students(client, headers) == []


def test_changed_batch_needs_new_preview(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    payload = _batch(headers, [ANA])
    token = client.post(
        "/api/v1/admissions/batch/preview", headers=headers, json=payload
    ).json()["preview_token"]
    changed = _batch(headers, [ANA.replace("Ana Sofía", "Ana")])
    resp = client.post(
        "/api/v1/admissions/batch/apply", headers=headers, json={**changed, "preview_token": token}
    )
    assert resp.status_code == 409


def test_existing_student_is_linked_and_bad_columns_rejected(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    client.post(
        "/api/v1/students", headers=headers,
        json={"student_number": "A-1", "first_name": "Ana Sofía", "last_name": "Martínez López",
              "birth_date": "2011-04-15"},
    )
    body = client.post(
        "/api/v1/admissions/batch/preview", headers=headers, json=_batch(headers, [ANA])
    ).json()
    [row] = body["rows"]
    assert row["action"] == "link"
    assert row["student_number"] == "A-1"

    bad = _batch(headers, [ANA])
    bad["csv_text"] = "nombre,apellido\nAna,López\n"
    resp = client.post("/api/v1/admissions/batch/preview", headers=headers, json=bad)
    assert resp.status_code == 422
    assert "plantilla" in resp.json()["error"]["message"]


def test_every_form_column_reaches_the_application(db_session, client, unique_suffix):
    from app.modules.admissions.bulk_columns import COLUMNS

    _, _, headers = _setup(db_session, unique_suffix)
    full = {
        "tipo_ingreso": "reingreso", "nombres": "Ana", "apellidos": "Ruiz", "nie": "123",
        "dui_estudiante": "", "fecha_nacimiento": "2011-04-15", "nacionalidad": "Salvadoreña",
        "sexo": "Femenino", "telefono_estudiante": "7000-1000", "correo_estudiante": "ana@example.com",
        "direccion": "Col. Centro", "departamento": "San Salvador", "municipio": "San Salvador Norte",
        "distrito": "Apopa", "zona": "Rural", "transporte": "otro", "transporte_otro": "Bicicleta",
        "centro_escolar_anterior": "CE Apopa", "ultimo_grado_aprobado": "9.º",
        "grado_seccion_actual": "9.º A", "grado": "primero", "bachillerato": "general",
        "opcion": "", "salud_condiciones": "Asma", "salud_medicamentos": "Inhalador",
        "salud_apoyos": "Ninguno", "padre_nombre": "Juan Ruiz", "padre_dui": "1",
        "padre_direccion": "Apopa", "padre_telefono": "7000-2000", "padre_lugar_trabajo": "Taller",
        "padre_ocupacion": "Mecánico", "madre_nombre": "Rosa", "madre_dui": "2",
        "madre_direccion": "Apopa", "madre_telefono": "7000-3000", "madre_lugar_trabajo": "Alcaldía",
        "madre_ocupacion": "Contadora", "vive_con": "otro", "vive_con_otro": "Abuela",
        "dependiente_economico": "Madre", "personas_hogar": "4", "estudiante_trabaja": "no",
        "estudiante_tiene_hijos": "No", "representante_es": "madre", "representante": "Rosa",
        "representante_dui": "01234567-8", "representante_parentesco": "",
        "representante_direccion": "Apopa", "representante_celular": "7000-3000",
        "representante_whatsapp": "sí", "representante_otro_telefono": "2200-0000",
        "representante_correo": "rosa@example.com", "representante_trabajo": "Alcaldía, contadora",
        "emergencia_nombre": "Tío Pedro", "emergencia_parentesco": "tío",
        "emergencia_telefono": "7000-4000", "autorizado1_nombre": "Pedro", "autorizado1_parentesco": "tío",
        "autorizado1_dui": "3", "autorizado2_nombre": "Lucía", "autorizado2_parentesco": "abuela",
        "autorizado2_dui": "", "autorizado3_nombre": "", "autorizado3_parentesco": "",
        "autorizado3_dui": "", "autorizado4_nombre": "", "autorizado4_parentesco": "",
        "autorizado4_dui": "", "firma_representante": "Rosa R.", "firma_estudiante": "Ana R.",
        "como_conocio": "Open House", "fecha_matricula": "01/12/2026", "expediente": "EXP-50",
        "seccion": "", "turno": "Vespertino", "documentacion": "pendiente",
        "documentos_pendientes": "Partida", "fecha_entrega_documentos": "15/01/2027",
        "forma_pago": "Efectivo", "autorizacion": "",
    }
    assert set(full) == {c.key for c in COLUMNS}
    payload = _batch(headers, [])
    payload["csv_text"] = ",".join(full) + "\n" + ",".join(f'"{v}"' for v in full.values()) + "\n"
    body = client.post("/api/v1/admissions/batch/preview", headers=headers, json=payload).json()
    assert body["rows"][0]["action"] == "create", body["rows"][0]
    applied = client.post(
        "/api/v1/admissions/batch/apply", headers=headers,
        json={**payload, "preview_token": body["preview_token"]},
    )
    assert applied.status_code == 200, applied.text
    [ficha] = client.get("/api/v1/admissions/applications", headers=headers).json()
    detail = client.get(f"/api/v1/admissions/applications/{ficha['id']}", headers=headers).json()
    form, use = detail["form"], detail["school_use"]
    assert form["entry_type"] == "reentry"
    assert form["student"]["sex"] == "F" and form["student"]["email"] == "ana@example.com"
    assert form["residence"]["zone"] == "rural" and form["residence"]["transport_other"] == "Bicicleta"
    assert form["health"]["medications"] == "Inhalador"
    assert form["family"]["father"]["occupation"] == "Mecánico"
    assert form["family"]["lives_with"] == "other" and form["family"]["household_members"] == 4
    assert form["family"]["student_works"] is False
    assert form["guardian"]["who"] == "mother" and form["guardian"]["whatsapp"] is True
    assert form["guardian"]["alt_phone"] == "2200-0000"
    assert form["emergency"]["phone"] == "7000-4000"
    assert [p["full_name"] for p in form["emergency"]["authorized_pickups"]] == ["Pedro", "Lucía"]
    assert form["declaration"]["guardian_signature_name"] == "Rosa R."
    assert form["how_heard"] == "open_house"
    assert use["file_number"] == "EXP-50" and use["shift"] == "Vespertino"
    assert use["documentation"] == "pending" and use["documents_due_date"] == "2027-01-15"
    assert use["enrollment_date"] == "2026-12-01"


def test_invalid_list_value_is_explained(db_session, client, unique_suffix):
    _, _, headers = _setup(db_session, unique_suffix)
    payload = _batch(headers, [])
    payload["csv_text"] = (
        "nombres,apellidos,fecha_nacimiento,sexo,grado,bachillerato,representante,"
        "representante_celular,zona\nAna,Ruiz,2011-01-01,F,1,general,Rosa,7000,montaña\n"
    )
    [row] = client.post(
        "/api/v1/admissions/batch/preview", headers=headers, json=payload
    ).json()["rows"]
    assert row["action"] == "error"
    assert "urbana o rural" in row["message"]
