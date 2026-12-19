"""Constantes da integração Fuel Prices."""

from __future__ import annotations

from datetime import timedelta
from typing import Final

DOMAIN: Final = "fuel_prices"
VERSION: Final = "1.9.0"
PLATFORMS: Final = ["sensor"]

CONF_STATE: Final = "state"
CONF_CITY: Final = "city"
CONF_FUELS: Final = "fuels"

DEFAULT_STATE: Final = "SANTA CATARINA"
DEFAULT_CITY: Final = "TUBARAO"

BASE_URL: Final = (
    "https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/"
    "precos/levantamento-de-precos-de-combustiveis-ultimas-semanas-pesquisadas"
)

# Hosts aceitos ao seguir o link extraído da página da ANP.
ALLOWED_HOST_SUFFIX: Final = ".gov.br"

# Os dados da ANP são semanais; 6 horas é folgado para pegar a nova publicação.
UPDATE_INTERVAL: Final = timedelta(hours=6)

# Após esse período sem uma coleta bem-sucedida o valor em cache é considerado
# obsoleto e as entidades passam a reportar indisponibilidade.
MAX_DATA_AGE: Final = timedelta(days=14)

PAGE_TIMEOUT: Final = 30
DOWNLOAD_TIMEOUT: Final = 60

# Teto de download para evitar exaustão de memória (zip bomb / arquivo anômalo).
MAX_DOWNLOAD_BYTES: Final = 50 * 1024 * 1024
DOWNLOAD_CHUNK_SIZE: Final = 64 * 1024

# Nomes já normalizados (sem acento, maiúsculas) como aparecem após o parsing.
FUEL_TYPES: Final = (
    "ETANOL HIDRATADO",
    "GASOLINA COMUM",
    "GASOLINA ADITIVADA",
    "GLP",
    "GNV",
    "OLEO DIESEL",
    "OLEO DIESEL S10",
)

PRICE_TYPES: Final = ("min", "med", "max")

PRICE_TYPE_NAMES: Final = {"min": "Mínimo", "med": "Médio", "max": "Máximo"}

FUEL_ICONS: Final = {
    "ETANOL HIDRATADO": "mdi:gas-station",
    "GASOLINA COMUM": "mdi:gas-station",
    "GASOLINA ADITIVADA": "mdi:gas-station",
    "GLP": "mdi:gas-cylinder",
    "GNV": "mdi:gas-cylinder",
    "OLEO DIESEL": "mdi:fuel",
    "OLEO DIESEL S10": "mdi:fuel",
}

# A planilha traz a coluna "UNIDADE DE MEDIDA"; estes mapas apenas traduzem o
# rótulo da ANP para exibição. O GLP é cotado por botijão de 13 kg e o GNV por
# metro cúbico — tratá-los como litro (como até a v1.1.0) exibia dado errado.
UNIT_TRANSLATIONS: Final = {
    "R$/L": "BRL/L",
    "R$/13KG": "BRL/13kg",
    "R$/M³": "BRL/m³",
    "R$/M3": "BRL/m³",
    "R$/KG": "BRL/kg",
}

# Usados só se a coluna de unidade sumir da planilha.
FALLBACK_UNITS: Final = {"GLP": "BRL/13kg", "GNV": "BRL/m³"}
DEFAULT_UNIT: Final = "BRL/L"

# Combustível por litro é exibido com 3 casas, como nas bombas (6,299). Botijão
# de GLP e GNV por m³ a ANP publica com 2, e 3 casas deixam "112,140" parecendo
# 112 mil.
PRECISION_BY_UNIT: Final = {"BRL/L": 3}
DEFAULT_PRECISION: Final = 2

# --------------------------------------------------------------------------
# Postos próximos (OpenStreetMap + preços informados pelo usuário)
# --------------------------------------------------------------------------

CONF_STATIONS_RADIUS: Final = "stations_radius_km"
CONF_STATIONS_MAX: Final = "stations_max"
CONF_STATIONS_FUEL: Final = "stations_main_fuel"
CONF_STATIONS_MATCH: Final = "stations_match"

