"""Preço por posto da pesquisa semanal da ANP e ligação com os postos do mapa.

A ANP publica, nos dados abertos, os arquivos "últimas 4 semanas" com o preço
que cada posto pesquisado praticava (CNPJ, endereço, produto, data da coleta,
valor de venda). A pesquisa é uma amostra por município (em Tubarão, 10
postos), então só parte dos postos do mapa tem preço aqui.

Este módulo não depende do Home Assistant.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import date
from typing import Any

from .const import MATCH_NAME_ONLY, MATCH_NO_NUMBER, MATCH_STRICT
from .parser import normalize_text

# Produto da ANP -> combustível do cartão.
ANP_PRODUCTS = {
    "GASOLINA": "gasolina_comum",
    "GASOLINA ADITIVADA": "gasolina_aditivada",
    "ETANOL": "etanol",
    "DIESEL": "diesel",
    "DIESEL S10": "diesel_s10",
    "GNV": "gnv",
}

STATE_ABBR = {
    "ACRE": "AC",
    "ALAGOAS": "AL",
    "AMAPA": "AP",
    "AMAZONAS": "AM",
    "BAHIA": "BA",
    "CEARA": "CE",
    "DISTRITO FEDERAL": "DF",
    "ESPIRITO SANTO": "ES",
    "GOIAS": "GO",
    "MARANHAO": "MA",
    "MATO GROSSO": "MT",
    "MATO GROSSO DO SUL": "MS",
    "MINAS GERAIS": "MG",
    "PARA": "PA",
    "PARAIBA": "PB",
    "PARANA": "PR",
    "PERNAMBUCO": "PE",
    "PIAUI": "PI",
    "RIO DE JANEIRO": "RJ",
    "RIO GRANDE DO NORTE": "RN",
    "RIO GRANDE DO SUL": "RS",
    "RONDONIA": "RO",
    "RORAIMA": "RR",
    "SANTA CATARINA": "SC",
    "SAO PAULO": "SP",
    "SERGIPE": "SE",
    "TOCANTINS": "TO",
}

# Palavras que não identificam o posto (razão social, tipo de empresa...).
_STOP_WORDS = frozenset(
    "POSTO AUTO COMERCIO COM DE DA DO DAS DOS E DERIVADOS PETROLEO COMBUSTIVEIS "
    "COMBUSTIVEL LTDA EIRELI ME EPP SA S A REDE SERVICOS SERVICO CENTRO "
    "LUBRIFICANTES REVENDEDORA DISTRIBUIDORA TUBARAO".split()
)
_STREET_TYPES = frozenset(
    "AVENIDA AV RUA R RODOVIA ROD ESTRADA TRAVESSA ALAMEDA PRACA LARGO".split()
)

# Pontuação mínima para ligar sozinho; abaixo disso o usuário escolhe.
AUTO_LINK_MIN_SCORE = 6.0
AUTO_LINK_MIN_MARGIN = 2.0
# Nome (3 por palavra em comum) + rua (2) basta sem o número; só o nome, uma palavra.
_MIN_SCORE = {
    MATCH_STRICT: AUTO_LINK_MIN_SCORE,
    MATCH_NO_NUMBER: 5.0,
    MATCH_NAME_ONLY: 3.0,
}


def state_abbr(state_name: str | None) -> str | None:
    """Sigla da UF a partir do nome configurado ("SANTA CATARINA" -> "SC")."""
    name = normalize_text(state_name or "")
    if len(name) == 2 and name in STATE_ABBR.values():
        return name
    return STATE_ABBR.get(name)


def _parse_date(text: str) -> date | None:
    try:
        day, month, year = text.strip().split("/")
        return date(int(year), int(month), int(day))
    except (ValueError, AttributeError):
        return None


def parse_anp_lines(
    lines: Iterable[str], uf: str, city: str
) -> dict[str, dict[str, Any]]:
    """Postos do município, por CNPJ, com o preço mais recente de cada produto.

    ``lines`` é o CSV da ANP (separado por ``;``, com cabeçalho). Percorre linha
    a linha para não manter o arquivo inteiro na memória.
    """
    uf = normalize_text(uf)
    city = normalize_text(city)
    index: dict[str, int] | None = None
    stations: dict[str, dict[str, Any]] = {}

    for raw in lines:
        line = raw.lstrip("﻿").rstrip("\r\n")
        if not line:
            continue
        cells = line.split(";")
        if index is None:
            index = {normalize_text(name): i for i, name in enumerate(cells)}
            needed = (
                "ESTADO - SIGLA",
                "MUNICIPIO",
                "CNPJ DA REVENDA",
                "PRODUTO",
                "DATA DA COLETA",
                "VALOR DE VENDA",
            )
            if any(name not in index for name in needed):
                return {}
            continue

        def cell(name: str, _cells: list[str] = cells) -> str:
            pos = index.get(name, -1)  # type: ignore[union-attr]
            return _cells[pos].strip() if 0 <= pos < len(_cells) else ""

        if normalize_text(cell("ESTADO - SIGLA")) != uf:
            continue
        if normalize_text(cell("MUNICIPIO")) != city:
            continue
        fuel = ANP_PRODUCTS.get(normalize_text(cell("PRODUTO")))
        collected = _parse_date(cell("DATA DA COLETA"))
        try:
            value = float(cell("VALOR DE VENDA").replace(",", "."))
        except ValueError:
            continue
        cnpj = re.sub(r"\D", "", cell("CNPJ DA REVENDA"))
        if not (fuel and collected and cnpj and 0.5 <= value <= 50):
            continue

        station = stations.setdefault(
            cnpj,
            {
                "cnpj": cnpj,
                "name": cell("REVENDA"),
                "street": cell("NOME DA RUA"),
                "number": cell("NUMERO RUA"),
                "district": cell("BAIRRO"),
                "cep": cell("CEP"),
                "brand": cell("BANDEIRA"),
                "prices": {},
            },
        )
        current = station["prices"].get(fuel)
        if current is None or collected.isoformat() > current["date"]:
            station["prices"][fuel] = {"value": value, "date": collected.isoformat()}
    return stations


def merge_anp(*parts: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Junta os arquivos (gasolina/etanol e diesel/GNV) pelo CNPJ."""
    merged: dict[str, dict[str, Any]] = {}
    for part in parts:
        for cnpj, station in part.items():
            target = merged.setdefault(cnpj, {**station, "prices": {}})
            target["prices"].update(station["prices"])
    return merged


