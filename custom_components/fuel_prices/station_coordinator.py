"""Coordinator dos postos próximos: OpenStreetMap + preços informados."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import aiohttp
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .const import (
    ANP_STATION_CSV_URLS,
    ANP_STATION_REFRESH,
    ANP_STATION_TIMEOUT,
    CONF_CITY,
    CONF_STATE,
    CONF_STATIONS_FUEL,
    CONF_STATIONS_MATCH,
    CONF_STATIONS_MAX,
    CONF_STATIONS_RADIUS,
    DEFAULT_CITY,
    DEFAULT_STATE,
    DEFAULT_STATIONS_FUEL,
    DEFAULT_STATIONS_MATCH,
    DEFAULT_STATIONS_MAX,
    DEFAULT_STATIONS_RADIUS,
    DOMAIN,
    HTTP_USER_AGENT,
    MATCH_MODES,
    NOMINATIM_DELAY,
    NOMINATIM_MAX_PER_UPDATE,
    NOMINATIM_REVERSE_URL,
    NOMINATIM_TIMEOUT,
    OVERPASS_TIMEOUT,
    OVERPASS_URLS,
    STATION_FUELS,
    STATIONS_UPDATE_INTERVAL,
    STORAGE_VERSION,
)
from .coordinator import entry_config
from .stations import (
    address_from_nominatim,
    build_overpass_query,
    haversine_km,
    merge_address,
    needs_geocoding,
    parse_overpass,
    parse_price,
    validate_fuel,
)
from .stations_anp import (
    anp_label,
    auto_links,
    format_cnpj,
    match_percent,
    merge_anp,
    parse_anp_lines,
    state_abbr,
)

_LOGGER = logging.getLogger(__name__)


def stations_radius(entry: ConfigEntry) -> float:
    """Raio configurado em km (0 = recurso desligado)."""
    try:
        return float(
            entry_config(entry).get(CONF_STATIONS_RADIUS, DEFAULT_STATIONS_RADIUS)
        )
    except (TypeError, ValueError):
        return 0.0


class StationCoordinator(DataUpdateCoordinator[list[dict[str, Any]]]):
    """Lista de postos ao redor de casa, com endereço e preços.

    A lista vem do OpenStreetMap (Overpass) uma vez por dia. Endereços que o
    OSM não tem são buscados no Nominatim uma única vez por posto e ficam
    guardados. Os preços são informados pelo usuário (serviço
    ``fuel_prices.set_station_price`` ou pelo cartão) e também persistem.
    """

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        super().__init__(
            hass,
            _LOGGER,
            name=f"{DOMAIN}_stations",
            update_interval=STATIONS_UPDATE_INTERVAL,
        )
        self.entry = entry
        self._store: Store = Store(
            hass, STORAGE_VERSION, f"{DOMAIN}.{entry.entry_id}.stations"
        )
        self._stations: list[dict[str, Any]] = []
        self._addresses: dict[str, dict[str, str | None]] = {}
        self._prices: dict[str, dict[str, dict[str, Any]]] = {}
        self._geocode_misses: set[str] = set()
        # Pesquisa semanal da ANP (por CNPJ) e as escolhas do usuário:
        # posto -> CNPJ, ou None quando ele desligou o preço da ANP.
        self._anp: dict[str, dict[str, Any]] = {}
        self._anp_fetched: str | None = None
        self._links: dict[str, str | None] = {}

    # ------------------------------------------------------------ config
    @property
    def radius_km(self) -> float:
        return stations_radius(self.entry)

    @property
    def max_stations(self) -> int:
        try:
            return int(
                entry_config(self.entry).get(CONF_STATIONS_MAX, DEFAULT_STATIONS_MAX)
            )
        except (TypeError, ValueError):
            return DEFAULT_STATIONS_MAX

    @property
    def main_fuel(self) -> str:
        fuel = entry_config(self.entry).get(CONF_STATIONS_FUEL, DEFAULT_STATIONS_FUEL)
        return fuel if fuel in STATION_FUELS else DEFAULT_STATIONS_FUEL

    @property
    def match_mode(self) -> str:
        mode = entry_config(self.entry).get(CONF_STATIONS_MATCH, DEFAULT_STATIONS_MATCH)
        return mode if mode in MATCH_MODES else DEFAULT_STATIONS_MATCH

    @property
    def home(self) -> tuple[float, float]:
        return float(self.hass.config.latitude), float(self.hass.config.longitude)

    # ------------------------------------------------------------ storage
    async def async_load(self) -> None:
        """Restaura do disco a última lista, os endereços e os preços."""
        stored = await self._store.async_load() or {}
        self._stations = stored.get("stations") or []
        self._addresses = stored.get("addresses") or {}
        self._prices = stored.get("prices") or {}
        self._anp = stored.get("anp") or {}
        self._anp_fetched = stored.get("anp_fetched")
        self._links = stored.get("links") or {}
        if self._stations:
            # Recalcula a distância: a casa pode ter mudado nas configurações.
            self.async_set_updated_data(self._build())

    def _async_save(self) -> None:
        self._store.async_delay_save(
            lambda: {
                "stations": self._stations,
                "addresses": self._addresses,
                "prices": self._prices,
                "anp": self._anp,
                "anp_fetched": self._anp_fetched,
                "links": self._links,
            },
            1,
        )

    # ------------------------------------------------------------ prices
    def async_set_price(self, station_id: str, fuel: str, price: Any) -> float:
        """Grava o preço informado e atualiza as entidades na hora."""
        validate_fuel(fuel)
        value = parse_price(price)
        self._prices.setdefault(station_id, {})[fuel] = {
            "value": value,
            "updated": dt_util.utcnow().isoformat(),
        }
        self._async_save()
        self.async_set_updated_data(self._build())
        return value

    def async_clear_price(self, station_id: str, fuel: str | None = None) -> None:
        """Apaga um preço (ou todos os preços) de um posto."""
        if fuel is None:
            self._prices.pop(station_id, None)
        else:
            validate_fuel(fuel)
            self._prices.get(station_id, {}).pop(fuel, None)
        self._async_save()
        self.async_set_updated_data(self._build())

    # ------------------------------------------------------------ build
    def _build(self) -> list[dict[str, Any]]:
        """Junta posto + endereço + preços, com a distância até a casa atual."""
        home_lat, home_lon = self.home
        result = []
        for station in self._stations:
            sid = station["id"]
            result.append(
                {
                    **station,
                    "distance_km": round(
                        haversine_km(
                            home_lat,
                            home_lon,
                            station["latitude"],
                            station["longitude"],
                        ),
                        2,
                    ),
                    "address": merge_address(
                        station.get("address") or {}, self._addresses.get(sid)
                    ),
                }
            )

        links = auto_links(self._anp, result, self._links, self.match_mode)
        automatic = set(links)
        links.update({sid: cnpj for sid, cnpj in self._links.items() if cnpj})
        for item in result:
            sid = item["id"]
            cnpj = links.get(sid)
            anp = self._anp.get(cnpj) if cnpj else None
            item["prices"] = _merge_prices(
                self._prices.get(sid, {}), anp["prices"] if anp else {}
            )
            if anp:
                item["anp"] = {
                    "cnpj": cnpj,
                    "name": anp["name"],
                    "label": anp_label(anp),
                    "automatic": sid in automatic and sid not in self._links,
                    # Selo do cruzamento (0 a 100). Escolha do usuário fica
                    # gravada em _links e sobrevive a recarregar a integração.
                    "match": match_percent(anp, item),
                    "manual": bool(self._links.get(sid)),
                }
        result.sort(key=lambda item: (item["distance_km"], item["id"]))
        return result

    # ------------------------------------------------------------ ANP
    def async_link_anp(self, station_id: str, cnpj: str) -> str:
        """Liga o posto ao CNPJ da pesquisa da ANP (o usuário escolheu)."""
        digits = "".join(ch for ch in str(cnpj) if ch.isdigit())
        if digits not in self._anp:
            raise ValueError(cnpj)
        self._links[station_id] = digits
        self._async_save()
        self.async_set_updated_data(self._build())
        return anp_label(self._anp[digits])

    def async_unlink_anp(self, station_id: str) -> None:
        """Desliga o preço da ANP deste posto (também impede a ligação sozinha)."""
        self._links[station_id] = None
        self._async_save()
        self.async_set_updated_data(self._build())

    def anp_stations(self) -> list[dict[str, Any]]:
        """Postos pesquisados pela ANP no município, para o usuário escolher."""
        used = {
            item["anp"]["cnpj"]: item["id"]
            for item in self.data or []
            if item.get("anp")
        }
        return sorted(
            (
                {
                    "cnpj": cnpj,
                    "cnpj_formatted": format_cnpj(cnpj),
                    "label": anp_label(item),
                    "brand": item.get("brand"),
                    "prices": {
                        fuel: price["value"] for fuel, price in item["prices"].items()
                    },
                    "date": max(
                        (p["date"] for p in item["prices"].values()), default=""
                    ),
                    "station_id": used.get(cnpj),
                }
                for cnpj, item in self._anp.items()
            ),
            key=lambda item: item["label"],
        )

    async def _async_refresh_anp(self) -> None:
        """Baixa a pesquisa semanal da ANP (no máximo duas vezes por dia)."""
        config = entry_config(self.entry)
        uf = state_abbr(config.get(CONF_STATE, DEFAULT_STATE))
        city = config.get(CONF_CITY, DEFAULT_CITY)
        if not uf:
            return
        if self._anp and self._anp_fetched:
            fetched = dt_util.parse_datetime(self._anp_fetched)
            if fetched and dt_util.utcnow() - fetched < ANP_STATION_REFRESH:
                return

        session = async_get_clientsession(self.hass)
        timeout = aiohttp.ClientTimeout(total=ANP_STATION_TIMEOUT)
        parts = []
        try:
            for url in ANP_STATION_CSV_URLS:
                async with session.get(
                    url, headers={"User-Agent": HTTP_USER_AGENT}, timeout=timeout
                ) as response:
                    if response.status != 200:
                        raise ValueError(f"HTTP {response.status}")
                    content = await response.read()
                parts.append(
                    await self.hass.async_add_executor_job(
                        _parse_csv_bytes, content, uf, city
                    )
                )
        except (aiohttp.ClientError, TimeoutError, ValueError) as err:
            # Mantém o que já tinha: a ANP às vezes tira o arquivo do ar.
            _LOGGER.warning(
                "Não foi possível atualizar os preços por posto da ANP: %s", err
            )
            return
        self._anp = merge_anp(*parts)
        self._anp_fetched = dt_util.utcnow().isoformat()
        self._async_save()

    # ------------------------------------------------------------ update
    async def _async_update_data(self) -> list[dict[str, Any]]:
        if self.radius_km <= 0:
            return []
        await self._async_refresh_anp()
        home_lat, home_lon = self.home
        query = build_overpass_query(home_lat, home_lon, self.radius_km)

        try:
            payload = await self._async_overpass(query)
        except UpdateFailed:
            if self._stations:
                # Mantém a última lista conhecida: postos não somem do mapa
                # porque um servidor público do OSM caiu.
                _LOGGER.warning(
                    "Overpass indisponível; mantendo a última lista de postos."
                )
                return self._build()
            raise

        self._stations = parse_overpass(payload, home_lat, home_lon, self.max_stations)
        await self._async_geocode_missing()
        self._async_save()
        return self._build()

    async def _async_overpass(self, query: str) -> dict[str, Any]:
        session = async_get_clientsession(self.hass)
        timeout = aiohttp.ClientTimeout(total=OVERPASS_TIMEOUT)
        errors = []
        for url in OVERPASS_URLS:
            try:
                async with session.post(
                    url,
                    data={"data": query},
                    headers={"User-Agent": HTTP_USER_AGENT},
                    timeout=timeout,
                ) as response:
                    if response.status != 200:
                        errors.append(f"{url}: HTTP {response.status}")
                        continue
                    return await response.json(content_type=None)
            except (aiohttp.ClientError, TimeoutError, ValueError) as err:
                errors.append(f"{url}: {err or type(err).__name__}")
        raise UpdateFailed(
            "Não foi possível consultar os postos no OpenStreetMap: "
            + "; ".join(errors)
        )

    async def _async_geocode_missing(self) -> None:
        """Busca no Nominatim o endereço dos postos que o OSM não tem."""
        session = async_get_clientsession(self.hass)
        timeout = aiohttp.ClientTimeout(total=NOMINATIM_TIMEOUT)
        done = 0
        for station in self._stations:
            sid = station["id"]
            if sid in self._addresses or sid in self._geocode_misses:
                continue
            if not needs_geocoding(station.get("address") or {}):
                continue
            if done >= NOMINATIM_MAX_PER_UPDATE:
                break
            if done:
                await asyncio.sleep(NOMINATIM_DELAY)
            done += 1
            try:
                async with session.get(
                    NOMINATIM_REVERSE_URL,
                    params={
                        "format": "jsonv2",
                        "lat": str(station["latitude"]),
                        "lon": str(station["longitude"]),
                        "zoom": "18",
                        "addressdetails": "1",
                        "accept-language": "pt-BR",
                    },
                    headers={"User-Agent": HTTP_USER_AGENT},
                    timeout=timeout,
                ) as response:
                    if response.status != 200:
                        _LOGGER.debug(
                            "Nominatim respondeu HTTP %s para %s", response.status, sid
                        )
                        self._geocode_misses.add(sid)
                        continue
                    payload = await response.json(content_type=None)
            except (aiohttp.ClientError, TimeoutError, ValueError) as err:
                _LOGGER.debug("Falha ao buscar o endereço de %s: %s", sid, err)
                self._geocode_misses.add(sid)
                continue
            self._addresses[sid] = address_from_nominatim(payload)


def _parse_csv_bytes(content: bytes, uf: str, city: str) -> dict[str, dict[str, Any]]:
    """Lê o CSV da ANP (UTF-8 com BOM) e devolve só os postos do município."""
    text = content.decode("utf-8-sig", errors="replace")
    return parse_anp_lines(text.splitlines(), uf, city)


def _merge_prices(
    manual: dict[str, dict[str, Any]], anp: dict[str, dict[str, Any]]
) -> dict[str, dict[str, Any]]:
    """Preço de cada combustível: o informado à mão vale enquanto for mais novo.

    O preço da ANP traz a data da coleta; se o usuário informou depois, o dele
    prevalece, e se a ANP pesquisou depois, o da ANP passa a valer.
    """
    merged: dict[str, dict[str, Any]] = {}
    for fuel in sorted({*manual, *anp}):
        by_hand = manual.get(fuel)
        survey = anp.get(fuel)
        survey_item = (
            {
                "value": survey["value"],
                "updated": f"{survey['date']}T12:00:00+00:00",
                "source": "anp",
            }
            if survey
            else None
        )
        if by_hand and (
            not survey_item or by_hand["updated"] >= survey_item["updated"]
        ):
            merged[fuel] = {**by_hand, "source": "manual"}
        elif survey_item:
            merged[fuel] = survey_item
    return merged
