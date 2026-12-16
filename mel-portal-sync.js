(function () {
  "use strict";
  const base = String(window.SWC_DIAGNOSTICS_BASE_URL || "").replace(/\/$/, "");
  const storageKey = "swc_mel_read_session";
  let auth = null, snapshot = null, selected = "", lastFetch = 0, loading = false;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function formatDate(value) {
    if (!value) return "Por confirmar";
    if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return String(value);
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Por confirmar" : new Intl.DateTimeFormat("es-CO", {
      dateStyle: "medium", timeStyle: "short", timeZone: "America/Bogota"
    }).format(date);
  }
  function login() {
    sessionStorage.removeItem(storageKey);
    location.replace(base + "/auth/start");
  }
  function fatal() {
    const show = function () {
      document.body.replaceChildren();
      document.body.style.visibility = "visible";
      const box = element("main", null, "wrap");
      box.append(element("h1", "No fue posible verificar el acceso al tablero."));
      const link = element("a", "Volver al acceso administrativo");
      link.href = base + "/auth/start";
      box.append(link);
      document.body.append(box);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show, { once: true });
    else show();
  }
  async function authenticate() {
    if (!base || new URL(base).protocol !== "https:") throw new Error("Configuración inválida");
    const params = new URLSearchParams(location.hash.slice(1));
    const grant = params.get("swc_grant");
    if (grant) {
      history.replaceState(null, "", location.pathname + location.search);
      const reply = await fetch(base + "/auth/mel-exchange", {
        method: "POST", credentials: "omit", cache: "no-store",
        headers: { Authorization: "Bearer " + grant }
      });
      if (reply.status === 401) { login(); return false; }
      if (!reply.ok) throw new Error("No fue posible validar la sesión");
      auth = await reply.json();
      sessionStorage.setItem(storageKey, JSON.stringify(auth));
    } else {
      try { auth = JSON.parse(sessionStorage.getItem(storageKey) || "null"); } catch { auth = null; }
    }
    if (!auth?.token || !Number.isFinite(auth.expiresAt) || auth.expiresAt <= Date.now() / 1000 + 10) {
      login(); return false;
    }
    document.documentElement.classList.add("authenticated");
    return true;
  }
  const styles = `
    #portal-mel-sync{margin:18px 0 24px}
    #portal-mel-sync .sync-head{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
    #portal-mel-sync .sync-head h2{margin:4px 0}
    #portal-mel-sync .sync-note{color:#5c6873;font-size:.9rem;line-height:1.5}
    #portal-mel-sync .sync-summary{font-weight:700;color:#004d8b;margin:12px 0}
    #portal-mel-sync .sync-table{width:100%;border-collapse:collapse;text-align:left}
    #portal-mel-sync .sync-table th,#portal-mel-sync .sync-table td{padding:9px 8px;border-bottom:1px solid #dadde0;vertical-align:middle}
    #portal-mel-sync .sync-scroll{overflow:auto;max-height:430px}
    #portal-mel-sync progress{width:100%;min-width:72px;height:9px;accent-color:#2e70a2;display:block;margin-top:4px}
    #portal-mel-sync button,#portal-mel-sync select{cursor:pointer;font:inherit}
    #portal-mel-sync .sync-detail{margin-top:18px;border-top:1px solid #dadde0;padding-top:12px}
    #portal-mel-sync .sync-item{border:1px solid #dadde0;border-radius:8px;padding:9px;margin:7px 0;background:#fff}
    #portal-mel-sync .sync-stage{margin:12px 0}
    #portal-mel-sync .sync-received{color:#175b91;font-weight:700}
    #portal-mel-sync .sync-error{color:#a52a2a;font-weight:600}
    @media(max-width:640px){#portal-mel-sync .sync-table th,#portal-mel-sync .sync-table td{padding:6px 4px;font-size:.8rem}}
  `;
  function installPanel() {
    const hero = document.querySelector("main .hero");
    if (!hero || document.getElementById("portal-mel-sync")) return;
    const style = element("style", styles);
    document.head.append(style);
    const panel = element("section", null, "panel");
    panel.id = "portal-mel-sync";
    panel.setAttribute("aria-label", "Cargas del portal de empresas");
    hero.insertAdjacentElement("afterend", panel);
    const head = element("div", null, "sync-head");
    const title = element("div");
    title.append(element("div", "Sincronización con Mi progreso", "eyebrow"),
      element("h2", "Cargas del portal de empresas"),
      element("p", "Se cuentan entregables con al menos una carga recibida. La aprobación MEL se muestra por separado.", "sync-note"));
    const refresh = element("button", "Actualizar cargas", "btn blue");
    refresh.type = "button";
    refresh.addEventListener("click", () => refreshData());
    head.append(title, refresh);
    const content = element("div");
    content.id = "portal-mel-content";
    content.setAttribute("aria-live", "polite");
    panel.append(head, content);
    content.append(element("p", "Consultando cargas privadas…", "sync-note"));
    document.getElementById("q")?.addEventListener("change", function (event) {
      const name = event.target.value;
      selected = snapshot?.companies.find(company => company.name === name)?.irCode || "";
      if (snapshot) render();
    });
  }
  function render() {
    const content = document.getElementById("portal-mel-content");
    if (!content || !snapshot) return;
    content.replaceChildren();
    const companies = snapshot.companies;
    const active = companies.filter(company => company.received > 0).length;
    const total = companies.reduce((n, company) => n + company.received, 0);
    content.append(element("p", active + " de " + companies.length + " empresas con cargas · " + total + " entregables con carga", "sync-summary"));
    content.append(element("p", "Consulta actualizada " + formatDate(snapshot.generatedAt) +
      " · Corte MEL oficial: " + formatDate(snapshot.source.melOfficialCutoff) +
      " · Corte documental: " + formatDate(snapshot.source.documentPackageCutoff), "sync-note"));
    const scroll = element("div", null, "sync-scroll");
    const table = element("table", null, "sync-table");
    const tr = element("tr");
    ["Empresa", "Etapa 0", "Etapa 1", "Etapa 2", "Detalle"].forEach(label => tr.append(element("th", label)));
    const thead = element("thead"); thead.append(tr); table.append(thead);
    const body = element("tbody");
    companies.forEach(company => {
      const row = element("tr");
      row.append(element("td", company.irCode + " · " + company.name));
      company.stages.forEach(stage => {
        const cell = element("td", stage.percentage + " % · " + stage.received + "/" + stage.total);
        const bar = element("progress"); bar.max = stage.total; bar.value = stage.received;
        bar.setAttribute("aria-label", stage.label + ": " + stage.received + " de " + stage.total + " con carga");
        cell.append(bar); row.append(cell);
      });
      const action = element("td"), button = element("button", "Ver cargas", "btn out");
      button.type = "button";
      button.addEventListener("click", function () {
        selected = company.irCode; render();
        document.getElementById("portal-mel-detail")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      action.append(button); row.append(action); body.append(row);
    });
    table.append(body); scroll.append(table); content.append(scroll);
    const detail = element("div", null, "sync-detail");
    detail.id = "portal-mel-detail";
    const label = element("label", "Detalle por empresa ");
    const select = element("select");
    select.append(new Option("Selecciona una empresa", ""));
    companies.forEach(company => select.append(new Option(company.irCode + " · " + company.name, company.irCode)));
    select.value = selected;
    select.addEventListener("change", function () { selected = select.value; render(); });
    label.append(select); detail.append(label);
    const company = companies.find(item => item.irCode === selected);
    if (company) company.stages.forEach(stage => {
      const block = element("div", null, "sync-stage");
      block.append(element("h3", stage.label + " · " + stage.percentage + " % con carga"));
      stage.deliverables.forEach(item => {
        const card = element("div", null, "sync-item");
        card.append(element("strong", item.name), element("p", "Estado MEL: " + item.melStatus, "sync-note"));
        if (!item.uploads.length) card.append(element("p", "Sin cargas registradas en el portal", "sync-note"));
        else {
          const latest = item.uploads[0];
          card.append(element("p", latest.status + " · " + latest.fileName + " · " + formatDate(latest.uploadedAt), "sync-received"));
          if (item.uploads.length > 1) {
            const history = element("details");
            history.append(element("summary", "Historial de cargas (" + item.uploads.length + ")"));
            item.uploads.forEach(upload => history.append(element("p", upload.fileName + " · " + formatDate(upload.uploadedAt), "sync-note")));
            card.append(history);
          }
        }
        block.append(card);
      });
      detail.append(block);
    });
    content.append(detail);
  }
  async function refreshData() {
    if (loading || !auth?.token) return;
    if (auth.expiresAt <= Date.now() / 1000 + 10) { login(); return; }
    loading = true;
    try {
      const reply = await fetch(base + "/api/mel/progress", {
        credentials: "omit", cache: "no-store", headers: { Authorization: "Bearer " + auth.token }
      });
      if (reply.status === 401) { login(); return; }
      if (!reply.ok) throw new Error("Consulta fallida");
      const data = await reply.json();
      if (!Array.isArray(data.companies) || !data.source) throw new Error("Respuesta inválida");
      snapshot = data; lastFetch = Date.now(); render();
    } catch {
      const content = document.getElementById("portal-mel-content");
      if (content) {
        const warning = element("p", "No se pudieron actualizar las cargas. Intenta de nuevo.", "sync-error");
        content.prepend(warning);
      }
    } finally { loading = false; }
  }
  authenticate().then(function (ok) {
    if (!ok) return;
    const start = function () {
      installPanel(); refreshData();
      setInterval(function () { if (!document.hidden) refreshData(); }, 120000);
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden && Date.now() - lastFetch > 60000) refreshData();
      });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  }).catch(fatal);
})();
