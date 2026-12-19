// Cartão "Postos" da integração Fuel Prices (custom:postos-card).
//
// Lista os postos próximos de casa criados pela integração (entidades com o
// atributo fuel_prices_station), com bairro, nome, distância e o preço de cada
// combustível. Marca o mais barato e o mais perto.
//
//  - Tocar num preço abre uma janela para informar o valor.
//  - Tocar no card destaca o posto no mapa da mesma página e traça a rota de
//    onde você está até ele (posição do aparelho; sem permissão, a de casa).
//  - O botão do Google Maps abre o trajeto no aplicativo.
//  - Posto fora de qualquer zona ganha o botão "Criar zona" (só admin).
//  - Preço de cada posto: vem sozinho da pesquisa semanal da ANP (marcado "ANP")
//    quando o posto está ligado a um posto pesquisado; o que você informar à
//    mão vale enquanto for mais novo que a pesquisa.
//  - A chave "Preço no mapa" (cabeçalho) alterna o texto dos marcadores do mapa
//    entre o preço e a sigla da bandeira; a escolha fica guardada no aparelho.
//  - A chave "Só com preço" (no título do mapa da página, ou no cabeçalho do
//    cartão quando não há mapa) esconde os postos sem preço, na lista e no mapa.
//  - Na barra da rota, "Daqui" / "De casa" escolhe de onde o trajeto sai.
//  - "custom:postos-resumo-card" mostra só o acordeão dos preços da cidade.
//  - "resumo" mostra, abaixo dos postos, entidades que a integração trouxe
//    (mínimo/média/máximo da ANP por combustível) em cards de acordeão.
//
// Configuração (tudo opcional; há editor visual):
//   type: custom:postos-card
//   title: Postos perto de casa
//   fuels: [gasolina_comum, etanol, diesel_s10]   # colunas, a 1ª define o "mais barato"
//   sort: preco            # preco | distancia
//   limit: 8               # quantos postos mostrar
//   entities: [sensor.posto_x, ...]   # em vez de achar todos sozinho
//   max_age_days: 7        # preço mais velho que isso aparece apagado
//   route: true            # traçar a rota ao tocar no card (usa o OSRM público)
//   resumo_title: Média da cidade (ANP)
//   resumo: [sensor.preco_gasolina_comum_tubarao_medio, ...]

const VERSAO = "1.8.0";

const COMBUSTIVEIS = {
  gasolina_comum: { curto: "G. Comum", nome: "Gasolina comum", cor: "#f5a524" },
  gasolina_aditivada: { curto: "G. Aditiv.", nome: "Gasolina aditivada", cor: "#c084fc" },
  etanol: { curto: "Etanol", nome: "Etanol", cor: "#34d399" },
  diesel_s10: { curto: "D. S10", nome: "Diesel S10", cor: "#60a5fa" },
  diesel: { curto: "D. S500", nome: "Diesel S500", cor: "#93c5fd" },
  gnv: { curto: "GNV", nome: "GNV", cor: "#22d3ee" },
};

// Nomes dos combustíveis como a ANP os chama.
const ANP_NOMES = {
  "GASOLINA COMUM": "Gasolina comum",
  "GASOLINA ADITIVADA": "Gasolina aditivada",
  "ETANOL HIDRATADO": "Etanol",
  GLP: "GLP (botijão 13 kg)",
  GNV: "GNV",
  "OLEO DIESEL": "Diesel S500",
  "OLEO DIESEL S10": "Diesel S10",
};
const ANP_TIPOS = { min: "Mínimo", med: "Média", max: "Máximo" };

// Plano B para integração antiga que ainda não manda as cores da bandeira.
const BANDEIRAS = [
  { chave: ["shell", "raizen", "raízen"], sigla: "S", fundo: "#ffd500", texto: "#dd1d21" },
  { chave: ["ipiranga"], sigla: "I", fundo: "#003b8e", texto: "#ffd200" },
  { chave: ["petrobras", "br", "vibra"], sigla: "BR", fundo: "#008542", texto: "#ffd200" },
  { chave: ["ale"], sigla: "ALE", fundo: "#0055a5", texto: "#ffffff" },
  { chave: ["texaco"], sigla: "T", fundo: "#e30613", texto: "#ffffff" },
];

const OSRM = "https://router.project-osrm.org/route/v1/driving";

const esc = (t) =>
  String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const brl = (v) => (v == null || isNaN(v) ? "–" : "R$" + Number(v).toFixed(2).replace(".", ","));
const brlEspaco = (v) => (v == null || isNaN(v) ? "–" : "R$ " + Number(v).toFixed(2).replace(".", ","));

const km = (v) => {
  if (v == null) return "";
  return v < 1 ? `${Math.round(v * 1000)} m` : `${Number(v).toFixed(1).replace(".", ",")} km`;
};

const minutos = (s) => {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
};

