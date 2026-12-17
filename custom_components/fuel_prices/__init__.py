"""Integração Fuel Prices — preços de combustíveis da ANP e postos próximos."""

from __future__ import annotations

import logging
from pathlib import Path

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.typing import ConfigType

from .const import (
    ATTR_CNPJ,
    ATTR_FUEL,
    ATTR_PRICE,
    CARD_URL,
    CONF_CITY,
    DEFAULT_CITY,
    DOMAIN,
    FUEL_TYPES,
    PLATFORMS,
    PRICE_TYPES,
    SERVICE_CLEAR_STATION_PRICE,
    SERVICE_LINK_ANP_STATION,
    SERVICE_SET_STATION_PRICE,
    SERVICE_UNLINK_ANP_STATION,
    STATION_FUELS,
    VERSION,
    WS_ANP_STATIONS,
)
from .coordinator import FuelPriceCoordinator, selected_fuels
from .parser import legacy_unique_ids, make_unique_id
from .station_coordinator import StationCoordinator, stations_radius

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

CARD_FILE = Path(__file__).parent / "www" / "postos-card.js"


def _card_mtime() -> int:
    """Data de modificação do cartão, para furar o cache do navegador."""
    try:
        return int(CARD_FILE.stat().st_mtime)
    except OSError:
        return 0


SET_PRICE_SCHEMA = vol.Schema(
    {
        vol.Required("entity_id"): cv.entity_ids,
        vol.Required(ATTR_FUEL): vol.In(list(STATION_FUELS)),
        vol.Required(ATTR_PRICE): vol.Any(vol.Coerce(float), cv.string),
    }
)
LINK_ANP_SCHEMA = vol.Schema(
    {vol.Required("entity_id"): cv.entity_id, vol.Required(ATTR_CNPJ): cv.string}
)
UNLINK_ANP_SCHEMA = vol.Schema({vol.Required("entity_id"): cv.entity_ids})
CLEAR_PRICE_SCHEMA = vol.Schema(
    {
        vol.Required("entity_id"): cv.entity_ids,
        vol.Optional(ATTR_FUEL): vol.In(list(STATION_FUELS)),
    }
)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Registra os serviços e o cartão dos postos (uma vez por instância)."""
    hass.data.setdefault(DOMAIN, {})
    _async_register_services(hass)
    _async_register_websocket(hass)
    await _async_register_card(hass)
    return True


async def _async_register_card(hass: HomeAssistant) -> None:
    """Serve o cartão ``custom:postos-card`` e o carrega no frontend.

    Assim quem instala pelo HACS não precisa adicionar o recurso à mão. Se o
    frontend não estiver disponível (testes, instalação mínima), segue sem.
    """
    try:
        from homeassistant.components.frontend import add_extra_js_url
        from homeassistant.components.http import StaticPathConfig

        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL, str(CARD_FILE), False)]
        )

        # A marca do arquivo entra no endereço: mudou o cartão, o navegador
        # baixa de novo em vez de usar a cópia antiga do cache.
        mtime = await hass.async_add_executor_job(_card_mtime)
        add_extra_js_url(hass, f"{CARD_URL}?v={VERSION}-{mtime}")
    except Exception:  # noqa: BLE001 - o cartão é opcional
        _LOGGER.warning("Não foi possível registrar o cartão dos postos", exc_info=True)


def _station_targets(
    hass: HomeAssistant, entity_ids: list[str]
) -> list[tuple[StationCoordinator, str]]:
    """Resolve entity_ids de postos para (coordinator, id do posto)."""
    registry = er.async_get(hass)
    marker = "_posto_"
    targets = []
    for entity_id in entity_ids:
        entry = registry.async_get(entity_id)
        if (
            entry is None
            or entry.platform != DOMAIN
            or marker not in (entry.unique_id or "")
        ):
            raise ServiceValidationError(f"{entity_id} não é um posto do Fuel Prices.")
        coordinator = hass.data.get(DOMAIN, {}).get(f"{entry.config_entry_id}_stations")
        if coordinator is None:
            raise ServiceValidationError(
                f"Os postos de {entity_id} não estão carregados."
            )
        targets.append((coordinator, entry.unique_id.split(marker, 1)[1]))
    return targets


@callback
def _async_register_services(hass: HomeAssistant) -> None:
    """Serviços para informar e apagar o preço de um posto."""

    async def set_price(call: ServiceCall) -> None:
        for coordinator, station_id in _station_targets(hass, call.data["entity_id"]):
            try:
                coordinator.async_set_price(
                    station_id, call.data[ATTR_FUEL], call.data[ATTR_PRICE]
                )
            except ValueError as err:
                raise ServiceValidationError(str(err)) from err

    async def clear_price(call: ServiceCall) -> None:
        for coordinator, station_id in _station_targets(hass, call.data["entity_id"]):
            coordinator.async_clear_price(station_id, call.data.get(ATTR_FUEL))

    async def link_anp(call: ServiceCall) -> None:
        ((coordinator, station_id),) = _station_targets(hass, [call.data["entity_id"]])
        try:
            coordinator.async_link_anp(station_id, call.data[ATTR_CNPJ])
        except ValueError as err:
            raise ServiceValidationError(
                f"O CNPJ {err} não está na pesquisa da ANP deste município."
            ) from err

    async def unlink_anp(call: ServiceCall) -> None:
        for coordinator, station_id in _station_targets(hass, call.data["entity_id"]):
            coordinator.async_unlink_anp(station_id)

    hass.services.async_register(
        DOMAIN, SERVICE_LINK_ANP_STATION, link_anp, schema=LINK_ANP_SCHEMA
    )
    hass.services.async_register(
        DOMAIN, SERVICE_UNLINK_ANP_STATION, unlink_anp, schema=UNLINK_ANP_SCHEMA
    )
    hass.services.async_register(
        DOMAIN, SERVICE_SET_STATION_PRICE, set_price, schema=SET_PRICE_SCHEMA
    )
    hass.services.async_register(
        DOMAIN, SERVICE_CLEAR_STATION_PRICE, clear_price, schema=CLEAR_PRICE_SCHEMA
    )


@callback
def _async_register_websocket(hass: HomeAssistant) -> None:
    """Lista dos postos da pesquisa da ANP, para o cartão ligar cada um."""
    try:
        from homeassistant.components import websocket_api
    except ImportError:  # testes / instalação mínima
        return

    @websocket_api.websocket_command({vol.Required("type"): WS_ANP_STATIONS})
    @callback
    def ws_anp_stations(hass: HomeAssistant, connection, msg) -> None:
        seen: dict[str, dict] = {}
        for key, value in hass.data.get(DOMAIN, {}).items():
            if isinstance(value, StationCoordinator) and key.endswith("_stations"):
                for item in value.anp_stations():
                    seen.setdefault(item["cnpj"], item)
        connection.send_result(msg["id"], list(seen.values()))

    websocket_api.async_register_command(hass, ws_anp_stations)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Configura uma entrada da integração."""
    _async_migrate_unique_ids(hass, entry)

    _async_cleanup_deselected(hass, entry)
    _async_cleanup_station_devices(hass, entry)

    coordinator = FuelPriceCoordinator(hass, entry)
    await coordinator.async_config_entry_first_refresh()

    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coordinator

    if stations_radius(entry) > 0:
        stations = StationCoordinator(hass, entry)
        await stations.async_load()
        hass.data[DOMAIN][f"{entry.entry_id}_stations"] = stations
        # A primeira busca (OSM + endereços) pode levar dezenas de segundos:
        # roda em segundo plano para não atrasar a inicialização do HA. Os
        # postos guardados no disco já aparecem de imediato.
        entry.async_create_background_task(
            hass, stations.async_refresh(), f"{DOMAIN}_stations_first_refresh"
        )

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    # Sem isto, editar estado/município pelo fluxo de opções não teria efeito.
    entry.async_on_unload(entry.add_update_listener(_async_update_listener))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Descarrega uma entrada da integração."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        hass.data.get(DOMAIN, {}).pop(entry.entry_id, None)
        hass.data.get(DOMAIN, {}).pop(f"{entry.entry_id}_stations", None)
    return unload_ok


