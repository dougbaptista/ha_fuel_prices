// Cartão "Postos" da integração Fuel Prices (custom:postos-card).
//
// Lista os postos próximos de casa criados pela integração (entidades com o
// atributo fuel_prices_station), com bairro, nome, distância e o preço de cada
// combustível. Marca o mais barato e o mais perto. Tocar num preço abre uma
// janela para informar o valor (serviço fuel_prices.set_station_price); tocar
// na distância abre a rota no Google Maps; o botão de mapa centraliza e destaca
// o posto no cartão de mapa da mesma página.
//
// Configuração (tudo opcional):
//   type: custom:postos-card
//   title: Postos perto de casa
//   fuels: [gasolina_comum, etanol, diesel_s10]   # colunas, a 1ª define o "mais barato"
//   sort: preco            # preco | distancia
//   limit: 8               # quantos postos mostrar
//   entities: [sensor.posto_x, ...]   # em vez de achar todos sozinho
//   max_age_days: 7        # preço mais velho que isso aparece apagado

const VERSAO = "1.5.1";

const COMBUSTIVEIS = {
  gasolina_comum: { curto: "G. Comum", nome: "Gasolina comum", cor: "#f5a524" },
  gasolina_aditivada: { curto: "G. Aditiv.", nome: "Gasolina aditivada", cor: "#c084fc" },
  etanol: { curto: "Etanol", nome: "Etanol", cor: "#34d399" },
  diesel_s10: { curto: "D. S10", nome: "Diesel S10", cor: "#60a5fa" },
  diesel: { curto: "D. S500", nome: "Diesel S500", cor: "#93c5fd" },
  gnv: { curto: "GNV", nome: "GNV", cor: "#22d3ee" },
};

// Bandeiras conhecidas: sigla e cores do círculo.
const BANDEIRAS = [
  { chave: ["shell", "raizen", "raízen"], sigla: "S", fundo: "#ffd500", texto: "#dd1d21" },
  { chave: ["ipiranga"], sigla: "I", fundo: "#003b8e", texto: "#ffd200" },
  { chave: ["petrobras", "br", "vibra"], sigla: "BR", fundo: "#008542", texto: "#ffd200" },
  { chave: ["ale"], sigla: "ALE", fundo: "#0055a5", texto: "#ffffff" },
  { chave: ["texaco"], sigla: "T", fundo: "#e30613", texto: "#ffffff" },
];

const esc = (t) =>
  String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const brl = (v) => (v == null || isNaN(v) ? "–" : "R$" + Number(v).toFixed(2).replace(".", ","));

const km = (v) => {
  if (v == null) return "";
  return v < 1 ? `${Math.round(v * 1000)} m` : `${Number(v).toFixed(1).replace(".", ",")} km`;
};

function diasDesde(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (isNaN(t)) return null;
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const dia = new Date(t);
  dia.setHours(0, 0, 0, 0);
  return Math.round((hoje - dia) / 86400000);
}

function idadeTexto(dias) {
  if (dias == null) return "";
  if (dias <= 0) return "hoje";
  if (dias === 1) return "ontem";
  return `há ${dias} d`;
}

function bandeira(brand) {
  const b = String(brand || "").toLowerCase().trim();
  if (b) {
    const achada = BANDEIRAS.find((x) => x.chave.some((k) => b === k || b.startsWith(k + " ")));
    if (achada) return achada;
    return { sigla: b.slice(0, 2).toUpperCase(), fundo: "#475569", texto: "#ffffff" };
  }
  // Bandeira branca.
  return { sigla: "BB", fundo: "#e2e8f0", texto: "#334155" };
}

