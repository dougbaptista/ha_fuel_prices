"""Preço por posto da ANP: leitura do CSV, casamento com o mapa e mescla."""

from __future__ import annotations

from custom_components.fuel_prices import station_coordinator
from custom_components.fuel_prices.stations_anp import (
    AUTO_LINK_MIN_SCORE,
    anp_label,
    auto_links,
    format_cnpj,
    match_score,
    merge_anp,
    parse_anp_lines,
    state_abbr,
)

HEADER = (
    "Regiao - Sigla;Estado - Sigla;Municipio;Revenda;CNPJ da Revenda;Nome da Rua;"
    "Numero Rua;Complemento;Bairro;Cep;Produto;Data da Coleta;Valor de Venda;"
    "Valor de Compra;Unidade de Medida;Bandeira"
)
# Recorte real do arquivo "últimas 4 semanas" da ANP (Tubarão, dez/2026).
ROWS = [
    "S;SC;TUBARAO;REDE FURNAS COMERCIO DE COMBUSTIVEIS LTDA; 01.387.686/0016-64;"
    "AVENIDA MARECHAL DEODORO;883;;CENTRO;88701-010;GASOLINA;03/12/2026;6,08;;"
    "R$ / litro;IPIRANGA",
    "S;SC;TUBARAO;REDE FURNAS COMERCIO DE COMBUSTIVEIS LTDA; 01.387.686/0016-64;"
    "AVENIDA MARECHAL DEODORO;883;;CENTRO;88701-010;GASOLINA;10/12/2026;6,28;;"
    "R$ / litro;IPIRANGA",
    "S;SC;TUBARAO;REDE FURNAS COMERCIO DE COMBUSTIVEIS LTDA; 01.387.686/0016-64;"
    "AVENIDA MARECHAL DEODORO;883;;CENTRO;88701-010;ETANOL;10/12/2026;4,78;;"
    "R$ / litro;IPIRANGA",
    "S;SC;TUBARAO;REDE FURNAS COMERCIO DE COMBUSTIVEIS LTDA; 01.387.686/0010-79;"
    "AVENIDA PATRICIO LIMA;90;;HUMAITA;88704-410;GASOLINA;10/12/2026;5,88;;"
    "R$ / litro;IPIRANGA",
    "S;SC;TUBARAO;POSTO FERA COMERCIO DE COMBUSTIVEIS EIRELI; 30.450.921/0001-17;"
    "RUA AMARILDO JOSE DA ROSA;34;;HUMAITA;88704-460;GASOLINA;10/12/2026;5,88;;"
    "R$ / litro;BRANCA",
    "S;SC;TUBARAO;PEGASUS COMERCIO DE DERIVADOS DE PETROLEO LTDA; 05.481.634/0002-08;"
    "AVENIDA PATRICIO LIMA;1134;;HUMAITA;88704-410;GASOLINA;10/12/2026;5,88;;"
    "R$ / litro;BRANCA",
    # Outro município e valor impossível: ignorados.
    "S;SC;LAGUNA;POSTO X LTDA; 11.111.111/0001-11;RUA A;1;;CENTRO;88790-000;"
    "GASOLINA;10/12/2026;6,01;;R$ / litro;BRANCA",
    "S;SC;TUBARAO;POSTO Y LTDA; 22.222.222/0001-22;RUA B;2;;CENTRO;88701-000;"
    "GASOLINA;10/12/2026;589,00;;R$ / litro;BRANCA",
]
CSV = [HEADER, *ROWS]


def _osm(sid, name, street, district, brand=None):
    return {
        "id": sid,
        "name": name,
        "brand": brand,
        "address": {"street": street, "district": district},
    }


def test_parse_keeps_latest_price_per_product_and_city_only() -> None:
    stations = parse_anp_lines(CSV, "SC", "TUBARAO")
    assert set(stations) == {
        "01387686001664",
        "01387686001079",
        "30450921000117",
        "05481634000208",
    }
    furnas = stations["01387686001664"]
    assert furnas["prices"]["gasolina_comum"] == {"value": 6.28, "date": "2026-12-10"}
    assert furnas["prices"]["etanol"]["value"] == 4.78
    assert furnas["district"] == "CENTRO"


def test_parse_accepts_bom_and_rejects_unknown_layout() -> None:
    assert parse_anp_lines(["﻿" + HEADER, ROWS[1]], "SC", "TUBARAO")
    assert parse_anp_lines(["coluna;outra", "1;2"], "SC", "TUBARAO") == {}


def test_merge_joins_files_by_cnpj() -> None:
    gas = parse_anp_lines(CSV, "SC", "TUBARAO")
    diesel = parse_anp_lines(
        [
            HEADER,
            "S;SC;TUBARAO;REDE FURNAS COMERCIO DE COMBUSTIVEIS LTDA;"
            " 01.387.686/0016-64;AVENIDA MARECHAL DEODORO;883;;CENTRO;88701-010;"
            "DIESEL S10;10/12/2026;6,99;;R$ / litro;IPIRANGA",
        ],
        "SC",
        "TUBARAO",
    )
    merged = merge_anp(gas, diesel)
    assert set(merged["01387686001664"]["prices"]) == {
        "gasolina_comum",
        "etanol",
        "diesel_s10",
    }