def format_cnpj(cnpj: str) -> str:
    digits = re.sub(r"\D", "", cnpj)
    if len(digits) != 14:
        return cnpj
    return f"{digits[:2]}.{digits[2:5]}.{digits[5:8]}/{digits[8:12]}-{digits[12:]}"


def anp_label(station: dict[str, Any]) -> str:
    """Texto curto para listas: razão social, endereço, bairro."""
    name = str(station.get("name") or "").title()
    street = str(station.get("street") or "").title()
    number = str(station.get("number") or "").strip()
    district = str(station.get("district") or "").title()
    address = ", ".join(part for part in (street, number) if part)
    tail = " · ".join(part for part in (address, district) if part)
    return f"{name} — {tail}" if tail else name


# ----------------------------------------------------------------- casamento
def _tokens(text: str) -> set[str]:
    return {t for t in normalize_text(text).split() if t and t not in _STOP_WORDS}


def _street_key(text: str) -> str:
    base = re.sub(r",?\s*\d+.*$", "", normalize_text(text))
    return " ".join(t for t in base.split() if t not in _STREET_TYPES and len(t) > 1)


def _street_number(text: str) -> str | None:
    match = re.search(r"(?:,|\s)(\d{1,5})\b", text or "")
    return match.group(1) if match else None


