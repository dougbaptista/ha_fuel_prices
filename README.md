# Fuel Prices (Preços de Combustíveis no Brasil)

Este componente personalizado para o Home Assistant busca e exibe os preços de combustíveis a partir dos dados publicados pela [Agência Nacional do Petróleo, Gás Natural e Biocombustíveis (ANP)](https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/precos/levantamento-de-precos-de-combustiveis-ultimas-semanas-pesquisadas). Ele extrai informações de um arquivo XLSX disponibilizado no site oficial e cria sensores que mostram os preços **mínimo**, **médio** e **máximo** para cada tipo de combustível, filtrando os dados pelo estado e município configurados.

## Recursos

- **Extração Automática:**  
  Busca automaticamente a URL do arquivo XLSX mais recente com os dados de preços semanais.

- **Suporte a Múltiplos Combustíveis:**  
  Extrai informações para os seguintes combustíveis:
  - Etanol Hidratado
  - Gasolina Comum
  - Gasolina Aditivada
  - GLP
  - GNV
  - Óleo Diesel
  - Óleo Diesel S10

- **Preços Mínimo, Médio e Máximo:**  
  Para cada combustível, o componente extrai e disponibiliza três valores:
  - **Mínimo**
  - **Médio**
  - **Máximo**

- **Filtragem por Estado e Município:**  
  Os dados são filtrados de acordo com os parâmetros de **estado** e **município** configurados na integração.  
  Por padrão, se não forem informados, os valores padrão são:
  - Estado: `SANTA CATARINA`
  - Município: `TUBARAO`

- **Postos próximos no mapa (opcional, v1.5.0):**  
  Os postos ao redor da sua casa, vindos do OpenStreetMap, viram entidades com
  localização, distância, bandeira e endereço. Você lança o preço de cada posto
  com um toque, e o cartão `custom:postos-card` mostra quem está mais barato e
  quem está mais perto.

## Pré-requisitos

- **Home Assistant:**  
  Versão **2024.11.0** ou superior.

- **HACS:**  
  É recomendado instalar o componente via HACS.

- **Dependências Python:**  
  Instaladas automaticamente pelo Home Assistant a partir do `manifest.json`:
  - `openpyxl`
  - `beautifulsoup4`

## Instalação via HACS

1. **Abra o HACS no Home Assistant:**  
   No menu lateral do Home Assistant, clique em "HACS".

2. **Adicionar Repositório Personalizado:**  
   - Clique em "Integrations".
   - Clique nos três pontos no canto superior direito e selecione "Custom repositories".
   - Adicione o repositório do componente (`https://github.com/dougbaptista/ha_fuel_prices`) e selecione "Integration" como tipo.
   - Clique em "Add".

3. **Instalar o Componente:**  
   Após adicionar o repositório, volte à lista de integrações em HACS, localize "Fuel Prices" e clique em "Install".

4. **Reinicie o Home Assistant:**  
   Após a instalação, reinicie o Home Assistant para que o componente seja carregado.

Ou adicione o repositório com um clique:

