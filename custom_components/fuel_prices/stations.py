"""Postos de combustível próximos: localização (OpenStreetMap) e preços.

Assim como ``parser``, este módulo não importa nada do Home Assistant: são
funções puras que montam a consulta ao Overpass, interpretam a resposta,
calculam distâncias e validam os preços informados pelo usuário.
"""

from __future__ import annotations

import math
import re
import unicodedata
from typing import Any

from .const import STATION_FUELS

EARTH_RADIUS_KM = 6371.0088

# A tag "brand" do OSM usa "Independent" para posto de bandeira branca.
UNBRANDED = {"independent", "independente", "bandeira branca", "sem bandeira"}

# Faixa plausível de preço por unidade (litro ou m³). Fora disso é quase
# certamente erro de digitação (ex.: 589 em vez de 5,89).
MIN_PRICE = 0.5
MAX_PRICE = 50.0

_SLUG_RE = re.compile(r"[^a-z0-9]+")


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distância em linha reta entre dois pontos, em quilômetros."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlmb / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def build_overpass_query(lat: float, lon: float, radius_km: float) -> str:
    """Consulta Overpass para todos os postos (nó, via ou relação) no raio."""
    radius_m = int(round(radius_km * 1000))
    return (
        "[out:json][timeout:25];"
        f'nwr["amenity"="fuel"](around:{radius_m},{lat:.5f},{lon:.5f});'
        "out center tags;"
    )


def slugify(text: str) -> str:
    """Texto em minúsculas, sem acento, com ``_`` no lugar de separadores."""
    ascii_text = (
        unicodedata.normalize("NFD", text).encode("ascii", "ignore").decode("ascii")
    )
    return _SLUG_RE.sub("_", ascii_text.lower()).strip("_")


def normalize_brand(raw: str | None) -> str | None:
    """Bandeira para exibição; ``None`` quando o posto é bandeira branca."""
    if not raw:
        return None
    brand = raw.strip()
    if brand.lower() in UNBRANDED:
        return None
    # "Vibra Energia" opera os postos Petrobras: o motorista conhece a placa.
    if brand.lower() in {"br", "vibra", "vibra energia", "petrobras distribuidora"}:
        return "Petrobras"
    return brand


# Sigla e cores (fundo, texto) do círculo de cada bandeira. É a fonte única do
# círculo do postos-card e do marcador do mapa.
BRAND_STYLES = {
    "shell": ("S", "ffd500", "dd1d21"),
    "raizen": ("S", "ffd500", "dd1d21"),
    "raízen": ("S", "ffd500", "dd1d21"),
    "ipiranga": ("I", "003b8e", "ffd200"),
    "petrobras": ("BR", "008542", "ffd200"),
    "ale": ("ALE", "0055a5", "ffffff"),
    "texaco": ("T", "e30613", "ffffff"),
}
UNBRANDED_STYLE = ("BB", "e2e8f0", "334155")  # bandeira branca
OTHER_BRAND_COLORS = ("475569", "ffffff")


def brand_style(brand: str | None) -> tuple[str, str, str]:
    """(sigla, cor do fundo, cor do texto) da bandeira, sem o "#"."""
    name = (brand or "").strip().lower()
    if not name:
        return UNBRANDED_STYLE
    for key, style in BRAND_STYLES.items():
        if name == key or name.startswith(key + " "):
            return style
    return (name[:2].upper(), *OTHER_BRAND_COLORS)


def brand_initials(brand: str | None) -> str:
    """Sigla da bandeira (marcador do mapa quando o posto não tem preço)."""
    return brand_style(brand)[0]


def station_name(tags: dict[str, str]) -> str:
    """Nome legível do posto, mesmo quando o OSM não tem a tag ``name``."""
    name = (tags.get("name") or "").strip()
    brand = normalize_brand(tags.get("brand"))
    generic = {"posto", "posto_de_combustivel", "posto_de_gasolina", "combustivel"}
    if brand:
        generic.add(slugify(brand))
    if name and slugify(name) not in generic:
        return name
    if brand:
        # Há quem cadastre o nome do posto na tag "brand" ("Posto Pégasus").
        return brand if slugify(brand).startswith("posto") else f"Posto {brand}"
    if name:
        return name
    return "Posto sem nome"