def test_state_abbr_and_cnpj_formatting() -> None:
    assert state_abbr("SANTA CATARINA") == "SC"
    assert state_abbr("Sao Paulo") == "SP"
    assert state_abbr("sc") == "SC"
    assert state_abbr("Atlantida") is None
    assert format_cnpj("01387686001664") == "01.387.686/0016-64"


def test_label_is_readable() -> None:
    station = parse_anp_lines(CSV, "SC", "TUBARAO")["01387686001664"]
    assert anp_label(station).endswith("Avenida Marechal Deodoro, 883 · Centro")


def test_auto_link_only_when_sure_and_one_to_one() -> None:
    anp = parse_anp_lines(CSV, "SC", "TUBARAO")
    stations = [
        _osm("a", "Rede Furnas", "Avenida Marechal Deodoro", "Centro", "Ipiranga"),
        # Mesmo bairro/endereço da Pegasus, mas o nome é outro: não liga sozinho.
        _osm("b", "Posto Fera", "Avenida Patrício Lima, 1134", "Humaitá"),
        _osm("c", "Posto sem nome", "Rua Qualquer", "Oficinas"),
        # Mesmo nome da rede, mas em outra rua: é outra filial.
        _osm("d", "Posto Rede Furnas", "Rua Teresa Ghizoni", "Vila Moema"),
    ]
    links = auto_links(anp, stations)
    assert links == {"a": "01387686001664"}
    assert match_score(anp["01387686001664"], stations[0]) >= AUTO_LINK_MIN_SCORE


def test_user_choices_are_respected() -> None:
    anp = parse_anp_lines(CSV, "SC", "TUBARAO")
    stations = [
        _osm("a", "Rede Furnas", "Avenida Marechal Deodoro", "Centro", "Ipiranga")
    ]
    # O usuário desligou este posto: nada de ligar sozinho.
    assert auto_links(anp, stations, {"a": None}) == {}
    # O CNPJ já escolhido para outro posto não é oferecido de novo.
    assert auto_links(anp, stations, {"z": "01387686001664"}) == {}


def test_manual_price_wins_only_while_newer_than_anp() -> None:
    anp = {"gasolina_comum": {"value": 6.28, "date": "2026-12-10"}}
    newer = {"gasolina_comum": {"value": 5.99, "updated": "2026-12-15T10:00+00:00"}}
    older = {"gasolina_comum": {"value": 5.99, "updated": "2026-12-01T10:00+00:00"}}

    merged = station_coordinator._merge_prices(newer, anp)
    assert merged["gasolina_comum"]["value"] == 5.99
    assert merged["gasolina_comum"]["source"] == "manual"

    merged = station_coordinator._merge_prices(older, anp)
    assert merged["gasolina_comum"]["value"] == 6.28
    assert merged["gasolina_comum"]["source"] == "anp"

    only_anp = station_coordinator._merge_prices({}, anp)
    assert only_anp["gasolina_comum"]["updated"].startswith("2026-12-10")


def test_card_and_services_know_the_anp_link() -> None:
    from pathlib import Path

    root = Path(__file__).resolve().parents[1] / "custom_components" / "fuel_prices"
    card = (root / "www" / "postos-card.js").read_text(encoding="utf-8")
    assert "fuel_prices/anp_stations" in card
    assert "link_anp_station" in card and "unlink_anp_station" in card
    services = (root / "services.yaml").read_text(encoding="utf-8")
    assert "link_anp_station:" in services and "unlink_anp_station:" in services


def test_match_percent_and_modes():
    from custom_components.fuel_prices.const import MATCH_NAME_ONLY, MATCH_NO_NUMBER
    from custom_components.fuel_prices.stations_anp import auto_links, match_percent

    anp = {
        "111": {
            "name": "POSTO SOL LTDA",
            "street": "RUA DAS FLORES",
            "number": "100",
            "district": "CENTRO",
            "brand": "SOL",
            "prices": {},
        },
    }
    base = {
        "id": "a",
        "name": "Posto Sol",
        "brand": "Sol",
        "address": {"street": "Rua das Flores, 100", "district": "Centro"},
    }
    assert match_percent(anp["111"], base) == 100
    sem_numero = {
        **base,
        "address": {"street": "Rua das Flores, 999", "district": "Centro"},
    }
    assert 60 <= match_percent(anp["111"], sem_numero) < 100
    assert auto_links(anp, [sem_numero]) == {}
    assert auto_links(anp, [sem_numero], mode=MATCH_NO_NUMBER) == {"a": "111"}
    outra_rua = {
        **base,
        "address": {"street": "Avenida Brasil, 5", "district": "Centro"},
    }
    assert auto_links(anp, [outra_rua], mode=MATCH_NO_NUMBER) == {}
    assert auto_links(anp, [outra_rua], mode=MATCH_NAME_ONLY) == {"a": "111"}
