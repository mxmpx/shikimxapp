from services import op_ed_service as themes


def test_theme_order_and_media(client, monkeypatch):
    index = themes._build_dataset_index(
        [
            {
                "anime": "Example",
                "type": "opening",
                "theme_number": 1,
                "original_theme_text": '"Second" by Artist (eps 20-37)',
                "video_id": "second",
            },
            {
                "anime": "Example",
                "type": "opening",
                "theme_number": 2,
                "original_theme_text": '1: "First" by Artist (eps 1-19)',
                "video_id": "first",
            },
            {
                "anime": "Example",
                "type": "ending",
                "theme_number": 1,
                "original_theme_text": '"First" by Artist (eps 1-19)',
            },
        ]
    )
    monkeypatch.setattr(themes, "_load_dataset_index", lambda: index)
    monkeypatch.setattr(
        themes,
        "_fetch_animethemes_media",
        lambda _: {
            ("opening", 2): {"title": "First", "direct_video_url": "first.webm"},
            ("opening", 1): {"title": "Second", "direct_video_url": "second.webm"},
            ("ending", 1): {"title": "Unrelated", "direct_video_url": "wrong.webm"},
        },
    )
    monkeypatch.setattr(
        themes,
        "_fetch_anisongdb_for_anime",
        lambda *_: [
            {"type": "opening", "number": 2, "title": "FIRST", "composer": "A"},
            {"type": "opening", "number": 1, "title": "Second", "composer": "B"},
        ],
    )
    themes._themes_ram_cache.clear()
    url = "/api/anime/993322/themes?name=Example"
    data = client.get(url).get_json()
    assert [
        (s["number"], s["video_id"], s["direct_video_url"], s["composer"])
        for s in data["openings"]
    ] == [(1, "first", "first.webm", "A"), (2, "second", "second.webm", "B")]
    assert not data["endings"][0].get("direct_video_url")
    themes._themes_ram_cache.clear()
    monkeypatch.setattr(themes, "_load_dataset_index", lambda: None)
    assert client.get(url).get_json() == data


def test_ending_order_without_explicit_numbers():
    index = themes._build_dataset_index(
        [
            {
                "anime": "Example",
                "type": "ending",
                "theme_number": n,
                "original_theme_text": f'"Song {ep}" by Artist (eps {ep}-24)',
            }
            for n, ep in [(1, 13), (2, 1)]
        ]
    )
    assert [(s["number"], s["title"]) for s in index["example"]] == [
        (1, "Song 1"),
        (2, "Song 13"),
    ]
    assert themes._song_key("Zetsubō Billy") == themes._song_key("Zetsubou Billy")
