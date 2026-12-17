"""Testes dos postos próximos (OpenStreetMap + preços informados)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

import custom_components.fuel_prices as integration
from custom_components.fuel_prices import sensor, station_coordinator
from custom_components.fuel_prices.const import DOMAIN, STATION_FUELS
from custom_components.fuel_prices.stations import (
    address_from_nominatim,
    brand_initials,
    brand_style,
    build_overpass_query,
    haversine_km,
    merge_address,
    needs_geocoding,
    normalize_brand,
    parse_overpass,
    parse_price,
    station_name,
    validate_fuel,
)

COMPONENT_DIR = Path(__file__).resolve().parents[1] / "custom_components" / DOMAIN

HOME = (-28.4713, -49.0144)

# Recorte real do Overpass ao redor do centro de Tubarão (dez/2026).
OVERPASS = {
    "elements": [
        {
            "type": "node",
            "id": 5419081864,
            "lat": -28.4832,
            "lon": -49.0344,
            "tags": {
                "amenity": "fuel",
                "name": "Posto São Marcos",
                "brand": "Shell",
                "addr:street": "Avenida Severiano Albino Corrêa",
                "addr:housenumber": "520",
                "addr:suburb": "Fábio Silva",
            },
        },
        {
            "type": "way",
            "id": 571445141,
            "center": {"lat": -28.47, "lon": -49.0143},
            "tags": {"amenity": "fuel", "name": "Posto Fera", "brand": "Independent"},
        },
        {
            "type": "node",
            "id": 7160178191,
            "lat": -28.4627,
            "lon": -49.0217,
            "tags": {"amenity": "fuel", "brand": "Posto Pégasus"},
        },
        {
            "type": "node",
            "id": 9507675017,
            "lat": -28.4682,
            "lon": -48.9928,
            "tags": {"amenity": "fuel", "brand": "Ipiranga"},
        },
        {
            "type": "node",
            "id": 9731203697,
            "lat": -28.4761,
            "lon": -49.0303,
            "tags": {"amenity": "fuel"},
        },
        # Sem coordenada: precisa ser ignorado.
        {"type": "way", "id": 1, "tags": {"amenity": "fuel"}},
        # Duplicado: precisa aparecer uma vez só.
        {
            "type": "node",
            "id": 9731203697,
            "lat": -28.4761,
            "lon": -49.0303,
            "tags": {"amenity": "fuel"},
        },
    ]
}


class TestDistance:
    def test_same_point_is_zero(self) -> None:
        assert haversine_km(*HOME, *HOME) == 0

    def test_known_distance(self) -> None:
        # Tubarão -> Florianópolis: ~105 km em linha reta.
        assert haversine_km(*HOME, -27.595, -48.548) == pytest.approx(107, abs=3)


def test_overpass_query_uses_meters_and_every_osm_kind() -> None:
    query = build_overpass_query(-28.47131, -49.01444, 5.5)
    assert "around:5500,-28.47131,-49.01444" in query
    assert query.startswith("[out:json]")
    assert 'nwr["amenity"="fuel"]' in query
    assert "out center tags" in query


class TestNames:
    @pytest.mark.parametrize(
        ("tags", "expected"),
        [
            ({"name": "Posto Fera", "brand": "Shell"}, "Posto Fera"),
            ({"brand": "Ipiranga"}, "Posto Ipiranga"),
            ({"name": "Shell", "brand": "Shell"}, "Posto Shell"),
            ({"brand": "Posto Pégasus"}, "Posto Pégasus"),
            ({"name": "Posto de Combustivel"}, "Posto de Combustivel"),
            ({}, "Posto sem nome"),
            ({"brand": "Independent"}, "Posto sem nome"),
        ],
    )
    def test_station_name(self, tags: dict, expected: str) -> None:
        assert station_name(tags) == expected

    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("Independent", None),
            ("Vibra Energia", "Petrobras"),
            ("Shell", "Shell"),
            (None, None),
        ],
    )
    def test_brand(self, raw: str | None, expected: str | None) -> None:
        assert normalize_brand(raw) == expected


class TestParseOverpass:
    def test_sorted_by_distance_and_deduplicated(self) -> None:
        stations = parse_overpass(OVERPASS, *HOME, limit=50)
        ids = [s["id"] for s in stations]
        assert len(ids) == len(set(ids)) == 5
        distances = [s["distance_km"] for s in stations]
        assert distances == sorted(distances)
        assert stations[0]["name"] == "Posto Fera"  # 140 m da casa

    def test_way_uses_center(self) -> None:
        fera = parse_overpass(OVERPASS, *HOME, limit=50)[0]
        assert fera["id"] == "way_571445141"
        assert fera["latitude"] == -28.47
        assert fera["brand"] is None  # bandeira branca

    def test_address_from_osm_tags(self) -> None:
        marcos = next(
            s
            for s in parse_overpass(OVERPASS, *HOME, limit=50)
            if s["id"] == "node_5419081864"
        )
        assert marcos["address"] == {
            "street": "Avenida Severiano Albino Corrêa, 520",
            "district": "Fábio Silva",
            "city": None,
        }
        assert not needs_geocoding(marcos["address"])

    def test_limit(self) -> None:
        assert len(parse_overpass(OVERPASS, *HOME, limit=2)) == 2

    def test_empty_payload(self) -> None:
        assert parse_overpass({}, *HOME, limit=10) == []


class TestAddress:
    def test_nominatim(self) -> None:
        payload = {
            "address": {
                "road": "Rua Sílvio Burigo",
                "suburb": "Oficinas",
                "town": "Tubarão",
            }
        }
        assert address_from_nominatim(payload) == {
            "street": "Rua Sílvio Burigo",
            "district": "Oficinas",
            "city": "Tubarão",
        }

    def test_merge_keeps_osm_and_fills_gaps(self) -> None:
        osm = {"street": "SC-370", "district": None, "city": None}
        nom = {"street": "Rodovia SC-370", "district": "São Martinho", "city": "X"}
        assert merge_address(osm, nom) == {
            "street": "SC-370",
            "district": "São Martinho",
            "city": "X",
        }
        assert merge_address(osm, None) == osm

    def test_needs_geocoding_without_street_or_district(self) -> None:
        assert needs_geocoding({"street": None, "district": "Centro"})
        assert needs_geocoding({"street": "Rua A", "district": None})


class TestPrice:
    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            (5.89, 5.89),
            ("5,89", 5.89),
            ("R$ 6,299", 6.299),
            ("6.29", 6.29),
            (4, 4.0),
        ],
    )
    def test_accepts_brazilian_formats(self, raw, expected: float) -> None:
        assert parse_price(raw) == expected

    @pytest.mark.parametrize("raw", ["", "abc", 589, 0, -1, True, float("nan")])
    def test_rejects_typos_and_garbage(self, raw) -> None:
        with pytest.raises(ValueError):
            parse_price(raw)

    def test_fuel_validation(self) -> None:
        assert validate_fuel("etanol") == "etanol"
        with pytest.raises(ValueError):
            validate_fuel("querosene")


def test_radius_zero_or_invalid_disables_stations() -> None:
    def entry(data: dict):
        return type("Entry", (), {"data": data, "options": {}})()

    assert station_coordinator.stations_radius(entry({})) == 0
    assert station_coordinator.stations_radius(entry({"stations_radius_km": "x"})) == 0
    assert station_coordinator.stations_radius(entry({"stations_radius_km": 5})) == 5


def test_integration_exposes_services_and_card() -> None:
    assert integration.CARD_FILE.name == "postos-card.js"
    assert integration.CARD_FILE.is_file()
    assert callable(integration.async_setup)


def test_map_label_is_brazilian_currency() -> None:
    assert sensor._brl(5.899) == "5,90"
    assert sensor._brl(None) == "–"


def test_station_fuels_have_labels_in_every_language() -> None:
    for locale in ("en", "pt-BR"):
        data = json.loads(
            (COMPONENT_DIR / "translations" / f"{locale}.json").read_text("utf-8")
        )
        assert set(data["selector"]["station_fuel"]["options"]) == set(STATION_FUELS)


def test_services_yaml_lists_every_station_fuel() -> None:
    text = (COMPONENT_DIR / "services.yaml").read_text("utf-8")
    for fuel in STATION_FUELS:
        assert f"- {fuel}" in text


def test_card_ships_with_the_integration() -> None:
    card = COMPONENT_DIR / "www" / "postos-card.js"
    source = card.read_text("utf-8")
    assert 'customElements.define("postos-card"' in source
    assert "fuel_prices_station" in source
    # Nunca alert/confirm do navegador: a edição é por janela própria.
    assert "alert(" not in source and "confirm(" not in source


def test_map_label_falls_back_to_brand_initials() -> None:
    assert brand_initials("Ipiranga") == "I"
    assert brand_initials("Shell Select") == "S"
    assert brand_initials("Petrobras") == "BR"
    assert brand_initials(None) == "BB"
    assert brand_initials("Rede Furnas") == "RE"


def test_brand_style_is_shared_by_map_and_card() -> None:
    assert brand_style("Ipiranga") == ("I", "003b8e", "ffd200")
    assert brand_style(None) == ("BB", "e2e8f0", "334155")
    assert brand_style("Rede Furnas")[0] == "RE"


def test_card_features() -> None:
    card = (COMPONENT_DIR / "www" / "postos-card.js").read_text(encoding="utf-8")
    assert 'title="Mostrar no Google Maps"' in card
    assert "leafletMap" in card  # HA antigo (Leaflet)
    assert "setView" in card  # HA 2026.12+ (MapLibre)
    assert "zone/create" in card  # botão Criar zona
    assert "resumo" in card and "ac-cab" in card  # acordeão
    assert "postos-card-editor" in card
    assert "alert(" not in card and "confirm(" not in card
