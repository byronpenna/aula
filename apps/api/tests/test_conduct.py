from datetime import date

from app.modules.conduct import service as conduct_service
from tests import factories as f

DAY = date(2026, 11, 2)


def _setup(db_session, suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {suffix}")
    conduct_service.ensure_default_catalog(db_session, school.id)
    structure = f.create_academic_structure(db_session, school)
    course = structure["course"]

    def member(name, roles):
        user = f.create_user(db_session, display_name=name, cognito_sub=f"{name}-{suffix}")
        f.add_membership(db_session, school=school, user=user, role_codes=roles)
        return user

    admin = member("admin", ["school_admin"])
    teacher = member("teacher", ["teacher"])
    f.assign_teacher(db_session, school=school, course=course, teacher_user=teacher)
    other_teacher = member("other-teacher", ["teacher"])
    student = member("ana", ["student"])
    profile = f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=student,
        student_number=f"ST-{suffix}",
    )["profile"]
    other_student = member("bea", ["student"])
    f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=other_student,
        student_number=f"ST2-{suffix}",
    )
    guardian = member("guardian", ["guardian"])
    f.link_guardian(db_session, school=school, guardian_user=guardian, student_profile=profile)
    unlinked = member("unlinked", ["guardian"])
    db_session.commit()
    h = lambda user: f.auth_headers(user, school_id=school.id)  # noqa: E731
    return {
        "school": school,
        "course": course,
        "profile": profile,
        "admin": h(admin),
        "teacher": h(teacher),
        "other_teacher": h(other_teacher),
        "student": h(student),
        "other_student": h(other_student),
        "guardian": h(guardian),
        "unlinked": h(unlinked),
    }


def _codes(client, headers):
    response = client.get("/api/v1/conduct/codes", headers=headers)
    assert response.status_code == 200, response.text
    return {code["code"]: code for code in response.json()}


def _report(client, ctx, code_id, headers=None, **extra):
    body = {"code_id": code_id, "occurred_on": DAY.isoformat(), "course_id": str(ctx["course"].id)}
    body.update(extra)
    return client.post(
        f"/api/v1/students/{ctx['profile'].id}/conduct",
        json=body,
        headers=headers or ctx["teacher"],
    )


def test_catalog_is_seeded_and_teacher_sees_only_applicable_codes(
    client, db_session, unique_suffix
):
    ctx = _setup(db_session, unique_suffix)
    admin_codes = _codes(client, ctx["admin"])
    assert {"L-01", "M-01", "G-01", "M-AC", "G-AC"} <= admin_codes.keys()
    assert admin_codes["M-AC"]["system_key"] == "escalation_to_moderate"
    teacher_codes = _codes(client, ctx["teacher"])
    assert "M-AC" not in teacher_codes and "G-AC" not in teacher_codes
    assert "G-01" in teacher_codes
    measures = client.get("/api/v1/conduct/measures", headers=ctx["admin"])
    assert measures.status_code == 200 and len(measures.json()) == 8
    assert client.get("/api/v1/conduct/measures", headers=ctx["teacher"]).status_code == 403