[![Abrir no HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=dougbaptista&repository=ha_fuel_prices&category=Integration)

## Configuração

1. Procure por **Fuel Prices** em **Configurações > Dispositivos e Serviços**.
2. O fluxo tem três passos: **estado**, **município** e **combustíveis**.

As listas são montadas a partir da planilha da ANP, então só aparece o que ela
realmente publica — atualmente **388 municípios** em todo o país. Se a sua
cidade não estiver na lista, é porque a ANP não coleta preços nela; escolha o
município pesquisado mais próximo.

No último passo, os combustíveis já vêm marcados conforme o que existe naquele
município (nem todos têm GNV, por exemplo). Cada combustível selecionado gera
três sensores: mínimo, médio e máximo.

Para mudar qualquer coisa depois, use **Configurar** na integração. As entidades
e o histórico são preservados; combustíveis desmarcados têm suas entidades
removidas.

## Postos próximos

A ANP só publica a média de cada município, não o preço de cada posto. Por
isso este recurso separa as duas coisas:

- **Onde estão os postos:** vem do [OpenStreetMap](https://www.openstreetmap.org),
  em um raio ao redor da localização da casa (Configurações › Sistema › Geral).
  A lista é atualizada uma vez por dia. Quando o OSM não tem o endereço do
  posto, ele é buscado uma única vez pela coordenada (Nominatim) e fica
  guardado.
- **Quanto custa em cada posto:** você informa, pelo cartão ou pela ação
  `fuel_prices.set_station_price`. Os preços ficam guardados e sobrevivem a
  reinícios. Isso permite, por exemplo, ler o painel do posto por foto com uma
  integração de IA e chamar a ação numa automação.

### Ligando

Em **Configurar**, o último passo pede:

| Opção | O que faz |
|---|---|
| Raio de busca | Distância máxima até a casa, em km. **0 desliga** o recurso e remove as entidades (os preços ficam guardados). |
| Quantidade máxima de postos | Os mais próximos primeiro. |
| Combustível exibido no mapa | Define o estado da entidade e o rótulo no mapa. |

Cada posto vira um dispositivo com uma entidade `sensor.posto_*`. O estado é o
preço do combustível principal, e os atributos trazem `latitude`, `longitude`,
`distance_km`, `brand`, `street`, `district`, `prices`, `prices_updated` e
`map_label`. Posto sem nome no OSM aparece como "Posto sem nome": renomeie o
dispositivo no HA ou corrija o cadastro no OpenStreetMap, pelo link na página
do dispositivo.

### Cartão

O cartão vem junto com a integração, então não é preciso adicionar recurso.

```yaml
type: custom:postos-card
title: Postos perto de casa
fuels: [gasolina_comum, etanol, diesel_s10]   # o primeiro define o "mais barato"
sort: preco          # preco | distancia
limit: 8
max_age_days: 7      # preço mais antigo que isso aparece apagado
```

Tocar num preço abre a janela para informar ou apagar o valor. Tocar na
distância abre a rota no Google Maps. O botão de lupa leva o mapa da mesma
página até o posto e o destaca.

### Mapa

Com o [auto-entities](https://github.com/thomasloven/lovelace-auto-entities), o
mapa pega todos os postos sozinho e mostra o preço no marcador:

```yaml
type: custom:auto-entities
card_param: entities
card:
  type: map
  theme_mode: dark
filter:
  include:
    - entity_id: zone.home
    - attributes:
        fuel_prices_station: true
      options:
        label_mode: attribute
        attribute: map_label
```

### Ações

```yaml
action: fuel_prices.set_station_price
data:
  entity_id: sensor.posto_fera
  fuel: gasolina_comum   # gasolina_comum, gasolina_aditivada, etanol, diesel_s10, diesel, gnv
  price: "5,89"
```

`fuel_prices.clear_station_price` apaga um combustível, ou todos se `fuel`
ficar vazio.

## Contribuição

Contribuições são bem-vindas! Se você tiver sugestões, encontrar bugs ou desejar melhorias, sinta-se à vontade para abrir uma issue ou enviar um pull request no repositório.

## Changelog

### v1.9.0

- **Como cruzar com a ANP** (Configurar › Como cruzar com a ANP): *nome, rua e número* (mais seguro), *nome e rua* (ignora o número) ou *só o nome*.
- **Selo de cruzamento** em cada posto: 100% quando nome, rua, número e bairro batem, e cai a cada divergência (verde, amarelo, vermelho). `ANP –` = sem ligação. Novo atributo `anp_match` (0 a 100) e `anp_manual`.
- **Filtro Cruzamento ANP** no cabeçalho: Todos, Incertos (abaixo de 100%) ou Sem ligação (lista e marcadores).
- Na janela do posto, **Confirmar este cruzamento** fixa a ligação automática. Escolhas manuais ficam gravadas e permanecem depois de recarregar ou reinstalar a integração.

### v1.8.0

- **Só com preço**: chave no título do mapa (ou no cabeçalho do cartão) que esconde os postos sem preço, na lista e nos marcadores.
- A barra da rota ganhou **Daqui / De casa** para escolher de onde o trajeto sai.
- Novo cartão `custom:postos-resumo-card`: só o acordeão dos preços da cidade (mínimo, média e máximo da ANP).

### v1.7.1

- Chave deslizante **"Preço no mapa"** no cabeçalho do cartão: alterna o texto
  dos marcadores entre o preço e a sigla da bandeira (fica guardada no aparelho).
- O selo "Mais barato" só aparece com 2 ou mais postos com preço.

### v1.7.0

- **Preço de cada posto, automático.** A integração lê a pesquisa semanal da
  ANP por posto (dados abertos, arquivos "últimas 4 semanas") do município
  configurado e preenche os preços dos postos do mapa. Cada preço mostra a
  origem ("ANP · há 5 d"). O que você informar à mão vale enquanto for mais
  novo que a pesquisa.
- A ANP pesquisa só uma amostra de postos (em Tubarão, 10). A ligação com os
  postos do OpenStreetMap é feita sozinha apenas quando há certeza (nome,
  rua e número batem); nos demais, escolha o posto da ANP na janela de preço
  do cartão, uma única vez. Serviços `fuel_prices.link_anp_station` e
  `fuel_prices.unlink_anp_station`.
- Os arquivos (cerca de 11 MB) são baixados no máximo duas vezes por dia.

### v1.6.0

- **Tocar no card destaca o posto no mapa da página e traça a rota** de onde
  você está até ele (posição do aparelho; sem permissão, a de casa). O trajeto
  vem do serviço público OSRM, que recebe só as duas coordenadas. Desligue com
  `route: false`.
- O botão do card agora é "Mostrar no Google Maps" (trajeto no aplicativo).
- **Marcador do mapa com o círculo da bandeira** (as mesmas cores do card),
  com o preço ou a sigla dentro; vale também para os marcadores que o mapa
  agrupa em bolhas. Os atributos `brand_initials`, `brand_color` e
  `brand_text_color` dos postos trazem a sigla e as cores.
- **Criar zona:** posto fora de qualquer zona ganha o botão que cria a zona do
  HA no local (só administrador); dentro de uma zona mostra o nome dela.
- **Resumo da cidade em acordeão** abaixo dos postos (`resumo:`), com o mínimo,
  a média e o máximo da ANP de cada combustível que você escolher.
- Editor visual do cartão.

### v1.5.1

- **Ver no mapa.** Cada card do `postos-card` ganhou um botão que leva o mapa
  da mesma página até o posto e o destaca por alguns segundos (sem mapa na
  página, abre o ponto no Google Maps).
- Posto sem preço mostra no mapa a sigla da bandeira (I, S, BR, BB...) em vez
  de "–".

### v1.5.0

- **Postos próximos.** Novo passo opcional nas opções: os postos ao redor de
  casa (OpenStreetMap) viram entidades com localização, distância, bandeira e
  endereço, e aparecem no mapa do HA com o preço no marcador.
- **Preço por posto.** Ações `fuel_prices.set_station_price` e
  `fuel_prices.clear_station_price`, com preços guardados entre reinícios.
- **Cartão `custom:postos-card`**, servido pela própria integração: bairro,
  nome, distância, preço por combustível, selos de mais barato e mais perto,
  edição com um toque e rota no Google Maps.
- Quem não ligar o recurso (raio 0, o padrão) não ganha entidades novas.

### v1.4.0

- **Escolha quais combustíveis acompanhar.** Antes eram sempre os 7, gerando 21
  entidades mesmo para quem só queria gasolina. O fluxo ganhou um terceiro
  passo, e a lista já vem marcada com os combustíveis que a ANP realmente
  publica para o município — nem todo lugar tem GNV, por exemplo.
- Desmarcar um combustível **remove** as entidades dele do registro, em vez de
  deixá-las órfãs e indisponíveis para sempre.
- Quem já tinha a integração instalada continua com os 7, sem mudança.

### v1.3.0

- **Estado e município viram listas de seleção.** Os dois campos eram texto
  livre. A ANP pesquisa apenas **388 municípios** dos 5.570 do país (Santa
  Catarina, por exemplo, tem 16), então digitar uma cidade não pesquisada
  instalava a integração normalmente e ela simplesmente nunca trazia dado.
  Agora o fluxo tem dois passos — estado e depois município — e as opções vêm
  da própria planilha da ANP, mostrando só o que existe de fato.
- Se a ANP estiver inacessível no momento da configuração, o formulário cai
  automaticamente para entrada livre, com aviso.

### v1.2.1

- **Precisão de exibição por unidade.** Combustível por litro continua com 3
  casas, como nas bombas (`6,299`), mas GLP e GNV passam a usar 2 — o botijão
  aparecia como `112,140 BRL/13kg`, que se lê como 112 mil.

### v1.2.0

**⚠️ Atualização de manutenção — leia a nota de migração abaixo.**

**Correções de bugs:**

- **Unidades corrigidas para GLP e GNV.** O GLP era exibido como preço por
  litro (e depois por quilo), mas a ANP o cota **por botijão de 13 kg** — daí
  valores como `R$ 112`. O GNV era exibido por litro, mas é cotado **por m³**.
  A unidade agora é lida da coluna `UNIDADE DE MEDIDA` da própria planilha, em
  vez de ser presumida.

- **O fluxo de opções passa a ter efeito.** As opções eram salvas em
  `entry.options`, mas o código só lia `entry.data` — editar estado/município
  não mudava nada. A configuração efetiva agora é `data + options` e a
  integração se recarrega automaticamente ao salvar.

- **`unique_id` sem colisão.** O identificador era `combustível_tipo_município`,
  que colidia entre municípios homônimos de estados diferentes. Agora é
  derivado do `entry_id`. **A migração é automática** e preserva o histórico
  das entidades existentes.

**Desempenho:**

- **O event loop não trava mais.** `load_workbook`, a varredura das ~40 mil
  linhas e o parsing HTML rodavam direto na corrotina, congelando todo o Home
  Assistant por segundos a cada atualização. Agora rodam em executor.
- Normalização de texto com cache e filtro pelo município antes do estado,
  reduzindo drasticamente o trabalho por linha.
- Logging preguiçoso (`%s`), eliminando formatação de string dentro do laço
  principal mesmo com DEBUG desligado.

**Segurança:**

- **Teto de download de 50 MB**, verificado por `Content-Length` e durante a
  leitura em blocos, evitando exaustão de memória por arquivo anômalo.
- **Validação do link extraído da página:** resolução correta com `urljoin`,
  exigência de HTTPS e restrição ao domínio `gov.br`.
- **Dependências fixadas** no `manifest.json`; `aiohttp` removido de lá, já que
  é dependência do próprio core (declará-la sem versão permitia atualizar a
  biblioteca de rede do Home Assistant durante a instalação).

**Qualidade e diagnóstico:**

- Cada falha (rede, HTTP, layout do site, aba ausente, coluna ausente,
  município inexistente) agora produz uma mensagem específica. Antes, todas
  apareciam como "Nenhum dado retornado", apontando para a causa errada.
- **Dados obsoletos são sinalizados.** O último valor válido continua sendo
  preservado durante falhas passageiras, mas após 14 dias as entidades ficam
  indisponíveis em vez de publicar um preço antigo como se fosse atual. A idade
  é medida pelo período de referência publicado na planilha (`period_start` /
  `period_end`), não pela hora do download.
- **Novos atributos:** `surveyed_stations` (quantos postos a ANP pesquisou —
  amostra pequena significa preço menos representativo), `period_start`,
  `period_end`, `last_successful_update` e `stale`.
- **Normalização defensiva** de estado, município e produto. A ANP hoje publica
  esses campos sem acento; a normalização garante que a integração continue
  funcionando caso isso mude, e aceita entrada acentuada do usuário
  (`Tubarão`, `Criciúma`) na configuração.
- `state_class: measurement` e `native_unit_of_measurement`, habilitando
  estatísticas de longo prazo (gráficos históricos).
- Todos os sensores agrupados sob um dispositivo por município.
- Fluxo de configuração valida a entrada e impede cadastrar o mesmo município
  duas vezes.
- Traduções completas (`en` + `pt-BR`), incluindo o fluxo de opções.
- CI deixou de mascarar falhas com `|| true` e ganhou validação `hassfest` e
  HACS; a suíte de testes agora cobre o parsing real da planilha.

#### Nota de migração

O diretório da integração foi renomeado de `custom_components/ha_fuel_prices`
para `custom_components/fuel_prices`, para coincidir com o domínio declarado no
`manifest.json` — requisito do Home Assistant e do `hassfest`.

Suas configurações e o histórico são preservados (o domínio `fuel_prices` não
mudou). Se você instalou via HACS, atualize normalmente e **remova a pasta
antiga** `custom_components/ha_fuel_prices` caso ela permaneça, antes de
reiniciar o Home Assistant.

### v1.1.0

**Melhorias de desempenho e estabilidade:**

- **Coordenador centralizado (DataUpdateCoordinator):** Os dados da ANP agora são buscados uma única vez e compartilhados entre todos os sensores. Antes, cada sensor (21 no total) fazia seu próprio download e processamento do arquivo — agora é apenas 1 requisição por ciclo.

- **Intervalo de atualização otimizado:** Atualização a cada 6 horas (os dados da ANP são semanais, não faz sentido consultar com mais frequência).

- **Remoção do pandas:** Substituído por leitura direta com `openpyxl` em modo `read_only`. Reduz significativamente o consumo de memória e o tempo de inicialização, especialmente em dispositivos como Raspberry Pi.

- **Leitura em memória do XLSX:** O arquivo XLSX agora é processado em memória (`BytesIO`) evitando gravação em disco temporário.

- **Preservação do histórico:** O sensor agora mantém o último valor válido quando os dados estão indisponíveis (erro de rede, arquivo corrompido, valor inválido). Isso evita "buracos" no histórico com estados `unknown/unavailable`.

- **Sessão HTTP reutilizável e timeouts:** Usa a sessão HTTP do Home Assistant (`async_get_clientsession`) com timeout, melhorando estabilidade e integração.

- **Edição pós-instalação:** Adicionado `Options Flow` para permitir editar `estado` e `município` depois da criação da integração.

### v1.0.0

- Versão inicial com busca de preços da ANP por município.

## Desenvolvimento

Se você deseja contribuir ou rodar verificações locais, siga estas instruções recomendadas.

- Instale Python 3.12 (mesma versão usada pelo CI).
- Crie e ative um ambiente virtual:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

- Atualize o pip e instale dependências de desenvolvimento:

```powershell
python -m pip install --upgrade pip
pip install -r requirements.txt -r requirements-dev.txt
python -m pip install pre-commit
```

- Rode os hooks do pre-commit (formatação e lint):

```powershell
pre-commit install
pre-commit run --all-files
```

- Rode os testes:

```powershell
pytest -q
```

Observações:
- O CI do repositório roda em Python 3.12 e **reprova** o build em qualquer erro de `black`, `isort`, `flake8` ou `pytest`.
- Toda a lógica de scraping e parsing vive em `custom_components/fuel_prices/parser.py`, que não importa nada do Home Assistant. Isso permite testá-la diretamente, com planilhas XLSX geradas em memória pelos testes.
- Não é necessário instalar `homeassistant` para rodar a suíte: `tests/conftest.py` instala stubs mínimos **apenas se** o pacote não estiver presente, então instalar o HA de verdade (ou o `pytest-homeassistant-custom-component`) continua funcionando.

### Estrutura

```
custom_components/fuel_prices/
├── __init__.py       # setup/unload da entrada, listener de opções, migração de unique_id
├── config_flow.py    # fluxos de configuração e opções
├── const.py          # constantes e limites
├── coordinator.py    # I/O HTTP, timeouts, teto de download, ponte com o executor
├── parser.py         # lógica pura: scraping, parsing do XLSX, normalização
├── sensor.py         # entidades (preços da ANP e postos)
├── services.yaml     # ações de preço por posto
├── station_coordinator.py  # postos: Overpass, Nominatim, armazenamento dos preços
├── stations.py       # lógica pura dos postos: consulta, distância, validação
└── www/postos-card.js      # cartão custom:postos-card
```

## Créditos e licença

Criado por [Douglas Baptista](https://dougsmarthome.com.br) (Doug Smart Home).
Licença [Apache 2.0](LICENSE). Se fizer fork ou redistribuir, mantenha o arquivo
[NOTICE](NOTICE) e indique que o projeto se baseia neste, com link para o original.
