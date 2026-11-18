"""Sincronizar el calendario de un curso con Google Calendar (sección nueva):
conectar/desconectar la cuenta de Google de un usuario, y sincronizar/
desincronizar un curso puntual hacia un calendario secundario dedicado. Las
llamadas HTTP reales a Google se mockean (`google_client`) — ningún test habla
con la red."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.core.config import get_settings
from app.modules.calendar_sync import repository as calendar_sync_repo
from app.modules.calendar_sync import service as calendar_sync_service
from app.modules.calendar_sync.crypto import encrypt_token
from app.modules.calendar_sync.models import GoogleCalendarConnection
from tests import factories as f


def _with_google_credentials():
    settings = get_settings()
    original = (settings.google_client_id, settings.google_client_secret)
    settings.google_client_id = "test-client-id.apps.googleusercontent.com"
    settings.google_client_secret = "test-client-secret"
    return settings, original


def _restore_google_credentials(settings, original) -> None:
    settings.google_client_id, settings.google_client_secret = original


def _connect_fake_google_account(db_session, school, user, unique_suffix) -> None:
    settings = get_settings()
    db_session.add(
        GoogleCalendarConnection(
            user_id=user.id,
            google_email=f"{unique_suffix}@gmail.com",
            access_token=encrypt_token("fake-access-token", settings.google_token_encryption_key),
            refresh_token=encrypt_token("fake-refresh-token", settings.google_token_encryption_key),
            token_expires_at=datetime.now(UTC) + timedelta(hours=1),
            scope="openid email https://www.googleapis.com/auth/calendar",
        )
    )
    db_session.commit()


def test_connect_disabled_without_google_credentials(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    db_session.commit()

    resp = client.post(
        "/api/v1/me/google-calendar/connect",
        headers=f.auth_headers(admin, school_id=school.id),
        json={},
    )
    assert resp.status_code == 422, resp.text


def test_connect_returns_authorize_url_and_pending_state(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    db_session.commit()

    settings, original = _with_google_credentials()
    try:
        resp = client.post(
            "/api/v1/me/google-calendar/connect",
            headers=f.auth_headers(admin, school_id=school.id),
            json={"return_to": "/courses/abc?tab=calendario"},
        )
        assert resp.status_code == 200, resp.text
        authorize_url = resp.json()["authorize_url"]
        assert "accounts.google.com" in authorize_url
        assert "client_id=test-client-id" in authorize_url
    finally:
        _restore_google_credentials(settings, original)


def test_oauth_callback_completes_connection_and_redirects(db_session, client, unique_suffix, monkeypatch):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    db_session.commit()

    calendar_sync_repo.create_oauth_state(
        db_session, state="test-state-123", user_id=admin.id, return_to="/perfil?ok=1"
    )
    db_session.commit()

    monkeypatch.setattr(
        calendar_sync_service.google_client,
        "exchange_code",
        lambda settings, code: {
            "access_token": "fresh-access",
            "refresh_token": "fresh-refresh",
            "expires_in": 3600,
            "scope": "openid email https://www.googleapis.com/auth/calendar",
        },
    )
    monkeypatch.setattr(
        calendar_sync_service.google_client,
        "get_userinfo_email",
        lambda access_token: "docente.demo@gmail.com",
    )

    resp = client.get(
        "/oauth/google/callback",
        params={"code": "fake-code", "state": "test-state-123"},
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert resp.headers["location"].endswith("/perfil?ok=1")

    status_resp = client.get(
        "/api/v1/me/google-calendar", headers=f.auth_headers(admin, school_id=school.id)
    )
    assert status_resp.status_code == 200, status_resp.text
    assert status_resp.json() == {"connected": True, "google_email": "docente.demo@gmail.com"}


def test_oauth_callback_with_unknown_state_redirects_with_error(db_session, client):
    resp = client.get(
        "/oauth/google/callback",
        params={"code": "fake-code", "state": "does-not-exist"},
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert "google_error=1" in resp.headers["location"]


def test_sync_requires_google_connection(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    db_session.commit()

    resp = client.post(
        f"/api/v1/courses/{structure['course'].id}/google-sync",
        headers=f.auth_headers(admin, school_id=school.id),
    )
    assert resp.status_code == 422, resp.text


def test_sync_creates_calendar_and_inserts_events(db_session, client, unique_suffix, monkeypatch):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    _connect_fake_google_account(db_session, school, admin, unique_suffix)
    db_session.commit()
    course_id = structure["course"].id
    headers = f.auth_headers(admin, school_id=school.id)

    client.post(
        f"/api/v1/courses/{course_id}/calendar-events",
        headers=headers,
        json={"title": "Examen", "event_date": "2026-03-15", "event_time": "10:00"},
    )
    client.patch(f"/api/v1/courses/{course_id}", headers=headers, json={"modality": "presencial"})
    client.put(
        f"/api/v1/courses/{course_id}/schedule",
        headers=headers,
        json={"slots": [{"weekday": 0, "start_time": "07:00", "end_time": "08:00"}]},
    )

    created_calendars = []
    inserted_events = []
    deleted_calendars = []
    monkeypatch.setattr(
        calendar_sync_service.google_client,
        "create_calendar",
        lambda access_token, summary: created_calendars.append(summary) or f"cal-{len(created_calendars)}",
    )
    monkeypatch.setattr(
        calendar_sync_service.google_client,
        "insert_event",
        lambda access_token, calendar_id, event: inserted_events.append((calendar_id, event)),
    )
    monkeypatch.setattr(
        calendar_sync_service.google_client,
        "delete_calendar",
        lambda access_token, calendar_id: deleted_calendars.append(calendar_id),
    )

    sync_resp = client.post(f"/api/v1/courses/{course_id}/google-sync", headers=headers)
    assert sync_resp.status_code == 200, sync_resp.text
    assert sync_resp.json()["synced"] is True
    assert len(created_calendars) == 1
    # Un evento por la fecha importante y uno (recurrente) por la franja de
    # horario; sin tareas publicadas todavía.
    assert len(inserted_events) == 2
    assert deleted_calendars == []

    status_resp = client.get(f"/api/v1/courses/{course_id}/google-sync", headers=headers)
    assert status_resp.json()["synced"] is True

    # Sincronizar de nuevo reconstruye desde cero: borra el calendario anterior.
    second_sync = client.post(f"/api/v1/courses/{course_id}/google-sync", headers=headers)
    assert second_sync.status_code == 200, second_sync.text
    assert deleted_calendars == ["cal-1"]
    assert len(created_calendars) == 2

    unsync_resp = client.delete(f"/api/v1/courses/{course_id}/google-sync", headers=headers)
    assert unsync_resp.status_code == 204, unsync_resp.text
    assert deleted_calendars == ["cal-1", "cal-2"]

    final_status = client.get(f"/api/v1/courses/{course_id}/google-sync", headers=headers)
    assert final_status.json()["synced"] is False


def test_disconnect_tears_down_course_syncs(db_session, client, unique_suffix, monkeypatch):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    _connect_fake_google_account(db_session, school, admin, unique_suffix)
    db_session.commit()
    headers = f.auth_headers(admin, school_id=school.id)
    course_id = structure["course"].id

    monkeypatch.setattr(
        calendar_sync_service.google_client, "create_calendar", lambda access_token, summary: "cal-x"
    )
    monkeypatch.setattr(
        calendar_sync_service.google_client, "insert_event", lambda access_token, calendar_id, event: None
    )
    deleted_calendars = []
    monkeypatch.setattr(
        calendar_sync_service.google_client,
        "delete_calendar",
        lambda access_token, calendar_id: deleted_calendars.append(calendar_id),
    )
    monkeypatch.setattr(calendar_sync_service.google_client, "revoke_token", lambda token: None)

    client.post(f"/api/v1/courses/{course_id}/google-sync", headers=headers)

    disconnect_resp = client.delete("/api/v1/me/google-calendar", headers=headers)
    assert disconnect_resp.status_code == 204, disconnect_resp.text
    assert deleted_calendars == ["cal-x"]

    status_resp = client.get("/api/v1/me/google-calendar", headers=headers)
    assert status_resp.json() == {"connected": False, "google_email": None}