def test_teacher_registers_severe_fault_in_own_course(client, db_session, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    codes = _codes(client, ctx["teacher"])
    response = _report(client, ctx, codes["G-01"]["id"], description="Golpeó a un compañero")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["report"]["severity"] == "severe"
    assert body["report"]["code_label"].startswith("G-01")
    assert body["report"]["status"] == "open"
    assert body["escalations"] == []

    # Otro docente no administra el curso.
    assert _report(client, ctx, codes["L-01"]["id"], ctx["other_teacher"]).status_code == 403
    # El docente debe indicar el curso.
    assert _report(client, ctx, codes["L-01"]["id"], course_id=None).status_code == 422
    # No se puede aplicar a mano una falta de acumulación.
    system = _codes(client, ctx["admin"])["M-AC"]["id"]
    assert _report(client, ctx, system, ctx["admin"]).status_code == 422
    # Fecha futura.
    assert _report(client, ctx, codes["L-01"]["id"], occurred_on="2099-01-01").status_code == 422
    # Un alumno no puede registrar faltas.
    assert _report(client, ctx, codes["L-01"]["id"], ctx["student"]).status_code == 403


def test_admin_can_register_without_course(client, db_session, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    codes = _codes(client, ctx["admin"])
    response = _report(client, ctx, codes["M-04"]["id"], ctx["admin"], course_id=None)
    assert response.status_code == 201, response.text
    assert response.json()["report"]["course_id"] is None


def test_three_minor_become_moderate_and_three_moderate_become_severe(
    client, db_session, unique_suffix
):
    ctx = _setup(db_session, unique_suffix)
    minor = _codes(client, ctx["teacher"])["L-01"]["id"]
    escalations = []
    for _ in range(9):
        response = _report(client, ctx, minor)
        assert response.status_code == 201, response.text
        escalations.extend(response.json()["escalations"])

    assert [e["severity"] for e in escalations] == ["moderate", "moderate", "moderate", "severe"]
    assert all(e["source"] == "automatic" for e in escalations)
    assert escalations[0]["code_label"].startswith("M-AC")
    assert escalations[-1]["code_label"].startswith("G-AC")

    history = client.get(f"/api/v1/students/{ctx['profile'].id}/conduct", headers=ctx["admin"])
    assert history.json()["counts"] == {"minor": 9, "moderate": 3, "severe": 1}


def test_voiding_an_accumulated_fault_voids_the_escalation_and_frees_the_rest(
    client, db_session, unique_suffix
):
    ctx = _setup(db_session, unique_suffix)
    minor = _codes(client, ctx["teacher"])["L-02"]["id"]
    first = _report(client, ctx, minor).json()["report"]
    _report(client, ctx, minor)
    escalation = _report(client, ctx, minor).json()["escalations"][0]

    voided = client.post(
        f"/api/v1/conduct/reports/{first['id']}/void",
        json={"reason": "Registro duplicado"},
        headers=ctx["admin"],
    )
    assert voided.status_code == 200, voided.text
    history = client.get(f"/api/v1/students/{ctx['profile'].id}/conduct", headers=ctx["admin"])
    by_id = {r["id"]: r for r in history.json()["reports"]}
    assert by_id[escalation["id"]]["status"] == "voided"
    assert history.json()["counts"] == {"minor": 2, "moderate": 0, "severe": 0}

    # Las dos faltas liberadas se suman a una nueva para volver a acumular.
    again = _report(client, ctx, minor).json()["escalations"]
    assert len(again) == 1 and again[0]["severity"] == "moderate"


def test_voiding_an_escalation_directly_keeps_its_sources_consumed(
    client, db_session, unique_suffix
):
    ctx = _setup(db_session, unique_suffix)
    minor = _codes(client, ctx["teacher"])["L-03"]["id"]
    for _ in range(2):
        _report(client, ctx, minor)
    escalation = _report(client, ctx, minor).json()["escalations"][0]
    response = client.post(
        f"/api/v1/conduct/reports/{escalation['id']}/void",
        json={"reason": "Se decidió no sancionar"},
        headers=ctx["admin"],
    )
    assert response.status_code == 200
    history = client.get(f"/api/v1/students/{ctx['profile'].id}/conduct", headers=ctx["admin"])
    assert history.json()["counts"] == {"minor": 3, "moderate": 0, "severe": 0}
    assert all(r["status"] != "open" or r["severity"] == "minor" for r in history.json()["reports"])
    # Una cuarta leve no genera otra acumulación con las tres anteriores.
    assert _report(client, ctx, minor).json()["escalations"] == []


def test_resolve_with_measure_and_only_managers(client, db_session, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    report = _report(client, ctx, _codes(client, ctx["teacher"])["M-02"]["id"]).json()["report"]
    measure = client.get("/api/v1/conduct/measures", headers=ctx["admin"]).json()[3]
    url = f"/api/v1/conduct/reports/{report['id']}/resolve"
    body = {"measure_id": measure["id"], "notes": "Reunión el lunes"}
    assert client.post(url, json=body, headers=ctx["teacher"]).status_code == 403
    response = client.post(url, json=body, headers=ctx["admin"])
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "resolved"
    assert response.json()["measure_name"] == measure["name"]
    assert client.post(url, json=body, headers=ctx["admin"]).status_code == 409


def test_visibility_for_student_guardian_and_others(client, db_session, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    codes = _codes(client, ctx["teacher"])
    kept = _report(client, ctx, codes["L-04"]["id"]).json()["report"]
    gone = _report(client, ctx, codes["L-05"]["id"]).json()["report"]
    client.post(
        f"/api/v1/conduct/reports/{gone['id']}/void", json={"reason": "Error"}, headers=ctx["admin"]
    )
    url = f"/api/v1/students/{ctx['profile'].id}/conduct"

    for who in ("student", "guardian"):
        response = client.get(url, headers=ctx[who])
        assert response.status_code == 200, (who, response.text)
        assert [r["id"] for r in response.json()["reports"]] == [kept["id"]]
    staff = client.get(url, headers=ctx["teacher"]).json()["reports"]
    assert {r["id"] for r in staff} == {kept["id"], gone["id"]}

    mine = client.get("/api/v1/me/conduct", headers=ctx["student"])
    assert mine.status_code == 200 and [r["id"] for r in mine.json()["reports"]] == [kept["id"]]
    assert client.get("/api/v1/me/conduct", headers=ctx["guardian"]).status_code == 404

    for who in ("unlinked", "other_student", "other_teacher"):
        assert client.get(url, headers=ctx[who]).status_code == 404, who


def test_guardian_is_notified_of_severe_faults_only(client, db_session, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    codes = _codes(client, ctx["teacher"])
    _report(client, ctx, codes["L-01"]["id"])
    severe = _report(client, ctx, codes["G-03"]["id"]).json()["report"]
    feed = client.get("/api/v1/notifications", headers=ctx["guardian"])
    assert feed.status_code == 200, feed.text
    conduct = [n for n in feed.json()["items"] if n["kind"] == "conduct"]
    assert [n["key"] for n in conduct] == [f"conduct:{severe['id']}"]
    unlinked = client.get("/api/v1/notifications", headers=ctx["unlinked"]).json()["items"]
    assert not [n for n in unlinked if n["kind"] == "conduct"]


def test_catalog_management(client, db_session, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    codes = _codes(client, ctx["admin"])
    system = codes["G-AC"]["id"]
    renamed = client.patch(
        f"/api/v1/conduct/codes/{system}",
        json={"title": "Reincidencia en faltas medias"},
        headers=ctx["admin"],
    )
    assert renamed.status_code == 200 and renamed.json()["title"] == "Reincidencia en faltas medias"
    for change in ({"severity": "minor"}, {"status": "archived"}, {"code": "X-1"}):
        response = client.patch(
            f"/api/v1/conduct/codes/{system}", json=change, headers=ctx["admin"]
        )
        assert response.status_code == 422, change

    created = client.post(
        "/api/v1/conduct/codes",
        json={"code": "l-10", "severity": "minor", "title": "Masticar chicle en clase"},
        headers=ctx["admin"],
    )
    assert created.status_code == 201 and created.json()["code"] == "L-10"
    duplicate = client.post(
        "/api/v1/conduct/codes",
        json={"code": "L-10", "severity": "minor", "title": "Otra"},
        headers=ctx["admin"],
    )
    assert duplicate.status_code == 409
    assert (
        client.post(
            "/api/v1/conduct/codes",
            json={"code": "L-11", "severity": "minor", "title": "Nueva"},
            headers=ctx["teacher"],
        ).status_code
        == 403
    )

    archived = client.patch(
        f"/api/v1/conduct/codes/{created.json()['id']}",
        json={"status": "archived"},
        headers=ctx["admin"],
    )
    assert archived.status_code == 200
    assert "L-10" not in _codes(client, ctx["teacher"])
    assert _report(client, ctx, created.json()["id"]).status_code == 422


def test_reports_listing_and_school_isolation(client, db_session, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    _report(client, ctx, _codes(client, ctx["teacher"])["G-06"]["id"])

    listing = client.get("/api/v1/conduct/reports?severity=severe", headers=ctx["admin"])
    assert listing.status_code == 200 and listing.json()["total"] == 1
    by_course = client.get(
        f"/api/v1/conduct/reports?course_id={ctx['course'].id}", headers=ctx["teacher"]
    )
    assert by_course.status_code == 200 and by_course.json()["total"] == 1
    assert client.get("/api/v1/conduct/reports", headers=ctx["teacher"]).status_code == 422
    assert (
        client.get(
            f"/api/v1/conduct/reports?course_id={ctx['course'].id}", headers=ctx["other_teacher"]
        ).status_code
        == 403
    )

    other = _setup(db_session, unique_suffix + "x")
    foreign = client.get(f"/api/v1/students/{ctx['profile'].id}/conduct", headers=other["admin"])
    assert foreign.status_code == 404
    assert client.get("/api/v1/conduct/reports", headers=other["admin"]).json()["total"] == 0
