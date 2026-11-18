from datetime import UTC, datetime
from decimal import Decimal

from app.modules.books.models import Book, BookPurchase
from app.modules.identity.models import StudentProfile
from app.modules.student_activity.router import SLOT_SECONDS
from tests import factories as f


def test_activity_deduplicates_tabs_and_tracks_reading_by_book(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Aula {unique_suffix}")
    other_school = f.create_school(db_session, f"Otro colegio {unique_suffix}")
    accounts = {}
    for name, role, target in [
        ("Ana", "student", school),
        ("Bea", "student", school),
        ("Admin", "school_admin", school),
        ("Externo", "school_admin", other_school),
    ]:
        user = f.create_user(db_session, display_name=name, cognito_sub=f"{name}-{unique_suffix}")
        f.add_membership(db_session, school=target, user=user, role_codes=[role])
        accounts[name] = f.auth_headers(user, school_id=target.id)
        if name == "Ana":
            profile = StudentProfile(school_id=school.id, user_id=user.id, student_number="A01")
            db_session.add(profile)
    book = Book(
        school_id=school.id,
        title="Lectura",
        price=Decimal("5.00"),
        file_storage_key="test/book.pdf",
    )
    db_session.add(book)
    db_session.commit()

    record_url = "/api/v1/student-activity/slots"
    report_url = f"/api/v1/students/{profile.id}/activity"
    now = int(datetime.now(UTC).timestamp())
    slot = now - now % SLOT_SECONDS - SLOT_SECONDS
    payload = {"started_at_epoch": slot}
    reading = {**payload, "book_id": str(book.id)}
    assert client.post(record_url, headers=accounts["Admin"], json=payload).status_code == 403
    assert client.post(record_url, headers=accounts["Ana"], json=reading).status_code == 404
    assert (
        client.post(
            record_url, headers=accounts["Ana"], json={"started_at_epoch": slot + SLOT_SECONDS * 2}
        ).status_code
        == 422
    )

    db_session.add(
        BookPurchase(
            school_id=school.id,
            student_id=profile.id,
            book_id=book.id,
            method="colecturia",
            status="paid",
            amount=book.price,
        )
    )
    db_session.commit()
    for sample in (payload, payload, reading, reading, payload, {"started_at_epoch": slot - 15}):
        response = client.post(record_url, headers=accounts["Ana"], json=sample)
        assert response.status_code == 204, response.text

    report = client.get(report_url, headers=accounts["Admin"])
    assert report.status_code == 200, report.text
    assert report.json()["active_seconds"] == 30
    assert report.json()["reading_seconds"] == 15
    assert report.json()["books"] == [
        {"book_id": str(book.id), "title": "Lectura", "reading_seconds": 15}
    ]
    assert client.get(report_url, headers=accounts["Ana"]).json() == report.json()
    assert client.get(report_url, headers=accounts["Bea"]).status_code == 404
    assert client.get(report_url, headers=accounts["Externo"]).status_code == 404
    assert (
        client.get(
            report_url,
            headers=accounts["Admin"],
            params={"from_date": "2000-01-01", "through_date": "2000-01-01"},
        ).json()["active_seconds"]
        == 0
    )