def match_percent(anp: dict[str, Any], station: dict[str, Any]) -> int:
    """Selo do cruzamento: 100 = tudo bate; cai a cada divergência."""
    address = station.get("address") or {}
    street = str(address.get("street") or "")
    anp_names = _tokens(str(anp.get("name") or ""))
    osm_names = _tokens(f"{station.get('name') or ''} {station.get('brand') or ''}")
    if anp_names and osm_names:
        name_part = len(anp_names & osm_names) / min(len(anp_names), len(osm_names))
    else:
        name_part = 0.0
    anp_street = _street_key(str(anp.get("street") or ""))
    osm_street = _street_key(street)
    street_ok = bool(osm_street and osm_street == anp_street)
    number_ok = (
        street_ok and _street_number(street) == str(anp.get("number") or "").strip()
    )
    district = normalize_text(str(address.get("district") or ""))
    district_ok = bool(
        district and district == normalize_text(str(anp.get("district") or ""))
    )
    total = (
        40 * min(name_part, 1.0) + 30 * street_ok + 20 * number_ok + 10 * district_ok
    )
    return int(round(total))


def match_score(
    anp: dict[str, Any], station: dict[str, Any], mode: str = MATCH_STRICT
) -> float:
    """Quanto o posto da ANP parece ser este posto do mapa (0 = nada)."""
    address = station.get("address") or {}
    street = str(address.get("street") or "")
    score = 0.0

    anp_names = _tokens(str(anp.get("name") or ""))
    osm_names = _tokens(f"{station.get('name') or ''} {station.get('brand') or ''}")
    common = anp_names & osm_names
    score += 3.0 * len(common)

    anp_street = _street_key(str(anp.get("street") or ""))
    same_street = bool(_street_key(street) and _street_key(street) == anp_street)
    if same_street:
        score += 2.0
        if mode == MATCH_STRICT:
            if _street_number(street) == str(anp.get("number") or "").strip():
                score += 4.0
            elif _street_number(street) and str(anp.get("number") or "").strip():
                # Modo estrito: número diferente na mesma rua não passa.
                score -= 3.0
    elif _street_key(street) and anp_street and mode != MATCH_NAME_ONLY:
        # Redes têm várias filiais com o mesmo nome: se a rua é outra, é outro
        # posto (a rua do mapa vem das coordenadas e é confiável).
        score -= 4.0

    district = normalize_text(str(address.get("district") or ""))
    if district and district == normalize_text(str(anp.get("district") or "")):
        score += 1.0

    brand = normalize_text(str(station.get("brand") or ""))
    anp_brand = normalize_text(str(anp.get("brand") or ""))
    if brand and anp_brand and brand == anp_brand:
        score += 0.5

    # Nomes distintos e sem nada em comum: provavelmente são postos diferentes
    # (o OSM e a ANP divergem quando o posto trocou de dono ou de bandeira).
    if anp_names and osm_names and not common:
        score -= 3.0
    return max(score, 0.0)


def auto_links(
    anp: dict[str, dict[str, Any]],
    stations: list[dict[str, Any]],
    fixed: dict[str, str | None] | None = None,
    mode: str = MATCH_STRICT,
) -> dict[str, str]:
    """Liga sozinho só os pares em que há certeza; um CNPJ por posto.

    ``fixed`` são as escolhas do usuário (``None`` = sem ligação, não tentar
    ligar sozinho). O que não passar da pontuação mínima fica sem preço
    automático até o usuário escolher.
    """
    fixed = fixed or {}
    taken = {cnpj for cnpj in fixed.values() if cnpj}
    pairs: list[tuple[float, str, str]] = []
    for station in stations:
        if station["id"] in fixed:
            continue
        scored = sorted(
            (
                (match_score(item, station, mode), cnpj)
                for cnpj, item in anp.items()
                if cnpj not in taken
            ),
            reverse=True,
        )
        if not scored or scored[0][0] < _MIN_SCORE[mode]:
            continue
        runner_up = scored[1][0] if len(scored) > 1 else 0.0
        if scored[0][0] - runner_up < AUTO_LINK_MIN_MARGIN:
            continue
        pairs.append((scored[0][0], station["id"], scored[0][1]))

    links: dict[str, str] = {}
    used: set[str] = set()
    for _score, station_id, cnpj in sorted(pairs, reverse=True):
        if cnpj in used:
            continue
        used.add(cnpj)
        links[station_id] = cnpj
    return links