async def _async_update_listener(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Recarrega a integração quando as opções mudam."""
    await hass.config_entries.async_reload(entry.entry_id)


def _async_cleanup_deselected(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove do registro as entidades de combustíveis não selecionados.

    Sem isto, desmarcar um combustível deixaria 3 entidades órfãs por trás,
    marcadas como indisponíveis para sempre. Entidades de posto não entram
    nesta limpeza.
    """
    registry = er.async_get(hass)
    validos = {
        make_unique_id(entry.entry_id, fuel, price_type)
        for fuel in selected_fuels(entry)
        for price_type in PRICE_TYPES
    }
    if not validos:
        return  # nunca limpar tudo por causa de configuração vazia

    postos_ligados = stations_radius(entry) > 0
    for entity in er.async_entries_for_config_entry(registry, entry.entry_id):
        if "_posto_" in entity.unique_id:
            # Postos saem só quando o recurso é desligado (raio 0); os preços
            # ficam guardados para quando for religado.
            if not postos_ligados:
                registry.async_remove(entity.entity_id)
            continue
        # Identificadores legados são tratados pela migração, não aqui.
        if entity.unique_id.startswith(entry.entry_id) and (
            entity.unique_id not in validos
        ):
            _LOGGER.debug("Removendo %s (combustível desmarcado)", entity.entity_id)
            registry.async_remove(entity.entity_id)


def _async_migrate_unique_ids(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Migra os unique_ids da v1.1.0 para o formato baseado em entry_id.

    O formato antigo (``combustivel_tipo_municipio``) colidia entre municípios
    homônimos e se perderia ao trocar de cidade pelas opções. Idempotente.
    """
    registry = er.async_get(hass)
    city = entry.data.get(CONF_CITY, DEFAULT_CITY)
    migrated = 0

    for fuel in FUEL_TYPES:
        for price_type in PRICE_TYPES:
            new_id = make_unique_id(entry.entry_id, fuel, price_type)
            if registry.async_get_entity_id("sensor", DOMAIN, new_id):
                continue  # já migrado

            for old_id in legacy_unique_ids(fuel, price_type, city):
                entity_id = registry.async_get_entity_id("sensor", DOMAIN, old_id)
                if entity_id is None:
                    continue
                _LOGGER.debug("Migrando unique_id %s -> %s", old_id, new_id)
                registry.async_update_entity(entity_id, new_unique_id=new_id)
                migrated += 1
                break

    if migrated:
        _LOGGER.info("Migradas %d entidades para o novo unique_id.", migrated)


def _async_cleanup_station_devices(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove dispositivos de posto que não têm mais razão de existir.

    Saem todos quando o recurso é desligado (raio 0) e, sempre, o dispositivo
    único "Postos próximos" de uma versão de testes, antes de cada posto virar
    um dispositivo próprio.
    """
    registry = dr.async_get(hass)
    agrupado = f"{entry.entry_id}_postos"
    postos_ligados = stations_radius(entry) > 0
    for device in dr.async_entries_for_config_entry(registry, entry.entry_id):
        ids = {value for domain, value in device.identifiers if domain == DOMAIN}
        if agrupado in ids or (
            not postos_ligados and any("_posto_" in value for value in ids)
        ):
            registry.async_remove_device(device.id)
