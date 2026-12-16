(function () {
  "use strict";
  const base = String(window.SWC_DIAGNOSTICS_BASE_URL || "").replace(/\/$/, "");
  const storageKey = "swc_mel_read_session";
  let auth = null, snapshot = null, selected = "", lastFetch = 0, loading = false;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function fmt(value) {
    if (!value) return "Por confirmar";
    const raw = String(value);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw + "T12:00:00-05:00") : new Date(raw);
    return Number.isNaN(date.getTime()) ? raw : new Intl.DateTimeFormat("es-CO", {
      dateStyle: "medium", ...(raw.includes("T") ? { timeStyle: "short" } : {}), timeZone: "America/Bogota"
    }).format(date);
  }
  function login() { sessionStorage.removeItem(storageKey); location.replace(base + "/auth/start"); }
  function fatal() {
    const show = () => {
      document.body.replaceChildren(); document.body.style.visibility = "visible";
      const box = el("main", null, "wrap"); box.append(el("h1", "No fue posible verificar el acceso al tablero."));
      const link = el("a", "Volver al acceso administrativo"); link.href = base + "/auth/start";
      box.append(link); document.body.append(box);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show, { once: true }); else show();
  }
  async function authenticate() {
    if (!base || new URL(base).protocol !== "https:") throw new Error("Configuración inválida");
    const params = new URLSearchParams(location.hash.slice(1));
    const grant = params.get("swc_grant");
    if (grant) {
      history.replaceState(null, "", location.pathname + location.search);
      const reply = await fetch(base + "/auth/mel-exchange", { method: "POST", credentials: "omit", cache: "no-store", headers: { Authorization: "Bearer " + grant } });
      if (reply.status === 401) { login(); return false; }
      if (!reply.ok) throw new Error("No fue posible validar la sesión");
      auth = await reply.json(); sessionStorage.setItem(storageKey, JSON.stringify(auth));
    } else { try { auth = JSON.parse(sessionStorage.getItem(storageKey) || "null"); } catch { auth = null; } }
    if (!auth?.token || !Number.isFinite(auth.expiresAt) || auth.expiresAt <= Date.now() / 1000 + 10) { login(); return false; }
    document.documentElement.classList.add("authenticated"); return true;
  }
  const styles = `
    #portal-mel-sync{margin:18px 0 24px;color:#183047}
    #portal-mel-sync .sync-head{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
    #portal-mel-sync .sync-head h2{margin:4px 0}
    #portal-mel-sync .sync-note{color:#5c6873;font-size:.9rem;line-height:1.5}
    #portal-mel-sync .sync-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px;margin:14px 0}
    #portal-mel-sync .sync-kpi{border:1px solid #d9e1e7;border-radius:9px;padding:12px;background:#fff}
    #portal-mel-sync .sync-kpi strong{display:block;font-size:1.35rem;color:#07578d}
    #portal-mel-sync .sync-kpi span{font-size:.84rem;color:#566574}
    #portal-mel-sync .sync-dates{background:#f2f6f9;border-left:4px solid #1677a8;padding:10px 12px;margin:12px 0}
    #portal-mel-sync .sync-dates p{margin:4px 0}
    #portal-mel-sync .sync-table{width:100%;border-collapse:collapse;text-align:left;background:white}
    #portal-mel-sync .sync-table th,#portal-mel-sync .sync-table td{padding:9px 8px;border-bottom:1px solid #dadde0;vertical-align:middle}
    #portal-mel-sync .sync-scroll{overflow:auto;max-height:430px}
    #portal-mel-sync progress{width:100%;min-width:72px;height:9px;accent-color:#2e70a2;display:block;margin-top:4px}
    #portal-mel-sync button,#portal-mel-sync select{cursor:pointer;font:inherit}
    #portal-mel-sync .sync-detail{margin-top:18px;border-top:1px solid #dadde0;padding-top:12px}
    #portal-mel-sync .sync-item{border:1px solid #dadde0;border-radius:8px;padding:10px;margin:7px 0;background:#fff}
    #portal-mel-sync .sync-file-actions{display:flex;gap:8px;flex-wrap:wrap;margin:7px 0}
    #portal-mel-sync .sync-file-link{display:inline-block;border:1px solid #b9cbd8;border-radius:6px;padding:6px 10px;color:#07578d;text-decoration:none;font-weight:700}
    #portal-mel-sync .sync-file-link:hover{text-decoration:underline;background:#f1f7fb}
    #portal-mel-sync .sync-stage{margin:14px 0}
    #portal-mel-sync .sync-stage h3{margin-bottom:6px}
    #portal-mel-sync .sync-status{color:#165c8c;font-weight:700}
    #portal-mel-sync .sync-warning{color:#7a5800;background:#fff8dc;padding:9px;border-radius:6px}
    #portal-mel-sync .sync-error{color:#a52a2a;font-weight:600}
    @media(max-width:640px){#portal-mel-sync .sync-table th,#portal-mel-sync .sync-table td{padding:6px 4px;font-size:.8rem}}
  `;
  function installPanel() {
    const hero = document.querySelector("main .hero");
    if (!hero || document.getElementById("portal-mel-sync")) return;
    document.head.append(el("style", styles));
    const panel = el("section", null, "panel"); panel.id = "portal-mel-sync";
    panel.setAttribute("aria-label", "Sincronización con cargas del portal de empresas");
    hero.insertAdjacentElement("afterend", panel);
    const head = el("div", null, "sync-head"), title = el("div");
    title.append(el("div", "Integración con Mi progreso", "eyebrow"), el("h2", "Cargas y entregables por empresa"),
      el("p", "Versión de integración 2026.12.16-2 · El estado MEL, los archivos asociados y las cargas recibidas se muestran por separado.", "sync-note"));
    const refresh = el("button", "Actualizar datos", "btn blue"); refresh.type = "button"; refresh.addEventListener("click", refreshData);
    head.append(title, refresh); const content = el("div"); content.id = "portal-mel-content"; content.setAttribute("aria-live", "polite");
    panel.append(head, content); content.append(el("p", "Consultando fuentes privadas…", "sync-note"));
    document.getElementById("q")?.addEventListener("change", event => {
      const company = snapshot?.companies.find(item => item.name === event.target.value); selected = company?.irCode || ""; if (snapshot) render();
    });
  }
  function stageCell(stage) {
    const cell = el("td"), title = el("div", "Soportes " + stage.received + "/" + stage.total);
    const bar = el("progress"); bar.max = stage.total; bar.value = stage.received;
    bar.setAttribute("aria-label", stage.label + ": " + stage.received + " de " + stage.total + " con archivo o carga");
    cell.append(title, bar, el("small", "Portal: " + stage.portalComplete + "/" + stage.portalKnown + " completos"),
      el("small", "MEL: " + stage.melComplete + "/" + stage.melKnown + " confirmados completos")); return cell;
  }
  function appendSharePointActions(parent, upload) {
    const actions = el("div", null, "sync-file-actions");
    const addLink = (value, label) => {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.hostname !== "universidadeaneduco.sharepoint.com" || !url.pathname.startsWith("/sites/CoordinacindeEmprendimientoEan/")) return;
        const link = el("a", label, "sync-file-link");
        link.href = url.href; link.target = "_blank"; link.rel = "noopener noreferrer"; actions.append(link);
      } catch {}
    };
    addLink(upload?.sharePointOpenUrl, "Abrir en SharePoint ↗");
    addLink(upload?.sharePointDownloadUrl, "Descargar ↓");
    if (actions.childElementCount) parent.append(actions);
    else parent.append(el("p", "Enlace de SharePoint no disponible para esta carga.", "sync-note"));
  }
  function renderDetail(company, root) {
    const detail = el("div", null, "sync-detail"); detail.id = "portal-mel-detail";
    const label = el("label", "Detalle por empresa "), select = el("select");
    select.append(new Option("Selecciona una empresa", ""));
    snapshot.companies.forEach(item => select.append(new Option(item.irCode + " · " + item.name, item.irCode)));
    select.value = selected; select.addEventListener("change", () => { selected = select.value; render(); });
    label.append(select); detail.append(label);
    if (!company) { detail.append(el("p", "Selecciona una empresa para revisar sus estados, archivos y cargas.", "sync-note")); root.append(detail); return; }
    detail.append(el("p", "Etapa del programa: " + company.programStage + " · " + (company.companyStage == null ? "Etapa individual por confirmar" : "Etapa individual " + company.companyStage), "sync-note"));
    if (!company.cohortIncluded) detail.append(el("p", company.cohortStatus, "sync-warning"));
    if (company.updatedAt) detail.append(el("p", "Actualización registrada: " + fmt(company.updatedAt), "sync-note"));
    else detail.append(el("p", "Fecha de actualización por empresa: Por confirmar; la fuente no trae este dato.", "sync-warning"));
    company.stages.forEach(stage => {
      const block = el("section", null, "sync-stage");
      block.append(el("h3", stage.label + " · soportes " + stage.received + "/" + stage.total),
        el("p", "Estado del portal: " + stage.portalComplete + "/" + stage.portalKnown + " completos" + (stage.portalPercentage == null ? " · porcentaje por confirmar" : " · " + stage.portalPercentage + "%") +
          " · Estado MEL: " + stage.melComplete + "/" + stage.melKnown + " confirmados completos" + (stage.melPercentage == null ? " · porcentaje MEL por confirmar" : " · " + stage.melPercentage + "%"), "sync-note"));
      stage.deliverables.forEach(item => {
        const card = el("article", null, "sync-item"); card.append(el("strong", item.name));
        card.append(el("p", "Estado en el portal: " + item.portalStatus + " · Estado MEL: " + item.melStatus, "sync-note"));
        if (item.associatedFileAvailable) card.append(el("p", "Archivo asociado disponible: " + (item.associatedFileName || "Sí"), "sync-status"));
        else if (item.checklistAvailable) card.append(el("p", "Checklist asociado disponible" + (item.associatedFileName ? ": " + item.associatedFileName : "."), "sync-status"));
        else card.append(el("p", "Sin archivo asociado disponible en R2", "sync-note"));
        if (item.name === "Data Room") {
          card.append(el("p", "Checklist: " + (item.checklistAvailable ? "Disponible" : "Pendiente") + " · Acceso: " + item.accessLinkState, item.checklistAvailable ? "sync-status" : "sync-note"));
          if (item.dataRoomReadinessPct != null) card.append(el("p", "Avance del Data Room según el diagnóstico: " + item.dataRoomReadinessPct + "%", "sync-note"));
          if (item.statusSource) card.append(el("p", "Evidencia de estado: " + item.statusSource, "sync-note"));
        }
        if (item.currentUpload) {
          card.append(el("p", "Última carga del portal: " + item.currentUpload.status + " · " + item.currentUpload.fileName + " · " + fmt(item.currentUpload.uploadedAt), "sync-status"));
          appendSharePointActions(card, item.currentUpload);
        }
        else card.append(el("p", "Sin carga registrada desde Mi progreso", "sync-note"));
        if (item.uploadCount > 1) {
          const history = el("details"); history.append(el("summary", "Historial de cargas (" + item.uploadCount + ")"));
          item.uploads.forEach(upload => {
            const row = el("div", null, "sync-item");
            row.append(el("p", upload.status + " · " + upload.fileName + " · " + fmt(upload.uploadedAt), "sync-note"));
            appendSharePointActions(row, upload); history.append(row);
          });
          card.append(history);
        }
        block.append(card);
      });
      detail.append(block);
    });
    root.append(detail);
  }
  function render() {
    const content = document.getElementById("portal-mel-content"); if (!content || !snapshot) return;
    content.replaceChildren();
    const companies = snapshot.companies;
    const cohortCompanies = companies.filter(company => company.cohortIncluded);
    const cohortSize = snapshot.cohortSize || cohortCompanies.length;
    const melComplete = cohortCompanies.reduce((n, company) => n + company.melComplete, 0);
    const melKnown = cohortCompanies.reduce((n, company) => n + company.melKnown, 0);
    const portalComplete = cohortCompanies.reduce((n, company) => n + company.portalComplete, 0);
    const portalKnown = cohortCompanies.reduce((n, company) => n + company.portalKnown, 0);
    const stage0Complete = cohortCompanies.reduce((n, company) => n + (company.stages[0]?.portalComplete || 0), 0);
    const stage0Known = cohortCompanies.reduce((n, company) => n + (company.stages[0]?.portalKnown || 0), 0);
    const stage0CompaniesComplete = cohortCompanies.filter(company =>
      company.stages[0]?.portalKnown === company.stages[0]?.total && company.stages[0]?.portalComplete === company.stages[0]?.total
    ).length;
    const active = cohortCompanies.filter(company => company.uploaded > 0).length;
    const kpis = el("div", null, "sync-summary");
    [[active + " / " + cohortSize, "empresas con cargas"], [portalComplete + " / " + portalKnown, "entregables completos en Mi progreso · estados conocidos"], [stage0Known ? Math.round(stage0Complete * 100 / stage0Known) + "%" : "Por confirmar", "avance de Etapa 0"], [stage0CompaniesComplete + " / " + cohortSize, "empresas con Etapa 0 completa"], [melComplete + " / " + melKnown, "entregables completos en MEL · estados conocidos"]].forEach(([value, label]) => {
      const card = el("div", null, "sync-kpi"); card.append(el("strong", value), el("span", label)); kpis.append(card);
    });
    content.append(kpis);
    const source = snapshot.source;
    const dates = el("div", null, "sync-dates");
    dates.append(el("p", "Consulta del tablero MEL: " + fmt(source.melConsultedAt)),
      el("p", "Corte oficial MEL: " + (source.melOfficialCutoff ? fmt(source.melOfficialCutoff) : "Por confirmar")),
      el("p", "Corte documental: " + fmt(source.documentPackageCutoff) + " · Informe consolidado: " + fmt(source.reportUpdatedAt)),
      el("p", "Registro cargado: " + (source.cutLoadedAt ? fmt(source.cutLoadedAt) : "Pendiente de publicación")),
      el("p", "Etapa actual del programa: " + source.programStage + " · Consulta de datos: " + fmt(snapshot.generatedAt)));
    content.append(dates);
    const scroll = el("div", null, "sync-scroll"), table = el("table", null, "sync-table"), head = el("thead"), headRow = el("tr");
    ["Empresa", "Etapa 0", "Etapa 1", "Etapa 2", "Detalle"].forEach(text => headRow.append(el("th", text)));
    head.append(headRow); table.append(head); const body = el("tbody");
    companies.forEach(company => {
      const row = el("tr"); row.append(el("th", company.irCode + " · " + company.name + (company.cohortIncluded ? "" : " · " + company.cohortStatus)));
      company.stages.forEach(stage => row.append(stageCell(stage)));
      const action = el("td"), button = el("button", "Ver detalle", "btn out"); button.type = "button";
      button.addEventListener("click", () => { selected = company.irCode; render(); document.getElementById("portal-mel-detail")?.scrollIntoView({ behavior: "smooth", block: "nearest" }); });
      action.append(button); row.append(action); body.append(row);
    });
    table.append(body); scroll.append(table); content.append(scroll);
    renderDetail(companies.find(item => item.irCode === selected), content);
  }
  async function refreshData() {
    if (loading || !auth?.token) return;
    if (auth.expiresAt <= Date.now() / 1000 + 10) { login(); return; }
    loading = true;
    try {
      const reply = await fetch(base + "/api/mel/progress", { credentials: "omit", cache: "no-store", headers: { Authorization: "Bearer " + auth.token } });
      if (reply.status === 401) { login(); return; }
      if (!reply.ok) throw new Error("Consulta fallida");
      const data = await reply.json();
      if (!Array.isArray(data.companies) || !data.source || !data.companies.every(company => Array.isArray(company.stages))) throw new Error("Respuesta inválida");
      snapshot = data; lastFetch = Date.now(); render();
    } catch {
      const content = document.getElementById("portal-mel-content");
      if (content) content.prepend(el("p", "No se pudieron actualizar los datos de cargas. Intenta de nuevo.", "sync-error"));
    } finally { loading = false; }
  }
  authenticate().then(ok => {
    if (!ok) return;
    const start = () => {
      installPanel(); refreshData();
      setInterval(() => { if (!document.hidden) refreshData(); }, 120000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastFetch > 60000) refreshData(); });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true }); else start();
  }).catch(fatal);
})();

