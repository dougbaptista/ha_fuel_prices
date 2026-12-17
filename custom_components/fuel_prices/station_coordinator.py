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
    CONF_STATIONS_FUEL,
    CONF_STATIONS_MAX,
    CONF_STATIONS_RADIUS,
    DEFAULT_STATIONS_FUEL,
    DEFAULT_STATIONS_MAX,
    DEFAULT_STATIONS_RADIUS,
    DOMAIN,
    HTTP_USER_AGENT,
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
    def home(self) -> tuple[float, float]:
        return float(self.hass.config.latitude), float(self.hass.config.longitude)

    # ------------------------------------------------------------ storage
    async def async_load(self) -> None:
        """Restaura do disco a última lista, os endereços e os preços."""
        stored = await self._store.async_load() or {}
        self._stations = stored.get("stations") or []
        self._addresses = stored.get("addresses") or {}
        self._prices = stored.get("prices") or {}
        if self._stations:
            # Recalcula a distância: a casa pode ter mudado nas configurações.
            self.async_set_updated_data(self._build())

    def _async_save(self) -> None:
        self._store.async_delay_save(
            lambda: {
                "stations": self._stations,
                "addresses": self._addresses,
                "prices": self._prices,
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
                    "prices": dict(self._prices.get(sid, {})),
                }
            )
        result.sort(key=lambda item: (item["distance_km"], item["id"]))
        return result

    # ------------------------------------------------------------ update
    async def _async_update_data(self) -> list[dict[str, Any]]:
        if self.radius_km <= 0:
            return []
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