def address_from_tags(tags: dict[str, str]) -> dict[str, str | None]:
    """Endereço a partir das tags ``addr:*`` do próprio posto."""
    street = tags.get("addr:street")
    number = tags.get("addr:housenumber")
    return {
        "street": f"{street}, {number}" if street and number else street,
        "district": tags.get("addr:suburb") or tags.get("addr:neighbourhood"),
        "city": tags.get("addr:city"),
    }


def address_from_nominatim(payload: dict[str, Any]) -> dict[str, str | None]:
    """Endereço a partir da busca reversa do Nominatim (``format=jsonv2``)."""
    addr = payload.get("address") or {}
    street = addr.get("road")
    number = addr.get("house_number")
    return {
        "street": f"{street}, {number}" if street and number else street,
        "district": addr.get("suburb")
        or addr.get("neighbourhood")
        or addr.get("quarter")
        or addr.get("city_district"),
        "city": addr.get("city")
        or addr.get("town")
        or addr.get("village")
        or addr.get("municipality"),
    }


def merge_address(
    primary: dict[str, str | None], fallback: dict[str, str | None] | None
) -> dict[str, str | None]:
    """Completa os campos vazios do endereço do OSM com o do Nominatim."""
    fallback = fallback or {}
    return {key: primary.get(key) or fallback.get(key) for key in primary}


def needs_geocoding(address: dict[str, str | None]) -> bool:
    """Sem rua ou sem bairro, vale buscar o endereço pela coordenada."""
    return not address.get("street") or not address.get("district")


def parse_overpass(
    payload: dict[str, Any], home_lat: float, home_lon: float, limit: int
) -> list[dict[str, Any]]:
    """Converte a resposta do Overpass em postos ordenados pela distância.

    Vias e relações (o contorno do posto) trazem o ponto central em
    ``center``; nós trazem ``lat``/``lon`` direto. Elementos sem coordenada
    são descartados.
    """
    stations: list[dict[str, Any]] = []
    seen: set[str] = set()
    for element in payload.get("elements") or []:
        kind = element.get("type")
        osm_id = element.get("id")
        point = element.get("center") or element
        lat, lon = point.get("lat"), point.get("lon")
        if kind not in {"node", "way", "relation"} or osm_id is None:
            continue
        if lat is None or lon is None:
            continue
        station_id = f"{kind}_{osm_id}"
        if station_id in seen:
            continue
        seen.add(station_id)

        tags = element.get("tags") or {}
        stations.append(
            {
                "id": station_id,
                "name": station_name(tags),
                "brand": normalize_brand(tags.get("brand") or tags.get("operator")),
                "latitude": round(float(lat), 6),
                "longitude": round(float(lon), 6),
                "distance_km": round(haversine_km(home_lat, home_lon, lat, lon), 2),
                "address": address_from_tags(tags),
                "opening_hours": tags.get("opening_hours"),
            }
        )

    stations.sort(key=lambda station: (station["distance_km"], station["id"]))
    return stations[:limit]


def parse_price(raw: Any) -> float:
    """Valida um preço informado pelo usuário (aceita vírgula decimal)."""
    if isinstance(raw, bool):
        raise ValueError("Preço inválido.")
    if isinstance(raw, (int, float)):
        value = float(raw)
    else:
        text = str(raw).strip().replace("R$", "").replace(" ", "")
        if "," in text:
            text = text.replace(".", "").replace(",", ".")
        try:
            value = float(text)
        except ValueError as err:
            raise ValueError(f"Preço inválido: {raw!r}.") from err
    if not math.isfinite(value) or not MIN_PRICE <= value <= MAX_PRICE:
        raise ValueError(
            f"Preço fora da faixa esperada ({MIN_PRICE:.2f} a {MAX_PRICE:.2f}): "
            f"{raw!r}."
        )
    return round(value, 3)


def validate_fuel(fuel: str) -> str:
    """Confere se o combustível é um dos suportados para postos."""
    if fuel not in STATION_FUELS:
        raise ValueError(
            f"Combustível desconhecido: {fuel!r}. Use um de: "
            + ", ".join(STATION_FUELS)
        )
    return fuel