const dataCurta = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}` : "";
};

function metros(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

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

function bandeira(marca) {
  const b = String(marca || "").toLowerCase().trim();
  if (b) {
    const achada = BANDEIRAS.find((x) => x.chave.some((k) => b === k || b.startsWith(k + " ")));
    if (achada) return achada;
    return { sigla: b.slice(0, 2).toUpperCase(), fundo: "#475569", texto: "#ffffff" };
  }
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
      entities: Array.isArray(config.entities) && config.entities.length ? config.entities : null,
      max_age_days: Number(config.max_age_days) > 0 ? Number(config.max_age_days) : 7,
      route: config.route !== false,
      resumo: Array.isArray(config.resumo) ? config.resumo : [],
      resumo_title: config.resumo_title ?? "Preços da cidade (ANP)",
      somente_resumo: config.somente_resumo === true,
    };
    this._sort = this._config.sort;
    this._precoNoMapa = PostosCard._lerLS("postos-card:preco-mapa", "1") !== "0";
    this._soComPreco = PostosCard._lerLS("postos-card:so-preco", "0") === "1";
    this._filtroAnp = ["todos", "incertos", "sem"].includes(PostosCard._lerLS("postos-card:anp-filtro", "todos")) ? PostosCard._lerLS("postos-card:anp-filtro", "todos") : "todos";
    this._origemModo = PostosCard._lerLS("postos-card:origem", "aqui") === "casa" ? "casa" : "aqui";
    this._assinatura = null;
    if (!this.shadowRoot) this._montar();
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const postos = this._postosIds()
      .map((id) => {
        const s = hass.states[id];
        return s ? `${id}:${s.last_updated}:${s.attributes.friendly_name}` : id;
      })
      .join("|");
    const resumo = (this._config?.resumo || [])
      .map((id) => `${id}:${hass.states[id]?.last_updated}`)
      .join("|");
    const zonas = Object.keys(hass.states).filter((id) => id.startsWith("zone.")).length;
    const assinatura = `${postos}#${resumo}#${zonas}#${hass.user?.is_admin}`;
    if (assinatura !== this._assinatura) {
      this._assinatura = assinatura;
      this._render();
    }
  }

  getCardSize() {
    if (this._config?.somente_resumo) return 1 + Math.max(1, this._config.resumo.length);
    return 2 + Math.ceil(Math.min(this._config?.limit || 8, this._postos().length) * 1.5);
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6 };
  }

  static getStubConfig() {
    return { title: "Postos perto de casa", fuels: ["gasolina_comum", "etanol", "diesel_s10"], limit: 6 };
  }

  static _lerLS(chave, padrao) {
    try {
      return localStorage.getItem(chave) ?? padrao;
    } catch (err) {
      return padrao;
    }
  }

  static _gravarLS(chave, valor) {
    try {
      localStorage.setItem(chave, valor);
    } catch (err) {
      /* navegação privada: vale só nesta sessão */
    }
  }

  static getConfigElement() {
    return document.createElement("postos-card-editor");
  }

  // ----------------------------------------------------------------- dados
  _temPreco(p) {
    return this._config.fuels.some((f) => p.precos[f] != null);
  }

  // Filtro do selo de cruzamento com a ANP: todos, incertos (< 100 %) ou sem ligação.
  _passaAnp(p) {
    if (this._filtroAnp === "sem") return !p.anpCnpj;
    if (this._filtroAnp === "incertos") return !p.anpCnpj || (p.anpMatch ?? 0) < 100;
    return true;
  }

  // Selo do cruzamento: 100 % = nome, rua, número e bairro batem; cai a cada divergência.
  _seloAnp(p) {
    if (!p.anpCnpj) {
      return `<button class="selo selo-sem" data-id="${esc(p.id)}" title="Sem ligação com a ANP. Toque para escolher o posto da pesquisa.">ANP –</button>`;
    }
    const m = p.anpMatch == null ? 0 : p.anpMatch;
    const nivel = m >= 100 ? "ok" : m >= 70 ? "medio" : "baixo";
    const origem = p.anpManual ? "ajustado por você" : "ligado sozinho";
    const lapis = p.anpManual ? " ✎" : "";
    return `<button class="selo selo-${nivel}" data-id="${esc(p.id)}" title="Cruzamento com a ANP: ${m}% (${origem}). Toque para conferir ou corrigir.">${m}%${lapis}</button>`;
  }

  _definirFiltroAnp(valor) {
    this._filtroAnp = valor;
    PostosCard._gravarLS("postos-card:anp-filtro", valor);
    this._render();
    this._estilizarMarcadores();
  }

  _definirFiltro(ligado) {
    this._soComPreco = ligado;
    PostosCard._gravarLS("postos-card:so-preco", ligado ? "1" : "0");
    this._render();
    this._estilizarMarcadores();
  }

  _postosIds() {
    if (!this._hass || !this._config || this._config.somente_resumo) return [];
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
        const velha = bandeira(a.brand);
        return {
          id: s.entity_id,
          nome: a.friendly_name || s.entity_id,
          bairro: a.district || a.street || a.city || "",
          endereco: [a.street, a.district].filter(Boolean).join(" · "),
          marca: a.brand,
          sigla: a.brand_initials || velha.sigla,
          fundo: a.brand_color || velha.fundo,
          texto: a.brand_text_color || velha.texto,
          lat: a.latitude,
          lon: a.longitude,
          dist: a.distance_km,
          precos: a.prices || {},
          atualizados: a.prices_updated || {},
          fontes: a.prices_source || {},
          anpCnpj: a.anp_cnpj || "",
          anpAuto: a.anp_automatic === true,
          anpMatch: a.anp_match == null ? null : Number(a.anp_match),
          anpManual: a.anp_manual === true,
          rotuloMapa: a.map_label,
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

  // Zona do HA que já contém o posto (ou null).
  _zonaDe(p) {
    const estados = this._hass?.states || {};
    for (const [id, s] of Object.entries(estados)) {
      if (!id.startsWith("zone.")) continue;
      const a = s.attributes;
      if (a.latitude == null || a.longitude == null) continue;
      const raio = Number(a.radius) || 100;
      if (metros(p.lat, p.lon, a.latitude, a.longitude) <= raio) return a.friendly_name || id;
    }
    return null;
  }

  // ----------------------------------------------------------------- tela
  _montar() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>${PostosCard.estilo}</style>
      <ha-card>
        <div class="cab">
          <div class="titulo"></div>
          <label class="chave chave-filtro" title="Mostrar só os postos que têm preço">
            <span>Só com preço</span>
            <input type="checkbox" class="chave-input filtro-input" role="switch" />
            <span class="chave-trilho"><span class="chave-bolinha"></span></span>
          </label>
          <label class="chave chave-anp" title="Filtrar pelo cruzamento com a pesquisa da ANP">
            <span>Cruzamento ANP</span>
            <select class="filtro-anp" aria-label="Filtrar pelo cruzamento com a ANP">
              <option value="todos">Todos</option>
              <option value="incertos">Incertos (abaixo de 100%)</option>
              <option value="sem">Sem ligação</option>
            </select>
          </label>
          <label class="chave" title="Mostrar o preço nos marcadores do mapa">
            <span>Preço no mapa</span>
            <input type="checkbox" class="chave-input preco-input" role="switch" />
            <span class="chave-trilho"><span class="chave-bolinha"></span></span>
          </label>
          <div class="ordem">
            <button data-sort="preco">Mais barato</button>
            <button data-sort="distancia">Mais perto</button>
          </div>
        </div>
        <div class="rota" hidden></div>
        <div class="lista"></div>
        <div class="resumo" hidden></div>
      </ha-card>
      <div class="fundo" hidden>
        <div class="janela" role="dialog" aria-modal="true">
          <div class="j-nome"></div>
          <div class="j-end"></div>
          <div class="j-fuels"></div>
          <label class="j-campo">
            <span>R$</span>
            <input class="j-preco" type="text" inputmode="decimal" autocomplete="off" placeholder="5,89" />
          </label>
          <div class="j-erro"></div>
          <div class="j-anp">
            <div class="j-anp-tit">Preço automático da ANP</div>
            <select class="j-anp-sel" aria-label="Posto da pesquisa da ANP"></select>
            <div class="j-anp-dica"></div>
            <button type="button" class="j-anp-fixar" hidden>Confirmar este cruzamento</button>
          </div>
          <div class="j-botoes">
            <button class="j-apagar">Apagar</button>
            <span></span>
            <button class="j-cancelar">Cancelar</button>
            <button class="j-salvar">Salvar</button>
          </div>
        </div>
      </div>
      <div class="fundo z" hidden>
        <div class="janela" role="dialog" aria-modal="true">
          <div class="j-nome">Criar zona</div>
          <div class="j-end z-end"></div>
          <label class="z-rot">Nome da zona<input class="z-nome" type="text" autocomplete="off" /></label>
          <label class="z-rot">Raio (metros)<input class="z-raio" type="text" inputmode="numeric" autocomplete="off" /></label>
          <div class="j-erro z-erro"></div>
          <div class="j-botoes">
            <span></span>
            <button class="z-cancelar">Cancelar</button>
            <button class="z-criar j-salvar">Criar zona</button>
          </div>
        </div>
      </div>`;

    root.querySelector(".preco-input").addEventListener("change", (ev) => {
      this._precoNoMapa = ev.target.checked;
      PostosCard._gravarLS("postos-card:preco-mapa", this._precoNoMapa ? "1" : "0");
      this._estilizarMarcadores();
    });
    root.querySelector(".filtro-input").addEventListener("change", (ev) => this._definirFiltro(ev.target.checked));
    root.querySelector(".filtro-anp").addEventListener("change", (ev) => this._definirFiltroAnp(ev.target.value));

    root.querySelector(".ordem").addEventListener("click", (ev) => {
      const b = ev.target.closest("button[data-sort]");
      if (!b) return;
      this._sort = b.dataset.sort;
      this._render();
    });

    root.querySelector(".lista").addEventListener("click", (ev) => {
      const preco = ev.target.closest(".preco");
      if (preco) return this._abrir(preco.dataset.id, preco.dataset.fuel);
      if (ev.target.closest("a")) return; // botão do Google Maps: o navegador abre
      const zona = ev.target.closest(".zona-criar");
      if (zona) return this._abrirZona(zona.dataset.id);
      const selo = ev.target.closest(".selo");
      if (selo) return this._abrir(selo.dataset.id, this._config.fuels[0]);
      const logo = ev.target.closest(".logo");
      if (logo) return this._maisInfo(logo.dataset.id);
      const posto = ev.target.closest(".posto");
      if (posto) this._selecionar(posto.dataset.id);
    });

    root.querySelector(".rota").addEventListener("click", (ev) => {
      const modo = ev.target.closest("[data-origem]");
      if (modo) {
        this._origemModo = modo.dataset.origem === "casa" ? "casa" : "aqui";
        PostosCard._gravarLS("postos-card:origem", this._origemModo);
        if (this._selecionado) this._selecionar(this._selecionado, true);
        else this._pintarRota();
        return;
      }
      if (ev.target.closest(".rota-x")) this._limparSelecao();
    });

    root.querySelector(".resumo").addEventListener("click", (ev) => {
      const cab = ev.target.closest(".ac-cab");
      if (!cab) return;
      const item = cab.closest(".ac");
      const aberto = item.classList.toggle("aberto");
      cab.setAttribute("aria-expanded", String(aberto));
      this._abertos = this._abertos || new Set();
      aberto ? this._abertos.add(item.dataset.chave) : this._abertos.delete(item.dataset.chave);
    });

    // Janela do preço
    const fundo = root.querySelector(".fundo:not(.z)");
    fundo.addEventListener("click", (ev) => {
      if (ev.target === fundo) this._fechar();
    });
    root.querySelector(".j-cancelar").addEventListener("click", () => this._fechar());
    root.querySelector(".j-salvar:not(.z-criar)").addEventListener("click", () => this._salvar());
    root.querySelector(".j-apagar").addEventListener("click", () => this._apagar());
    root.querySelector(".j-fuels").addEventListener("click", (ev) => {
      const b = ev.target.closest("button[data-fuel]");
      if (b) this._escolherFuel(b.dataset.fuel);
    });
    root.querySelector(".j-anp-sel").addEventListener("change", (ev) => this._ligarAnp(ev.target.value));
    root.querySelector(".j-anp-fixar").addEventListener("click", () => this._edit && this._ligarAnp(this._edit.anpCnpj));
    root.querySelector(".j-preco").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") this._salvar();
      if (ev.key === "Escape") this._fechar();
    });

    // Janela da zona
    const fundoZ = root.querySelector(".fundo.z");
    fundoZ.addEventListener("click", (ev) => {
      if (ev.target === fundoZ) this._fecharZona();
    });
    root.querySelector(".z-cancelar").addEventListener("click", () => this._fecharZona());
    root.querySelector(".z-criar").addEventListener("click", () => this._criarZona());
    fundoZ.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") this._criarZona();
      if (ev.key === "Escape") this._fecharZona();
    });
  }

  _render() {
    const root = this.shadowRoot;
    if (!root || !this._config) return;
    root.querySelector(".titulo").textContent = this._config.title || "";
    root.querySelectorAll(".ordem button").forEach((b) => b.classList.toggle("ativo", b.dataset.sort === this._sort));
    root.querySelector(".preco-input").checked = this._precoNoMapa;
    root.querySelector(".filtro-input").checked = this._soComPreco;
    root.querySelector(".filtro-anp").value = this._filtroAnp;
    this.classList.toggle("so-resumo", this._config.somente_resumo);
    if (this._config.somente_resumo) {
      if (this._hass) this._renderResumo();
      return;
    }

    const lista = root.querySelector(".lista");
    if (!this._hass) return;
    let todos = this._ordenados();
    const total = todos.length;
    if (this._soComPreco) todos = todos.filter((p) => this._temPreco(p));
    if (this._filtroAnp !== "todos") todos = todos.filter((p) => this._passaAnp(p));
    if (!todos.length) {
      lista.innerHTML = total
        ? `<div class="vazio">Nenhum posto tem preço ainda. Toque num "+ preço" para informar, ou desligue "Só com preço".</div>`
        : `<div class="vazio">Nenhum posto encontrado. Em Configurações › Dispositivos › Fuel Prices › Configurar, defina o raio dos postos próximos.</div>`;
    } else {
      const principal = this._config.fuels[0];
      const comPreco = todos.filter((p) => p.precos[principal] != null);
      // "Mais barato" só quando há com o que comparar.
      const barato = comPreco.length >= 2 ? comPreco.reduce((m, p) => (p.precos[principal] < m.precos[principal] ? p : m)) : null;
      const perto = todos.reduce((m, p) => ((p.dist ?? 1e9) < (m.dist ?? 1e9) ? p : m));
      lista.innerHTML = todos
        .slice(0, this._config.limit)
        .map((p) => this._postoHTML(p, p === barato, p === perto && p !== barato))
        .join("");
    }
    this._renderResumo();
  }

  _postoHTML(p, barato, perto) {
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
        const anp = p.fontes[f] === "anp";
        // A pesquisa da ANP é semanal: o prazo para "velho" é o dobro.
        const velho = dias != null && dias > this._config.max_age_days * (anp ? 2 : 1);
        return `
          <button class="preco ${v == null ? "sem" : ""} ${velho ? "velho" : ""}" data-id="${esc(p.id)}" data-fuel="${f}"
                  title="${esc(info.nome)}: toque para informar o preço">
            <span class="rot" style="color:${info.cor}">${esc(info.curto)}</span>
            <span class="val">${v == null ? "+ preço" : brl(v)}</span>
            <span class="idade">${v == null ? "" : (anp ? "ANP · " : "") + idadeTexto(dias)}</span>
          </button>`;
      })
      .join("");

    const zona = this._zonaDe(p);
    let rodape = "";
    if (zona) {
      rodape = `<div class="rodape"><span class="zona-chip" title="Este posto está dentro de uma zona"><ha-icon icon="mdi:map-marker-radius"></ha-icon>${esc(zona)}</span></div>`;
    } else if (this._hass?.user?.is_admin) {
      rodape = `<div class="rodape"><button class="zona-criar" data-id="${esc(p.id)}" title="Criar uma zona do Home Assistant neste posto"><ha-icon icon="mdi:map-marker-plus-outline"></ha-icon>Criar zona</button></div>`;
    }

    return `
      <div class="posto ${this._selecionado === p.id ? "sel" : ""}" data-id="${esc(p.id)}">
        ${fita}
        <div class="topo">
          <button class="logo" data-id="${esc(p.id)}" title="Detalhes do posto"
                  style="background:${esc(p.fundo)};color:${esc(p.texto)}">${esc(p.sigla)}</button>
          <div class="info">
            <div class="bairro">${esc(p.bairro)}</div>
            <div class="nome">${esc(p.nome)}</div>
          </div>
          ${this._seloAnp(p)}
          <a class="gmaps" href="${rota}" target="_blank" rel="noopener" title="Mostrar no Google Maps" aria-label="Mostrar no Google Maps">
            <ha-icon icon="mdi:google-maps"></ha-icon>
          </a>
          <span class="dist"><ha-icon icon="mdi:map-marker-outline"></ha-icon>${esc(km(p.dist))}</span>
        </div>
        <div class="precos">${precos}</div>
        ${rodape}
      </div>`;
  }

  // ----------------------------------------------------------------- resumo (acordeão)
  _renderResumo() {
    const box = this.shadowRoot.querySelector(".resumo");
    const ids = this._config.resumo.filter((id) => this._hass.states[id]);
    if (!ids.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    // Sensores da ANP do mesmo combustível formam um só card.
    const grupos = new Map();
    for (const id of ids) {
      const s = this._hass.states[id];
      const chave = s.attributes.fuel_type ? `anp:${s.attributes.fuel_type}` : `ent:${id}`;
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push(s);
    }
    this._abertos = this._abertos || new Set();
    box.hidden = false;
    box.innerHTML =
      `<div class="resumo-tit">${esc(this._config.resumo_title)}</div>` +
      [...grupos.entries()].map(([chave, ss]) => this._acordeaoHTML(chave, ss)).join("");
  }

  _acordeaoHTML(chave, ss) {
    const aberto = this._abertos.has(chave);
    const anp = chave.startsWith("anp:");
    const primeiro = ss[0];
    const a = primeiro.attributes;
    const unidade = String(a.unit_of_measurement || "").replace(/^BRL\s*/i, "");
    const per = unidade ? unidade.replace(/^\//, "") : "";
    const sufixo = per ? `/${per}` : "";

    let nome;
    let chips;
    let corpo;
    if (anp) {
      nome = ANP_NOMES[a.fuel_type] || String(a.fuel_type).charAt(0) + String(a.fuel_type).slice(1).toLowerCase();
      const ordem = ["min", "med", "max"];
      chips = ss
        .slice()
        .sort((x, y) => ordem.indexOf(x.attributes.price_type) - ordem.indexOf(y.attributes.price_type))
        .map((s) => {
          const v = Number(s.state);
          return `<span class="chip">${esc(ANP_TIPOS[s.attributes.price_type] || "")} <b>${isNaN(v) ? "–" : brlEspaco(v)}</b></span>`;
        })
        .join("");
      const col = (rot, v) =>
        `<div class="ac-col"><span>${rot}</span><b>${brlEspaco(v)}${v == null ? "" : sufixo}</b></div>`;
      const periodo =
        a.period_start && a.period_end ? `semana de ${dataCurta(a.period_start)} a ${dataCurta(a.period_end)}` : "";
      const meta = [
        a.city_name ? String(a.city_name).toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : "",
        a.surveyed_stations ? `${a.surveyed_stations} postos pesquisados` : "",
        periodo,
        a.stale ? "dado antigo" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      corpo = `<div class="ac-cols">${col("Mínimo", a.min)}${col("Média", a.med)}${col("Máximo", a.max)}</div>
               <div class="ac-meta">${esc(meta)}</div>`;
    } else {
      nome = a.friendly_name || primeiro.entity_id;
      const v = Number(primeiro.state);
      chips = `<span class="chip"><b>${isNaN(v) ? esc(primeiro.state) : brlEspaco(v)}</b></span>`;
      corpo = `<div class="ac-meta">${esc(primeiro.entity_id)}</div>`;
    }

    return `
      <div class="ac ${aberto ? "aberto" : ""}" data-chave="${esc(chave)}">
        <button class="ac-cab" aria-expanded="${aberto}">
          <ha-icon icon="${esc(a.icon || "mdi:gas-station")}"></ha-icon>
          <span class="ac-nome">${esc(nome)}</span>
          <span class="ac-chips">${chips}</span>
          <ha-icon class="ac-seta" icon="mdi:chevron-down"></ha-icon>
        </button>
        <div class="ac-corpo"><div class="ac-int">${corpo}</div></div>
      </div>`;
  }

  // ----------------------------------------------------------------- destaque e rota
  _limparSelecao() {
    this._selecionado = null;
    this._rotaInfo = null;
    this._limparRotaNoMapa();
    this._pintarRota();
    this._render();
  }

  async _selecionar(id, refazer = false) {
    const p = this._postos().find((x) => x.id === id);
    if (!p) return;
    if (this._selecionado === id && !refazer) return this._limparSelecao();
    this._selecionado = id;
    this._rotaInfo = { id, carregando: this._config.route };
    this._render();
    this._pintarRota();

    const alvo = PostosCard._acharMapas().find(
      (m) => m.offsetParent !== null && (m.leafletMap || typeof m.setView === "function")
    );
    if (!alvo) {
      this._rotaInfo = { id, erro: "Esta página não tem um cartão de mapa." };
      this._pintarRota();
      return;
    }
    alvo.scrollIntoView({ behavior: "smooth", block: "center" });
    this._limparRotaNoMapa();
    this._destacar(alvo, p);
    if (!this._config.route) {
      this._rotaInfo = null;
      this._pintarRota();
      return;
    }

    try {
      const origem = await this._origem();
      const rota = await this._buscarRota(origem, p);
      if (this._selecionado !== id) return; // tocou em outro posto no meio do caminho
      this._rotaInfo = { id, km: rota.distance / 1000, seg: rota.duration, origem: origem.rotulo };
      this._desenharRota(alvo, origem, p, rota.geometry.coordinates);
    } catch (err) {
      if (this._selecionado !== id) return;
      this._rotaInfo = { id, erro: "Não foi possível traçar o trajeto agora." };
    }
    this._pintarRota();
  }

  // Posição do aparelho; sem permissão ou sem GPS, usa a localização de casa.
  _origem() {
    const casa = {
      lat: this._hass.config.latitude,
      lon: this._hass.config.longitude,
      rotulo: "casa",
    };
    return new Promise((resolve) => {
      if (this._origemModo === "casa" || !navigator.geolocation) return resolve(casa);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, rotulo: "sua posição" }),
        () => resolve(casa),
        { timeout: 4000, maximumAge: 300000 }
      );
    });
  }

  async _buscarRota(origem, p) {
    const url = `${OSRM}/${origem.lon},${origem.lat};${p.lon},${p.lat}?overview=full&geometries=geojson`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`OSRM ${resp.status}`);
    const dados = await resp.json();
    if (dados.code !== "Ok" || !dados.routes?.length) throw new Error("sem rota");
    return dados.routes[0];
  }

  _pintarRota() {
    const box = this.shadowRoot.querySelector(".rota");
    const info = this._rotaInfo;
    const p = info && this._postos().find((x) => x.id === info.id);
    if (!info || !p) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    let texto;
    if (info.carregando) texto = "Traçando o trajeto…";
    else if (info.erro) texto = info.erro;
    else texto = `<b>${esc(km(info.km))}</b> · ${esc(minutos(info.seg))} de carro, saindo de ${esc(info.origem)}`;
    box.hidden = false;
    const seg = (modo, rotulo, dica) =>
      `<button data-origem="${modo}" class="${this._origemModo === modo ? "ativo" : ""}" title="${dica}">${rotulo}</button>`;
    box.innerHTML = `<ha-icon icon="mdi:routes"></ha-icon><span class="rota-txt"><b>${esc(p.nome)}</b> — ${texto}</span>
      <span class="seg" role="group" aria-label="De onde sai o trajeto">${seg("aqui", "Daqui", "Trajeto a partir da posição deste aparelho")}${seg("casa", "De casa", "Trajeto a partir de casa")}</span>
      <button class="rota-x" title="Limpar destaque e rota" aria-label="Limpar destaque e rota">✕</button>`;
  }

  // Os cartões de mapa do HA (ha-map) ficam dentro de vários shadow roots.
  static _acharMapas(raiz = document, achados = []) {
    raiz.querySelectorAll("*").forEach((el) => {
      if (el.localName === "ha-map") achados.push(el);
      if (el.shadowRoot) PostosCard._acharMapas(el.shadowRoot, achados);
    });
    return achados;
  }

  // Centraliza no posto e faz o marcador dele pulsar.
  _destacar(mapa, p) {
    if (mapa.leafletMap && mapa.Leaflet) {
      mapa.leafletMap.flyTo([p.lat, p.lon], Math.max(mapa.leafletMap.getZoom(), 16), { duration: 0.8 });
      return;
    }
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

  _desenharRota(mapa, origem, p, coords) {
    this._limparRotaNoMapa();
    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    const caixa = [
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    ];

    if (mapa.leafletMap && mapa.Leaflet) {
      const L = mapa.Leaflet;
      const m = mapa.leafletMap;
      const linha = L.polyline(coords.map((c) => [c[1], c[0]]), { color: "#f5c518", weight: 5, opacity: 0.9 }).addTo(m);
      const ponto = L.circleMarker([origem.lat, origem.lon], { radius: 7, color: "#fff", weight: 2, fillColor: "#3b82f6", fillOpacity: 1 }).addTo(m);
      this._camadasLeaflet = [linha, ponto];
      m.fitBounds([[caixa[0][1], caixa[0][0]], [caixa[1][1], caixa[1][0]]], { padding: [40, 40] });
      return;
    }

    const mp = mapa._engine?._map;
    if (!mp || typeof mp.addSource !== "function") return;
    const desenhar = () => {
      const dados = {
        type: "FeatureCollection",
        features: [
          { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } },
          { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [origem.lon, origem.lat] } },
        ],
      };
      if (mp.getSource("postos-rota")) mp.getSource("postos-rota").setData(dados);
      else {
        mp.addSource("postos-rota", { type: "geojson", data: dados });
        const linhaFiltro = ["==", ["geometry-type"], "LineString"];
        mp.addLayer({
          id: "postos-rota-borda", type: "line", source: "postos-rota", filter: linhaFiltro,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#0b1220", "line-width": 9, "line-opacity": 0.55 },
        });
        mp.addLayer({
          id: "postos-rota-linha", type: "line", source: "postos-rota", filter: linhaFiltro,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#f5c518", "line-width": 5 },
        });
        mp.addLayer({
          id: "postos-rota-origem", type: "circle", source: "postos-rota", filter: ["==", ["geometry-type"], "Point"],
          paint: { "circle-radius": 8, "circle-color": "#3b82f6", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 },
        });
      }
      this._mapaComRota = mp;
      mp.fitBounds(caixa, { padding: 70, duration: 900, maxZoom: 17 });
    };
    try {
      if (mp.isStyleLoaded()) desenhar();
      else mp.once("idle", desenhar);
    } catch (err) {
      console.warn("postos-card: não foi possível desenhar a rota", err);
    }
  }

  _limparRotaNoMapa() {
    try {
      const mp = this._mapaComRota;
      if (mp) {
        ["postos-rota-origem", "postos-rota-linha", "postos-rota-borda"].forEach((id) => mp.getLayer(id) && mp.removeLayer(id));
        if (mp.getSource("postos-rota")) mp.removeSource("postos-rota");
      }
      (this._camadasLeaflet || []).forEach((c) => c.remove());
    } catch (err) {
      /* o mapa pode já ter sido destruído */
    }
    this._mapaComRota = null;
    this._camadasLeaflet = [];
  }

  connectedCallback() {
    // O mapa do HA nasce depois do cartão e recria marcadores quando o estado
    // muda: reaplica as cores da bandeira de tempos em tempos (é barato).
    clearInterval(this._pintor);
    this._pintor = setInterval(() => this._estilizarMarcadores(), 1500);
  }

  disconnectedCallback() {
    clearInterval(this._pintor);
    this._limparRotaNoMapa();
  }

  // Bolha de agrupamento sem nenhum posto visível some também.
  _ajustarBolhas(mapa) {
    const avatares = mapa._clusterAvatars;
    if (!avatares?.values) return;
    const bolhas = new Set();
    for (const el of avatares.values()) if (el.parentElement) bolhas.add(el.parentElement);
    for (const bolha of bolhas) {
      const visivel = [...bolha.children].some((c) => c.style.display !== "none");
      const alvo = visivel ? "" : "none";
      if (bolha.style.display !== alvo) bolha.style.display = alvo;
    }
  }

  // Põe a chave "Só com preço" no título do cartão de mapa da página.
  // Devolve true quando a chave está lá (a do cartão fica escondida).
  _garantirChaveNoMapa(mapa) {
    const raiz = mapa.getRootNode?.();
    const cartao = raiz?.host?.shadowRoot?.querySelector("ha-card");
    const titulo = cartao?.shadowRoot?.querySelector(".card-header");
    if (!titulo) return false;
    let chave = titulo.querySelector(".postos-filtro");
    if (!chave) {
      titulo.style.display = "flex";
      titulo.style.alignItems = "center";
      titulo.style.gap = "12px";
      chave = document.createElement("label");
      chave.className = "postos-filtro";
      chave.title = "Mostrar só os postos que têm preço";
      chave.style.cssText =
        "display:inline-flex;align-items:center;gap:8px;margin-left:auto;font-size:12px;font-weight:400;cursor:pointer;color:var(--secondary-text-color);user-select:none";
      chave.innerHTML = `Só com preço<input type="checkbox" role="switch" style="position:absolute;opacity:0;pointer-events:none"><span class="t" style="position:relative;width:36px;height:20px;border-radius:999px;transition:background .2s"><span class="b" style="position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .2s;box-shadow:0 1px 3px rgba(0,0,0,.4)"></span></span>`;
      chave.querySelector("input").addEventListener("change", (ev) => this._definirFiltro(ev.target.checked));
      titulo.appendChild(chave);
    }
    const entrada = chave.querySelector("input");
    if (entrada.checked !== this._soComPreco) entrada.checked = this._soComPreco;
    chave.querySelector(".t").style.background = this._soComPreco
      ? "var(--primary-color)"
      : "color-mix(in srgb, var(--primary-text-color) 22%, transparent)";
    chave.querySelector(".b").style.transform = this._soComPreco ? "translateX(16px)" : "";
    const dentro = this.shadowRoot?.querySelector(".chave-filtro");
    if (dentro && !dentro.hidden) dentro.hidden = true;
    return true;
  }

  // Marcador do posto no mapa com o círculo e as cores da bandeira, iguais
  // às do card. O marcador do HA expõe essas variáveis CSS.
  _estilizarMarcadores() {
    if (!this._hass || !this._config || this._config.somente_resumo) return;
    const postos = this._postos();
    if (!postos.length) return;
    let chaveNoMapa = false;
    for (const mapa of PostosCard._acharMapas()) {
      if (this._garantirChaveNoMapa(mapa)) chaveNoMapa = true;
      // Marcadores soltos e os que o mapa agrupa em bolhas (cluster).
      for (const marcadores of [mapa._entityMarkers, mapa._clusterAvatars]) {
        if (!marcadores?.get) continue;
        for (const p of postos) {
          const el = marcadores.get(p.id);
          if (!el) continue;
          const oculto = (this._soComPreco && !this._temPreco(p)) || !this._passaAnp(p);
          if (el.hidden !== oculto) el.hidden = oculto;
          if (el.style.display !== (oculto ? "none" : "")) el.style.display = oculto ? "none" : "";
          // Texto do marcador: o preço (rótulo que a integração calcula) ou a sigla.
          const texto = this._precoNoMapa ? p.rotuloMapa || p.sigla : p.sigla;
          if (texto && el.entityName !== texto) el.entityName = texto;
          if (el.dataset.postosCor === p.fundo + p.texto) continue;
          el.style.setProperty("--ha-marker-background", p.fundo);
          el.style.setProperty("--ha-marker-color", p.texto);
          el.style.setProperty("--ha-picture-border-radius", "50%");
          el.style.setProperty("--ha-marker-size", "42px");
          el.style.setProperty("--ha-marker-font-size", "14px");
          el.style.setProperty("--primary-text-color", p.texto);
          el.dataset.postosCor = p.fundo + p.texto;
        }
      }
      this._ajustarBolhas(mapa);
    }
  }

  // ----------------------------------------------------------------- zona
  _abrirZona(id) {
    const p = this._postos().find((x) => x.id === id);
    if (!p) return;
    this._zonaAlvo = p;
    const root = this.shadowRoot;
    root.querySelector(".z-end").textContent = [p.endereco, `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`].filter(Boolean).join(" · ");
    root.querySelector(".z-nome").value = p.nome;
    root.querySelector(".z-raio").value = "100";
    root.querySelector(".z-erro").textContent = "";
    root.querySelector(".fundo.z").hidden = false;
    setTimeout(() => root.querySelector(".z-nome").select(), 30);
  }

  _fecharZona() {
    this.shadowRoot.querySelector(".fundo.z").hidden = true;
    this._zonaAlvo = null;
  }

  async _criarZona() {
    const p = this._zonaAlvo;
    if (!p) return;
    const root = this.shadowRoot;
    const nome = root.querySelector(".z-nome").value.trim();
    const raio = Number(root.querySelector(".z-raio").value.replace(",", "."));
    const erro = root.querySelector(".z-erro");
    if (!nome) {
      erro.textContent = "Dê um nome para a zona.";
      return;
    }
    if (!raio || raio < 10 || raio > 5000) {
      erro.textContent = "O raio deve ficar entre 10 e 5000 metros.";
      return;
    }
    try {
      await this._hass.callWS({
        type: "zone/create",
        name: nome,
        icon: "mdi:gas-station",
        latitude: p.lat,
        longitude: p.lon,
        radius: raio,
        passive: false,
      });
      this._fecharZona();
    } catch (err) {
      erro.textContent = err?.message || "Não foi possível criar a zona (só administradores podem).";
    }
  }

  // ----------------------------------------------------------------- preço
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
    root.querySelector(".fundo:not(.z)").hidden = false;
    this._escolherFuel(fuel);
    this._carregarAnp(p);
  }

  // Lista os postos da pesquisa da ANP para o usuário ligar a este posto.
  async _carregarAnp(p) {
    const root = this.shadowRoot;
    const sel = root.querySelector(".j-anp-sel");
    const dica = root.querySelector(".j-anp-dica");
    sel.innerHTML = "";
    dica.textContent = "Carregando a lista da ANP…";
    let lista = [];
    try {
      lista = await this._hass.callWS({ type: "fuel_prices/anp_stations" });
    } catch (err) {
      dica.textContent = "A lista da ANP não está disponível agora.";
      return;
    }
    if (!this._edit || this._edit.id !== p.id) return;
    if (!lista.length) {
      dica.textContent = "A ANP ainda não carregou (ou não pesquisou postos neste município).";
      sel.hidden = true;
      return;
    }
    sel.hidden = false;
    const resumo = (item) =>
      ["gasolina_comum", "etanol", "diesel_s10"]
        .filter((f) => item.prices[f] != null)
        .map((f) => `${COMBUSTIVEIS[f].curto} ${Number(item.prices[f]).toFixed(2).replace(".", ",")}`)
        .join(" · ");
    sel.innerHTML =
      `<option value="">Nenhum (só o preço informado à mão)</option>` +
      lista
        .map((item) => {
          const outro = item.station_id && item.station_id !== p.id;
          const livre = outro ? " — já ligado a outro posto" : "";
          const preco = resumo(item);
          return `<option value="${esc(item.cnpj)}" ${outro ? "disabled" : ""}>${esc(item.label)}${preco ? " (" + esc(preco) + ")" : ""}${livre}</option>`;
        })
        .join("");
    sel.value = p.anpCnpj || "";
    const fixar = root.querySelector(".j-anp-fixar");
    fixar.hidden = !(p.anpCnpj && !p.anpManual);
    if (this._edit) this._edit.anpCnpj = p.anpCnpj;
    dica.textContent = p.anpCnpj
      ? p.anpAuto
        ? `Ligado sozinho (cruzamento ${p.anpMatch ?? "?"}%). Se estiver certo, toque em Confirmar para fixar; se estiver errado, escolha outro.`
        : `Ligado por você (cruzamento ${p.anpMatch ?? "?"}%). Esta escolha fica gravada, mesmo se a integração for recarregada.`
      : "Este posto ainda não está ligado a um posto pesquisado pela ANP.";
  }

  async _ligarAnp(cnpj) {
    if (!this._edit) return;
    const dica = this.shadowRoot.querySelector(".j-anp-dica");
    try {
      if (cnpj) await this._hass.callService("fuel_prices", "link_anp_station", { entity_id: this._edit.id, cnpj });
      else await this._hass.callService("fuel_prices", "unlink_anp_station", { entity_id: this._edit.id });
      dica.textContent = cnpj ? "Ligado e gravado. Os preços da ANP aparecem no card." : "Desligado da ANP.";
      this.shadowRoot.querySelector(".j-anp-fixar").hidden = true;
    } catch (err) {
      dica.textContent = err?.message || "Não foi possível ligar este posto.";
    }
  }

  _escolherFuel(fuel) {
    this._edit.fuel = fuel;
    const root = this.shadowRoot;
    const p = this._postos().find((x) => x.id === this._edit.id);
    root.querySelectorAll(".j-fuels button").forEach((b) => b.classList.toggle("ativo", b.dataset.fuel === fuel));
    const v = p?.precos[fuel];
    const input = root.querySelector(".j-preco");
    input.value = v == null ? "" : Number(v).toFixed(2).replace(".", ",");
    root.querySelector(".j-apagar").disabled = v == null;
    root.querySelector(".j-erro:not(.z-erro)").textContent = "";
    setTimeout(() => {
      input.focus();
      input.select();
    }, 30);
  }

  _fechar() {
    this.shadowRoot.querySelector(".fundo:not(.z)").hidden = true;
    this._edit = null;
  }

  async _salvar() {
    if (!this._edit) return;
    const root = this.shadowRoot;
    const bruto = root.querySelector(".j-preco").value.trim().replace(/\s|R\$/g, "").replace(",", ".");
    const valor = Number(bruto);
    if (!bruto || isNaN(valor) || valor < 0.5 || valor > 50) {
      root.querySelector(".j-erro:not(.z-erro)").textContent = "Digite um preço válido, por exemplo 5,89.";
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
      root.querySelector(".j-erro:not(.z-erro)").textContent = err?.message || "Não foi possível salvar.";
    }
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
  :host(.so-resumo) .cab, :host(.so-resumo) .rota, :host(.so-resumo) .lista { display: none; }
  :host(.so-resumo) .resumo { margin-top: 0; }
  :host(.so-resumo) .resumo-tit { font-size: 16px; color: var(--primary-text-color); margin: 2px 2px 12px; }
  .chave[hidden] { display: none; }
  .chave { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12px; color: var(--secondary-text-color); user-select: none; }
  .chave-input { position: absolute; opacity: 0; pointer-events: none; }
  .chave-trilho {
    position: relative; width: 36px; height: 20px; border-radius: 999px; flex: none; transition: background .2s;
    background: color-mix(in srgb, var(--primary-text-color) 22%, transparent);
  }
  .chave-bolinha { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .2s; box-shadow: 0 1px 3px rgba(0,0,0,.4); }
  .chave-input:checked + .chave-trilho { background: var(--primary-color); }
  .chave-input:checked + .chave-trilho .chave-bolinha { transform: translateX(16px); }
  .chave-input:focus-visible + .chave-trilho { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .ordem button, .j-fuels button {
    font: inherit; font-size: 12px; padding: 5px 11px; border-radius: 999px; cursor: pointer;
    background: transparent; color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(255,255,255,.15));
  }
  .ordem button.ativo { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: transparent; }
  .rota {
    display: flex; align-items: center; gap: 8px; margin: 0 0 10px; padding: 8px 10px; border-radius: 12px; font-size: 12.5px;
    background: color-mix(in srgb, #f5c518 14%, transparent); border: 1px solid color-mix(in srgb, #f5c518 40%, transparent);
    color: var(--primary-text-color);
  }
  .rota[hidden] { display: none; }
  .rota ha-icon { --mdc-icon-size: 18px; color: #f5c518; flex: none; }
  .rota-txt { flex: 1; min-width: 0; }
  .seg { flex: none; display: inline-flex; border-radius: 999px; overflow: hidden; border: 1px solid color-mix(in srgb, var(--primary-text-color) 22%, transparent); }
  .seg button { font: inherit; font-size: 11px; padding: 3px 9px; cursor: pointer; border: 0; background: transparent; color: var(--secondary-text-color); }
  .seg button.ativo { background: #f5c518; color: #1f2937; font-weight: 700; }
  .rota-x { flex: none; background: none; border: 0; color: var(--secondary-text-color); cursor: pointer; font-size: 14px; padding: 2px 6px; }
  .lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
  .vazio { color: var(--secondary-text-color); font-size: 13px; padding: 8px 2px; }
  .posto {
    position: relative; overflow: hidden; border-radius: 14px; padding: 12px 12px 10px; cursor: pointer;
    background: color-mix(in srgb, var(--primary-text-color) 4%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-text-color) 10%, transparent);
    transition: border-color .15s, box-shadow .15s;
  }
  .posto:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, transparent); }
  .posto.sel { border-color: #f5c518; box-shadow: 0 0 0 1px #f5c518, 0 0 16px color-mix(in srgb, #f5c518 35%, transparent); }
  .topo { display: flex; align-items: center; gap: 8px; padding-right: 54px; }
  .logo {
    flex: none; width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; padding: 0; border: 0; cursor: pointer;
    font: inherit; font-weight: 800; font-size: 13px; letter-spacing: -.5px; box-shadow: 0 0 0 2px rgba(0,0,0,.15) inset;
  }
  .info { min-width: 0; flex: 1; }
  .bairro { font-size: 11px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .nome { font-size: 14px; font-weight: 600; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .gmaps {
    flex: none; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; text-decoration: none;
    color: var(--secondary-text-color); border: 1px solid color-mix(in srgb, var(--primary-text-color) 14%, transparent);
  }
  .gmaps:hover { color: var(--primary-color); border-color: var(--primary-color); }
  .gmaps ha-icon { --mdc-icon-size: 17px; }
  .selo { flex: none; border: 1px solid transparent; border-radius: 999px; padding: 2px 9px; font-size: 11.5px; font-weight: 700; cursor: pointer; font-family: inherit; }
  .selo-ok { background: rgba(46,204,113,.16); color: #2ecc71; border-color: rgba(46,204,113,.5); }
  .selo-medio { background: rgba(255,193,7,.16); color: #ffc107; border-color: rgba(255,193,7,.5); }
  .selo-baixo { background: rgba(244,67,54,.16); color: #ff6b5e; border-color: rgba(244,67,54,.5); }
  .selo-sem { background: transparent; color: var(--secondary-text-color); border-color: var(--divider-color, rgba(255,255,255,.2)); }
  .filtro-anp { background: var(--card-background-color, #1c1c1c); color: var(--primary-text-color); border: 1px solid var(--divider-color, rgba(255,255,255,.2)); border-radius: 8px; padding: 3px 6px; font-size: 12px; }
  .dist { flex: none; display: flex; align-items: center; gap: 2px; font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; }
  .dist ha-icon { --mdc-icon-size: 15px; color: #34d399; }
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
  .rodape { margin-top: 6px; display: flex; }
  .zona-chip, .zona-criar {
    display: inline-flex; align-items: center; gap: 4px; font: inherit; font-size: 11px; padding: 3px 9px 3px 6px; border-radius: 999px;
  }
  .zona-chip { color: #34d399; background: color-mix(in srgb, #34d399 12%, transparent); max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .zona-criar { cursor: pointer; background: transparent; color: var(--secondary-text-color); border: 1px dashed color-mix(in srgb, var(--primary-text-color) 28%, transparent); }
  .zona-criar:hover { color: var(--primary-color); border-color: var(--primary-color); }
  .zona-chip ha-icon, .zona-criar ha-icon { --mdc-icon-size: 14px; }

  .resumo { margin-top: 16px; }
  .resumo[hidden] { display: none; }
  .resumo-tit { font-size: 13px; font-weight: 600; color: var(--secondary-text-color); margin: 0 2px 8px; }
  .ac {
    border-radius: 12px; margin-bottom: 6px; overflow: hidden;
    background: color-mix(in srgb, var(--primary-text-color) 4%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-text-color) 10%, transparent);
  }
  .ac-cab {
    width: 100%; display: flex; align-items: center; gap: 8px; padding: 9px 12px; font: inherit; cursor: pointer;
    background: none; border: 0; color: var(--primary-text-color); text-align: left;
  }
  .ac-cab > ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); flex: none; }
  .ac-nome { font-size: 13px; font-weight: 600; white-space: nowrap; }
  .ac-chips { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 10px; }
  .chip { font-size: 11.5px; color: var(--secondary-text-color); white-space: nowrap; }
  .chip b { color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .ac-seta { transition: transform .2s; }
  .ac.aberto .ac-seta { transform: rotate(180deg); }
  .ac-corpo { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .22s ease; }
  .ac.aberto .ac-corpo { grid-template-rows: 1fr; }
  .ac-int { overflow: hidden; min-height: 0; padding: 0 12px; }
  .ac.aberto .ac-int { padding-bottom: 10px; }
  .ac-cols { display: flex; gap: 8px; padding-top: 2px; }
  .ac-col { flex: 1; display: flex; flex-direction: column; gap: 1px; }
  .ac-col span { font-size: 10.5px; color: var(--secondary-text-color); text-transform: uppercase; letter-spacing: .3px; }
  .ac-col b { font-size: 15px; font-variant-numeric: tabular-nums; color: var(--primary-text-color); }
  .ac-meta { margin-top: 6px; font-size: 11px; color: var(--secondary-text-color); }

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
  .z-rot { display: block; font-size: 12px; color: var(--secondary-text-color); margin-bottom: 10px; }
  .z-rot input {
    display: block; width: 100%; box-sizing: border-box; margin-top: 4px; font: inherit; font-size: 15px; padding: 9px 12px; border-radius: 10px; outline: none;
    color: var(--primary-text-color); background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
    border: 1px solid color-mix(in srgb, var(--primary-text-color) 14%, transparent);
  }
  .j-erro { color: var(--error-color, #ef4444); font-size: 12px; min-height: 16px; margin: 6px 2px 0; }
  .j-anp { margin-top: 10px; padding-top: 10px; border-top: 1px solid color-mix(in srgb, var(--primary-text-color) 10%, transparent); }
  .j-anp-tit { font-size: 12px; font-weight: 600; color: var(--secondary-text-color); margin-bottom: 6px; }
  .j-anp-sel {
    width: 100%; box-sizing: border-box; font: inherit; font-size: 13px; padding: 8px 10px; border-radius: 10px; outline: none;
    color: var(--primary-text-color); background: color-mix(in srgb, var(--primary-text-color) 6%, var(--card-background-color, #1c1c1c));
    border: 1px solid color-mix(in srgb, var(--primary-text-color) 14%, transparent);
  }
  .j-anp-fixar { margin-top: 8px; background: transparent; color: var(--primary-color, #03a9f4); border: 1px solid var(--primary-color, #03a9f4); border-radius: 8px; padding: 5px 12px; font-size: 12px; cursor: pointer; }
  .j-anp-dica { font-size: 11.5px; color: var(--secondary-text-color); margin-top: 6px; min-height: 14px; }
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

// Editor visual (Editar cartão).
class PostosCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this._atualizar();
  }

  set hass(hass) {
    this._hass = hass;
    this._atualizar();
  }

  _atualizar() {
    if (!this._config || !this._hass) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => PostosCardEditor.rotulos[s.name] || s.name;
      this._form.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const config = { ...ev.detail.value };
        if (!config.resumo?.length) delete config.resumo;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.schema = [
      { name: "title", selector: { text: {} } },
      {
        type: "grid",
        name: "",
        schema: [
          { name: "limit", selector: { number: { min: 1, max: 60, mode: "box" } } },
          {
            name: "sort",
            selector: {
              select: { options: [{ value: "preco", label: "Mais barato" }, { value: "distancia", label: "Mais perto" }] },
            },
          },
        ],
      },
      {
        name: "fuels",
        selector: {
          select: { multiple: true, options: Object.entries(COMBUSTIVEIS).map(([value, c]) => ({ value, label: c.nome })) },
        },
      },
      { name: "route", selector: { boolean: {} } },
      { name: "resumo_title", selector: { text: {} } },
      { name: "resumo", selector: { entity: { multiple: true, domain: "sensor", integration: "fuel_prices" } } },
    ];
    this._form.data = {
      title: "Postos perto de casa",
      limit: 8,
      sort: "preco",
      fuels: ["gasolina_comum", "etanol", "diesel_s10"],
      route: true,
      resumo_title: "Preços da cidade (ANP)",
      ...this._config,
    };
  }
}
PostosCardEditor.rotulos = {
  title: "Título",
  limit: "Quantos postos mostrar",
  sort: "Ordem inicial",
  fuels: "Combustíveis (o primeiro define o mais barato)",
  route: "Traçar a rota ao tocar no posto",
  resumo_title: "Título do resumo da cidade",
  resumo: "Mostrar também (preços da cidade, em acordeão)",
};

// Só o acordeão dos preços da cidade (mínimo, média e máximo da ANP).
class PostosResumoCard extends PostosCard {
  setConfig(config) {
    super.setConfig({
      somente_resumo: true,
      resumo_title: config.title ?? "Preços da cidade (ANP)",
      resumo: config.entities ?? config.resumo ?? [],
    });
  }

  static getStubConfig() {
    return { title: "Preços da cidade (ANP)", entities: [] };
  }

  static getConfigElement() {
    return document.createElement("postos-resumo-card-editor");
  }

  getGridOptions() {
    return { columns: 12, min_columns: 4 };
  }
}

class PostosResumoEditor extends PostosCardEditor {
  _atualizar() {
    if (!this._config || !this._hass) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (sch) => ({ title: "Título", entities: "Preços a mostrar (em acordeão)" })[sch.name] || sch.name;
      this._form.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const config = { type: this._config.type, ...ev.detail.value };
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.schema = [
      { name: "title", selector: { text: {} } },
      { name: "entities", selector: { entity: { multiple: true, domain: "sensor", integration: "fuel_prices" } } },
    ];
    this._form.data = { title: "Preços da cidade (ANP)", entities: [], ...this._config };
  }
}

if (!customElements.get("postos-card")) {
  customElements.define("postos-resumo-card", PostosResumoCard);
  customElements.define("postos-resumo-card-editor", PostosResumoEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "postos-resumo-card",
    name: "Preços da cidade (ANP)",
    description: "Mínimo, média e máximo da ANP por combustível, em acordeão (Fuel Prices)",
    preview: false,
  });
  customElements.define("postos-card", PostosCard);
  customElements.define("postos-card-editor", PostosCardEditor);
  window.customCards.push({
    type: "postos-card",
    name: "Postos",
    description: "Postos próximos com preço por combustível, distância, rota e resumo da cidade (Fuel Prices)",
    preview: false,
  });
  console.info(`%c POSTOS-CARD %c ${VERSAO} `, "background:#f5a524;color:#111;font-weight:700", "background:#333;color:#fff");
}
