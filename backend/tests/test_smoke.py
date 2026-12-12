"""Testes de fumaça do MOL-76: o app sobe, responde e o dado salvo sobrevive a reiniciar."""
from fastapi.testclient import TestClient

from app.main import app


def first_item_id(client: TestClient) -> str:
    nodes = client.get("/api/roadmap").json()["nodes"]
    return nodes[0]["items"][0]["id"]


def test_health_and_main_endpoints():
    with TestClient(app) as client:
        assert client.get("/api/health").json() == {"ok": True}
        for path in ("/api/roadmap", "/api/summary", "/api/calendar", "/api/sessions"):
            assert client.get(path).status_code == 200, path


def test_saved_data_survives_restart():
    with TestClient(app) as client:
        item_id = first_item_id(client)
        assert client.put(f"/api/items/{item_id}/status", json={"status": "done"}).status_code == 200
        day = client.get("/api/summary").json()["today"]
        assert client.post("/api/sessions", json={"day": day, "minutes": 25}).status_code == 201

    # Novo ciclo de vida = app reiniciado (roda init_db de novo sobre o mesmo banco).
    with TestClient(app) as client:
        items = {it["id"]: it for n in client.get("/api/roadmap").json()["nodes"] for it in n["items"]}
        assert items[item_id]["status"] == "done"
        minutes = sum(s["minutes"] for s in client.get("/api/sessions").json())
        assert minutes >= 25


def test_rejects_unknown_status():
    with TestClient(app) as client:
        item_id = first_item_id(client)
        assert client.put(f"/api/items/{item_id}/status", json={"status": "xyz"}).status_code == 422
