def test_continue_watching_round_trip_on_second_device(app):
    first, second = app.test_client(), app.test_client()
    for device in (first, second):
        with device.session_transaction() as session:
            session["user_id"] = 7123
    item = {
        "id": 42, "title": "Test", "episode": 3, "time": 321, "duration": 1400,
        "translation": "AniLibria", "updated_at": "2026-12-21T15:00:00.000Z",
    }
    response = first.post(
        "/api/continue_watching", json=item,
        headers={"X-Requested-With": "XMLHttpRequest"},
    )
    assert response.status_code == 200
    result = second.get("/api/continue_watching").get_json()
    assert len(result) == 1
    for key, value in item.items():
        assert result[0][key] == value