class PostosCard extends HTMLElement {
  setConfig(config) {
    const fuels = (config.fuels || ["gasolina_comum", "etanol", "diesel_s10"]).filter((f) => COMBUSTIVEIS[f]);
    this._config = {
      title: config.title ?? "Postos perto de casa",
      fuels: fuels.length ? fuels : ["gasolina_comum"],
      sort: config.sort === "distancia" ? "distancia" : "preco",
      limit: Number(config.limit) > 0 ? Number(config.limit) : 8,
      entities: Array.isArray(config.entities) ? config.entities : null,
      max_age_days: Number(config.max_age_days) > 0 ? Number(config.max_age_days) : 7,
    };
    this._sort = this._config.sort;
    this._assinatura = null;
    if (!this.shadowRoot) this._montar();
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const assinatura = this._postosIds()
      .map((id) => {
        const s = hass.states[id];
        return s ? `${id}:${s.last_updated}:${s.attributes.friendly_name}` : id;
      })
      .join("|");
    if (assinatura !== this._assinatura) {
      this._assinatura = assinatura;
      this._render();
    }
  }

  getCardSize() {
    return 2 + Math.ceil(Math.min(this._config?.limit || 8, this._postos().length) * 1.5);
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  static getStubConfig() {
    return { title: "Postos perto de casa", fuels: ["gasolina_comum", "etanol", "diesel_s10"], limit: 6 };
  }

  // ----------------------------------------------------------------- dados
  _postosIds() {
    if (!this._hass || !this._config) return [];
    if (this._config.entities) return this._config.entities;
    return Object.keys(this._hass.states).filter(
      (id) => id.startsWith("sensor.") && this._hass.states[id].attributes.fuel_prices_station === true
    );
  }

  _postos() {
    const hass = this._hass;
    if (!hass) return [];
    return this._postosIds()
      .map((id) => hass.states[id])
      .filter((s) => s && s.state !== "unavailable" && s.attributes.latitude != null)
      .map((s) => {
        const a = s.attributes;
        return {
          id: s.entity_id,
          nome: a.friendly_name || s.entity_id,
          bairro: a.district || a.street || a.city || "",
          endereco: [a.street, a.district].filter(Boolean).join(" · "),
          marca: a.brand,
          lat: a.latitude,
          lon: a.longitude,
          dist: a.distance_km,
          precos: a.prices || {},
          atualizados: a.prices_updated || {},
        };
      });
  }

  _ordenados() {
    const principal = this._config.fuels[0];
    const lista = this._postos();
    const porDist = (a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9);
    if (this._sort === "distancia") return lista.sort(porDist);
    return lista.sort((a, b) => {
      const pa = a.precos[principal];
      const pb = b.precos[principal];
      if (pa == null && pb == null) return porDist(a, b);
      if (pa == null) return 1;
      if (pb == null) return -1;
      return pa - pb || porDist(a, b);
    });
  }

  // ----------------------------------------------------------------- tela
  _montar() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>${PostosCard.estilo}</style>
      <ha-card>
        <div class="cab">
          <div class="titulo"></div>
          <div class="ordem">
            <button data-sort="preco">Mais barato</button>
            <button data-sort="distancia">Mais perto</button>
          </div>
        </div>
        <div class="lista"></div>
      </ha-card>
      <div class="fundo" hidden>
        <div class="janela" role="dialog" aria-modal="true">
          <div class="j-nome"></div>
          <div class="j-end"></div>
          <div class="j-fuels"></div>
          <label class="j-campo">
            <span>R$</span>
            <input type="text" inputmode="decimal" autocomplete="off" placeholder="5,89" />
          </label>
          <div class="j-erro"></div>
          <div class="j-botoes">
            <button class="j-apagar">Apagar</button>
            <span></span>
            <button class="j-cancelar">Cancelar</button>
            <button class="j-salvar">Salvar</button>
          </div>
        </div>
      </div>`;

    root.querySelector(".ordem").addEventListener("click", (ev) => {
      const b = ev.target.closest("button[data-sort]");
      if (!b) return;
      this._sort = b.dataset.sort;
      this._render();
    });

    root.querySelector(".lista").addEventListener("click", (ev) => {
      const preco = ev.target.closest(".preco");
      if (preco) {
        this._abrir(preco.dataset.id, preco.dataset.fuel);
        return;
      }
      const mapa = ev.target.closest(".vermapa");
      if (mapa) {
        this._verNoMapa(mapa.dataset.id);
        return;
      }
      const nome = ev.target.closest(".info");
      if (nome) this._maisInfo(nome.dataset.id);
    });

    const fundo = root.querySelector(".fundo");
    fundo.addEventListener("click", (ev) => {
      if (ev.target === fundo) this._fechar();
    });
    root.querySelector(".j-cancelar").addEventListener("click", () => this._fechar());
    root.querySelector(".j-salvar").addEventListener("click", () => this._salvar());
    root.querySelector(".j-apagar").addEventListener("click", () => this._apagar());
    root.querySelector(".j-fuels").addEventListener("click", (ev) => {
      const b = ev.target.closest("button[data-fuel]");
      if (b) this._escolherFuel(b.dataset.fuel);
    });
    const input = root.querySelector("input");
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") this._salvar();
      if (ev.key === "Escape") this._fechar();
    });
  }

  _render() {
    const root = this.shadowRoot;
    if (!root || !this._config) return;
    root.querySelector(".titulo").textContent = this._config.title || "";
    root.querySelectorAll(".ordem button").forEach((b) => b.classList.toggle("ativo", b.dataset.sort === this._sort));

    const lista = root.querySelector(".lista");
    if (!this._hass) return;
    const todos = this._ordenados();
    if (!todos.length) {
      lista.innerHTML = `<div class="vazio">Nenhum posto encontrado. Em Configurações › Dispositivos › Fuel Prices › Configurar, defina o raio dos postos próximos.</div>`;
      return;
    }

    const principal = this._config.fuels[0];
    const comPreco = todos.filter((p) => p.precos[principal] != null);
    const barato = comPreco.length ? comPreco.reduce((m, p) => (p.precos[principal] < m.precos[principal] ? p : m)) : null;
    const perto = todos.reduce((m, p) => ((p.dist ?? 1e9) < (m.dist ?? 1e9) ? p : m));

    lista.innerHTML = todos
      .slice(0, this._config.limit)
      .map((p) => this._postoHTML(p, p === barato, p === perto && p !== barato))
      .join("");
  }

  _postoHTML(p, barato, perto) {
    const band = bandeira(p.marca);
    const fita = barato
      ? `<div class="fita barato">Mais barato</div>`
      : perto
        ? `<div class="fita perto">Mais perto</div>`
        : "";
    const rota = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
    const precos = this._config.fuels
      .map((f) => {
        const info = COMBUSTIVEIS[f];
        const v = p.precos[f];
        const dias = diasDesde(p.atualizados[f]);
        const velho = dias != null && dias > this._config.max_age_days;
        return `
          <button class="preco ${v == null ? "sem" : ""} ${velho ? "velho" : ""}" data-id="${esc(p.id)}" data-fuel="${f}"
                  title="${esc(info.nome)}: toque para informar o preço">
            <span class="rot" style="color:${info.cor}">${esc(info.curto)}</span>
            <span class="val">${v == null ? "+ preço" : brl(v)}</span>
            <span class="idade">${v == null ? "" : idadeTexto(dias)}</span>
          </button>`;
      })
      .join("");
    return `
      <div class="posto">
        ${fita}
        <div class="topo">
          <div class="logo" style="background:${band.fundo};color:${band.texto}">${esc(band.sigla)}</div>
          <div class="info" data-id="${esc(p.id)}">
            <div class="bairro">${esc(p.bairro)}</div>
            <div class="nome">${esc(p.nome)}</div>
          </div>
          <button class="vermapa" data-id="${esc(p.id)}" title="Mostrar no mapa">
            <ha-icon icon="mdi:map-search-outline"></ha-icon>
          </button>
          <a class="dist" href="${rota}" target="_blank" rel="noopener" title="Abrir rota no Google Maps">
            <ha-icon icon="mdi:map-marker-outline"></ha-icon>${esc(km(p.dist))}
          </a>
        </div>
        <div class="precos">${precos}</div>
      </div>`;
  }

  // ----------------------------------------------------------------- edição
  _abrir(id, fuel) {
    const p = this._postos().find((x) => x.id === id);
    if (!p) return;
    this._edit = { id, fuel };
    const root = this.shadowRoot;
    root.querySelector(".j-nome").textContent = p.nome;
    root.querySelector(".j-end").textContent = p.endereco;
    root.querySelector(".j-fuels").innerHTML = Object.entries(COMBUSTIVEIS)
      .map(([k, c]) => `<button data-fuel="${k}" style="--cor:${c.cor}">${esc(c.nome)}</button>`)
      .join("");
    root.querySelector(".fundo").hidden = false;
    this._escolherFuel(fuel);
  }

  _escolherFuel(fuel) {
    this._edit.fuel = fuel;
    const root = this.shadowRoot;
    const p = this._postos().find((x) => x.id === this._edit.id);
    root.querySelectorAll(".j-fuels button").forEach((b) => b.classList.toggle("ativo", b.dataset.fuel === fuel));
    const v = p?.precos[fuel];
    const input = root.querySelector("input");
    input.value = v == null ? "" : Number(v).toFixed(2).replace(".", ",");
    root.querySelector(".j-apagar").disabled = v == null;
    root.querySelector(".j-erro").textContent = "";
    setTimeout(() => {
      input.focus();
      input.select();
    }, 30);
  }

  _fechar() {
    this.shadowRoot.querySelector(".fundo").hidden = true;
    this._edit = null;
  }

  async _salvar() {
    if (!this._edit) return;
    const root = this.shadowRoot;
    const bruto = root.querySelector("input").value.trim().replace(/\s|R\$/g, "").replace(",", ".");
    const valor = Number(bruto);
    if (!bruto || isNaN(valor) || valor < 0.5 || valor > 50) {
      root.querySelector(".j-erro").textContent = "Digite um preço válido, por exemplo 5,89.";
      return;
    }
    await this._chamar("set_station_price", { fuel: this._edit.fuel, price: valor });
  }

  async _apagar() {
    if (!this._edit) return;
    await this._chamar("clear_station_price", { fuel: this._edit.fuel });
  }

  async _chamar(servico, dados) {
    const root = this.shadowRoot;
    try {
      await this._hass.callService("fuel_prices", servico, { entity_id: this._edit.id, ...dados });
      this._fechar();
    } catch (err) {
      root.querySelector(".j-erro").textContent = err?.message || "Não foi possível salvar.";
    }
  }

  // ----------------------------------------------------------------- mapa
  // Os cartões de mapa do HA (ha-map) ficam dentro de vários shadow roots.
  static _acharMapas(raiz = document, achados = []) {
    raiz.querySelectorAll("*").forEach((el) => {
      if (el.localName === "ha-map") achados.push(el);
      if (el.shadowRoot) PostosCard._acharMapas(el.shadowRoot, achados);
    });
    return achados;
  }

  _verNoMapa(id) {
    const p = this._postos().find((x) => x.id === id);
    if (!p) return;
    const mapa = PostosCard._acharMapas().find(
      (m) => m.offsetParent !== null && (m.leafletMap || typeof m.setView === "function")
    );
    if (!mapa) {
      // Sem cartão de mapa na página: abre o ponto no Google Maps.
      window.open(`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`, "_blank", "noopener");
      return;
    }
    mapa.scrollIntoView({ behavior: "smooth", block: "center" });
    if (mapa.leafletMap && mapa.Leaflet) this._destacarLeaflet(mapa, p);
    else this._destacarMapLibre(mapa, p);
  }

  // HA 2026.12+: ha-map com MapLibre. Centraliza e faz o marcador do posto pulsar.
  _destacarMapLibre(mapa, p) {
    const zoom = Math.max(mapa.getView?.()?.zoom ?? 0, 16);
    mapa.setView([p.lat, p.lon], zoom);
    clearTimeout(this._destaqueTimer);
    this._destaqueTimer = setTimeout(() => {
      const marcador = mapa._entityMarkers?.get?.(p.id);
      if (!marcador?.animate) return;
      marcador.animate(
        [
          { filter: "drop-shadow(0 0 0 #f5c518)" },
          { filter: "drop-shadow(0 0 14px #f5c518) drop-shadow(0 0 4px #f5c518)" },
          { filter: "drop-shadow(0 0 0 #f5c518)" },
        ],
        { duration: 1100, iterations: 5, easing: "ease-in-out" }
      );
    }, 350);
  }

  // HA mais antigo: ha-map com Leaflet. Centraliza e desenha um anel com o nome.
  _destacarLeaflet(mapa, p) {
    const L = mapa.Leaflet;
    const lmap = mapa.leafletMap;
    lmap.flyTo([p.lat, p.lon], Math.max(lmap.getZoom(), 16), { duration: 0.8 });
    if (this._destaque) this._destaque.remove();
    clearTimeout(this._destaqueTimer);
    const alvo = L.circleMarker([p.lat, p.lon], {
      radius: 26,
      color: "#f5c518",
      weight: 3,
      fillColor: "#f5c518",
      fillOpacity: 0.15,
      interactive: false,
    }).addTo(lmap);
    alvo.bindTooltip(p.nome, { permanent: true, direction: "top", offset: [0, -26] });
    this._destaque = alvo;
    this._destaqueTimer = setTimeout(() => {
      alvo.remove();
      if (this._destaque === alvo) this._destaque = null;
    }, 8000);
  }

  _maisInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }
}

PostosCard.estilo = `
  :host { display: block; }
  ha-card { padding: 14px; overflow: hidden; }
  .cab { display: flex; align-items: center; gap: 10px; margin: 2px 2px 12px; flex-wrap: wrap; }
  .titulo { font-size: 16px; font-weight: 600; flex: 1; color: var(--primary-text-color); }
  .ordem { display: flex; gap: 6px; }
  .ordem button, .j-fuels button {
    font: inherit; font-size: 12px; padding: 5px 11px; border-radius: 999px; cursor: pointer;
    background: transparent; color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(255,255,255,.15));
  }
  .ordem button.ativo { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: transparent; }
  .lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
  .vazio { color: var(--secondary-text-color); font-size: 13px; padding: 8px 2px; }
  .posto {
    position: relative; overflow: hidden; border-radius: 14px; padding: 12px 12px 10px;
    background: color-mix(in srgb, var(--primary-text-color) 4%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-text-color) 10%, transparent);
  }
  .topo { display: flex; align-items: center; gap: 10px; padding-right: 54px; }
  .logo {
    flex: none; width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center;
    font-weight: 800; font-size: 13px; letter-spacing: -.5px; box-shadow: 0 0 0 2px rgba(0,0,0,.15) inset;
  }
  .info { min-width: 0; flex: 1; cursor: pointer; }
  .bairro { font-size: 11px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .nome { font-size: 14px; font-weight: 600; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dist {
    flex: none; display: flex; align-items: center; gap: 2px; font-size: 12px; text-decoration: none;
    color: var(--secondary-text-color); white-space: nowrap;
  }
  .dist ha-icon { --mdc-icon-size: 15px; color: #34d399; }
  .vermapa {
    flex: none; display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border-radius: 50%;
    background: transparent; border: 1px solid color-mix(in srgb, var(--primary-text-color) 14%, transparent);
    color: var(--secondary-text-color); cursor: pointer;
  }
  .vermapa:hover { color: var(--primary-color); border-color: var(--primary-color); }
  .vermapa ha-icon { --mdc-icon-size: 17px; }
  .fita {
    position: absolute; top: 14px; right: -34px; width: 120px; transform: rotate(45deg);
    text-align: center; font-size: 9.5px; font-weight: 700; padding: 3px 0; letter-spacing: .3px;
    text-transform: uppercase; box-shadow: 0 2px 6px rgba(0,0,0,.25);
  }
  .fita.barato { background: #f5c518; color: #1f2937; }
  .fita.perto { background: #94a3b8; color: #0f172a; }
  .precos { display: flex; gap: 6px; margin-top: 10px; border-top: 1px solid color-mix(in srgb, var(--primary-text-color) 8%, transparent); padding-top: 8px; }
  .preco {
    flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px;
    font: inherit; background: none; border: 0; padding: 4px 4px; border-radius: 8px; cursor: pointer; text-align: left;
  }
  .preco:hover { background: color-mix(in srgb, var(--primary-text-color) 6%, transparent); }
  .rot { font-size: 11px; font-weight: 600; }
  .val { font-size: 17px; font-weight: 700; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .preco.sem .val { font-size: 12px; font-weight: 500; color: var(--secondary-text-color); padding: 3px 0; }
  .preco.velho .val { opacity: .5; }
  .idade { font-size: 10px; color: var(--secondary-text-color); min-height: 12px; }
  .fundo {
    position: fixed; inset: 0; z-index: 999; display: grid; place-items: center;
    background: rgba(0,0,0,.55); backdrop-filter: blur(2px);
  }
  .fundo[hidden] { display: none; }
  .janela {
    width: min(360px, calc(100vw - 32px)); border-radius: 16px; padding: 18px;
    background: var(--ha-card-background, var(--card-background-color, #1c1c1c));
    color: var(--primary-text-color); box-shadow: 0 12px 40px rgba(0,0,0,.45);
    border: 1px solid color-mix(in srgb, var(--primary-text-color) 12%, transparent);
  }
  .j-nome { font-size: 16px; font-weight: 700; }
  .j-end { font-size: 12px; color: var(--secondary-text-color); margin: 2px 0 12px; }
  .j-fuels { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
  .j-fuels button.ativo { background: var(--cor); color: #111; border-color: transparent; font-weight: 600; }
  .j-campo {
    display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 12px;
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-text-color) 14%, transparent);
  }
  .j-campo span { color: var(--secondary-text-color); font-weight: 600; }
  .j-campo input {
    flex: 1; min-width: 0; font: inherit; font-size: 24px; font-weight: 700; background: none; border: 0; outline: none;
    color: var(--primary-text-color); font-variant-numeric: tabular-nums;
  }
  .j-erro { color: var(--error-color, #ef4444); font-size: 12px; min-height: 16px; margin: 6px 2px 0; }
  .j-botoes { display: flex; gap: 8px; margin-top: 8px; }
  .j-botoes span { flex: 1; }
  .j-botoes button {
    font: inherit; font-size: 14px; padding: 8px 14px; border-radius: 10px; cursor: pointer; border: 0;
    background: transparent; color: var(--primary-text-color);
  }
  .j-botoes .j-salvar { background: var(--primary-color); color: var(--text-primary-color, #fff); font-weight: 600; }
  .j-botoes .j-apagar { color: var(--error-color, #ef4444); }
  .j-botoes .j-apagar:disabled { opacity: .35; cursor: default; }
`;

if (!customElements.get("postos-card")) {
  customElements.define("postos-card", PostosCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "postos-card",
    name: "Postos",
    description: "Postos próximos com preço por combustível, distância e o mais barato (Fuel Prices)",
    preview: false,
  });
  console.info(`%c POSTOS-CARD %c ${VERSAO} `, "background:#f5a524;color:#111;font-weight:700", "background:#333;color:#fff");
}