# Como cruzar o posto do mapa com o da pesquisa da ANP.
MATCH_STRICT: Final = "strict"  # nome + rua + número
MATCH_NO_NUMBER: Final = "no_number"  # nome + rua (ignora o número)
MATCH_NAME_ONLY: Final = "name_only"  # só o nome
MATCH_MODES: Final = (MATCH_STRICT, MATCH_NO_NUMBER, MATCH_NAME_ONLY)
DEFAULT_STATIONS_MATCH: Final = MATCH_STRICT

# 0 desliga o recurso: quem só quer a média da cidade não ganha entidades novas.
DEFAULT_STATIONS_RADIUS: Final = 0
DEFAULT_STATIONS_MAX: Final = 20
DEFAULT_STATIONS_FUEL: Final = "gasolina_comum"
MAX_STATIONS_RADIUS: Final = 30
MAX_STATIONS: Final = 60

# Chave -> (rótulo, unidade). A ordem é a dos cartões.
STATION_FUELS: Final = {
    "gasolina_comum": ("Gasolina comum", "BRL/L"),
    "gasolina_aditivada": ("Gasolina aditivada", "BRL/L"),
    "etanol": ("Etanol", "BRL/L"),
    "diesel_s10": ("Diesel S10", "BRL/L"),
    "diesel": ("Diesel S500", "BRL/L"),
    "gnv": ("GNV", "BRL/m³"),
}

# Servidores públicos do Overpass, tentados em ordem.
OVERPASS_URLS: Final = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)
NOMINATIM_REVERSE_URL: Final = "https://nominatim.openstreetmap.org/reverse"

# A política de uso do OSM pede identificação do cliente.
HTTP_USER_AGENT: Final = (
    "HomeAssistant-FuelPrices/1.5 (+https://github.com/dougbaptista/ha_fuel_prices)"
)

# Posto quase não muda de lugar: uma consulta por dia é mais que suficiente.
STATIONS_UPDATE_INTERVAL: Final = timedelta(hours=24)
OVERPASS_TIMEOUT: Final = 45
NOMINATIM_TIMEOUT: Final = 15
# Política do Nominatim: no máximo 1 requisição por segundo.
NOMINATIM_DELAY: Final = 1.1
# Endereços buscados por atualização; o resto fica para a próxima.
NOMINATIM_MAX_PER_UPDATE: Final = 40

# Preço por posto da pesquisa semanal da ANP (dados abertos, atualizados toda
# semana). São ~11 MB: baixa no máximo duas vezes por dia.
ANP_STATION_CSV_URLS: Final = (
    "https://www.gov.br/anp/pt-br/centrais-de-conteudo/dados-abertos/arquivos/"
    "shpc/qus/ultimas-4-semanas-gasolina-etanol.csv",
    "https://www.gov.br/anp/pt-br/centrais-de-conteudo/dados-abertos/arquivos/"
    "shpc/qus/ultimas-4-semanas-diesel-gnv.csv",
)
ANP_STATION_REFRESH: Final = timedelta(hours=12)
ANP_STATION_TIMEOUT: Final = 240

STORAGE_VERSION: Final = 1

SERVICE_SET_STATION_PRICE: Final = "set_station_price"
SERVICE_CLEAR_STATION_PRICE: Final = "clear_station_price"
SERVICE_LINK_ANP_STATION: Final = "link_anp_station"
SERVICE_UNLINK_ANP_STATION: Final = "unlink_anp_station"
ATTR_CNPJ: Final = "cnpj"
WS_ANP_STATIONS: Final = "fuel_prices/anp_stations"
ATTR_FUEL: Final = "fuel"
ATTR_PRICE: Final = "price"

# Atributo que o cartão usa para achar as entidades de posto sozinho.
STATION_MARKER_ATTR: Final = "fuel_prices_station"

CARD_URL: Final = "/fuel_prices/postos-card.js"
