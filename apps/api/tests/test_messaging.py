from tests import factories as f


def test_direct_messages_are_scoped_to_active_students_and_participants(
    db_session, client, unique_suffix
):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Local {unique_suffix}")
    other_school = f.create_school(db_session, f"Otro {unique_suffix}")
    accounts = {}
    for name, target, role in [
        ("Ana", school, "student"),
        ("Bea", school, "student"),
        ("Celia", school, "student"),
        ("Docente", school, "teacher"),
        ("Externa", other_school, "student"),
    ]:
        user = f.create_user(db_session, display_name=name, cognito_sub=f"{name}-{unique_suffix}")
        f.add_membership(db_session, school=target, user=user, role_codes=[role])
        accounts[name] = user, f.auth_headers(user, school_id=target.id)
    db_session.commit()

    ana, ana_headers = accounts["Ana"]
    bea, bea_headers = accounts["Bea"]
    _, celia_headers = accounts["Celia"]
    _, teacher_headers = accounts["Docente"]
    external, _ = accounts["Externa"]
    thread = f"/api/v1/messages/threads/{bea.id}"
    contacts = "/api/v1/messages/contacts"

    assert client.get(contacts, headers=teacher_headers).status_code == 403
    assert client.post(thread, headers=ana_headers, json={"body": "  "}).status_code == 422
    assert (
        client.post(
            f"/api/v1/messages/threads/{external.id}", headers=ana_headers, json={"body": "Hola"}
        ).status_code
        == 404
    )

    sent = client.post(thread, headers=ana_headers, json={"body": " Hola Bea "})
    assert sent.status_code == 201, sent.text
    message = sent.json()
    assert message["body"] == "Hola Bea"
    assert message["sender_id"] == str(ana.id)

    received = client.get(f"/api/v1/messages/threads/{ana.id}", headers=bea_headers)
    assert received.json() == {"messages": [message], "next_before": None}
    assert client.get(thread, headers=celia_headers).json()["messages"] == []
    assert (
        client.get(thread, headers=celia_headers, params={"before": message["id"]}).status_code
        == 404
    )

    directory = client.get(contacts, headers=bea_headers)
    assert directory.status_code == 200, directory.text
    assert {item["display_name"] for item in directory.json()} == {"Ana", "Celia"}
    assert directory.json()[0]["last_message_at"] == message["created_at"]


def test_course_group_is_separate_from_posts_and_visible_to_enrolled_students(
    db_session, client, unique_suffix
):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    headers = {}
    for name, role in [
        ("Admin", "school_admin"),
        ("Ana", "student"),
        ("Bea", "student"),
        ("Celia", "student"),
    ]:
        user = f.create_user(db_session, display_name=name, cognito_sub=f"{name}-{unique_suffix}")
        f.add_membership(db_session, school=school, user=user, role_codes=[role])
        if name in {"Ana", "Bea"}:
            f.enroll_student(
                db_session,
                school=school,
                structure=structure,
                student_user=user,
                student_number=f"{name}-{unique_suffix}",
            )
        headers[name] = f.auth_headers(user, school_id=school.id)
    db_session.commit()

    course_id = structure["course"].id
    group = f"/api/v1/messages/courses/{course_id}"
    posts = f"/api/v1/courses/{course_id}/posts"
    sent = client.post(group, headers=headers["Admin"], json={"body": "Hola a toda la clase"})
    assert sent.status_code == 201, sent.text
    assert sent.json()["sender_name"] == "Admin"
    for student in ("Ana", "Bea"):
        feed = client.get(group, headers=headers[student])
        assert feed.json()["messages"] == [sent.json()]
    reply = client.post(group, headers=headers["Ana"], json={"body": "Gracias"})
    assert reply.status_code == 201, reply.text
    assert client.get(group, headers=headers["Celia"]).status_code == 404
    assert client.post(group, headers=headers["Celia"], json={"body": "Hola"}).status_code == 404
    assert client.get(posts, headers=headers["Bea"]).json() == []
    assert client.post(posts, headers=headers["Ana"], json={"body": "Hola"}).status_code == 403
