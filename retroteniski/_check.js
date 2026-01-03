
(async function(){
  const $ = (id)=>document.getElementById(id);
  const modal = $("adminModal");

// v69: Gate login wiring
const admLoginBtn = $("admLoginBtn");
if(admLoginBtn) admLoginBtn.addEventListener("click", async ()=>{
  try{
    const email = ($("admEmail").value||"").trim();
    const password = ($("admPass").value||"").trim();
    if(!email || !password){ showAdmGate("Въведи имейл и парола."); return; }
    const msg = $("admAuthMsg"); if(msg) msg.textContent = "Влизам...";
    const d = await authRequest("/api/auth/login", { email, password });
    // Persist JWT for admin API calls (upload/save) and also keep cookie fallback.
    try{ if(d && d.token) setToken(d.token); }catch(_e){}
    try{ if(typeof updateUserBadge === 'function') updateUserBadge(); }catch(_e){}
    const ok = await ensureAdmin();
    if(ok){
      if(msg) msg.textContent = "";
      setView('products');
      loadList();
      refreshCategoryUI();
    }
  }catch(e){
    showAdmGate("Грешен имейл или парола.");
  }
});

  if(!modal) return;

  let allProducts = [];
  let selectedSizes = new Set(["S","M","L","XL"]);
  let selectedTags = new Set();
  let uploadedImages = [];

  let selectedId = null;


  // v69 orders view
  let viewMode = "products"; // or "orders"
  let orders = [];
  let selectedOrderId = null;



  async function openAdmin(){
    modal.style.display="block";
    modal.setAttribute("aria-hidden","false");
    document.body.style.overflow="hidden";
    const ok = await ensureAdmin();
    if(!ok) return;
    setView('products');
    loadList();
  }
  function closeAdmin(){
    modal.style.display="none";
    modal.setAttribute("aria-hidden","true");
    document.body.style.overflow="";
  }

// v69: Require admin login inside admin panel (cookie/JWT supported)
// Keep the flag on window so other scripts (e.g. Company tab code) can reuse it.
window.__admin_ok = window.__admin_ok || false;

function showAdmGate(msg){
  window.__admin_ok = false;
  const g = $("admAuthGate");
  if(g) g.style.display = "flex";
  const m = $("admAuthMsg");
  if(m) m.textContent = msg || "";
  setTimeout(()=>{ try{ $("admEmail").focus(); }catch(_e){} }, 50);
}
function hideAdmGate(){
  const g = $("admAuthGate");
  if(g) g.style.display = "none";
}

async function ensureAdmin(){
  try{
    const r = await api("/api/auth/me");
    const u = r && r.user;
    if(u && u.role === "admin"){
      window.__admin_ok = true;
      hideAdmGate();
      return true;
    }
    showAdmGate("Нямаш админ права.");
    return false;
  }catch(e){
    showAdmGate("Влез първо като админ.");
    return false;
  }
}

// Expose admin auth helpers globally (used by Company tab & other code paths)
window.ensureAdmin = ensureAdmin;
window.showAdmGate = showAdmGate;
window.hideAdmGate = hideAdmGate;

// Expose admin auth helpers globally (used by Company tab & other scripts)
window.ensureAdmin = ensureAdmin;
window.showAdmGate = showAdmGate;
window.hideAdmGate = hideAdmGate;

  
function setView(mode){
    viewMode = mode;
    const btnP = $("admViewProductsBtn");
    const btnO = $("admViewOrdersBtn");
    const btnG = $("admViewPagesBtn");
    const btnC = $("admViewCompanyBtn");
    const btnR = $("admViewPromosBtn");
    const btnK = $("admViewCatsBtn");
    const aPane = $("a_pane");
    const oPane = $("o_pane");
    const pPane = $("p_pane");
    const cPane = $("c_pane");
    const rPane = $("pr_pane");
    const kPane = $("k_pane");
    const aList = $("a_list");
    const oList = $("o_list");
    const pList = $("p_list");
    const kList = $("k_list");

    if(btnP && btnO && btnG){
      btnP.classList.toggle("is-on", mode==="products");
      btnO.classList.toggle("is-on", mode==="orders");
      btnG.classList.toggle("is-on", mode==="pages");
      if(btnC) btnC.classList.toggle("is-on", mode==="company");
      if(btnR) btnR.classList.toggle("is-on", mode==="promos");
      if(btnK) btnK.classList.toggle("is-on", mode==="cats");
      btnP.setAttribute("aria-selected", mode==="products" ? "true" : "false");
      btnO.setAttribute("aria-selected", mode==="orders" ? "true" : "false");
      btnG.setAttribute("aria-selected", mode==="pages" ? "true" : "false");
      if(btnC) btnC.setAttribute("aria-selected", mode==="company" ? "true" : "false");
      if(btnR) btnR.setAttribute("aria-selected", mode==="promos" ? "true" : "false");
      if(btnK) btnK.setAttribute("aria-selected", mode==="cats" ? "true" : "false");
    }

    if(aPane) aPane.style.display = (mode==="products") ? "" : "none";
    if(oPane) oPane.style.display = (mode==="orders") ? "" : "none";
    if(pPane) pPane.style.display = (mode==="pages") ? "" : "none";
    if(cPane) cPane.style.display = (mode==="company") ? "" : "none";
    if(rPane) rPane.style.display = (mode==="promos") ? "" : "none";
    if(kPane) kPane.style.display = (mode==="cats") ? "" : "none";

    if(aList) aList.style.display = (mode==="products") ? "" : "none";
    if(oList) oList.style.display = (mode==="orders") ? "" : "none";
    if(pList) pList.style.display = (mode==="pages") ? "" : "none";
    if(kList) kList.style.display = (mode==="cats") ? "" : "none";

    // left header text
    const t = modal.querySelector(".admLeftTitle");
    const s = modal.querySelector(".admLeftHeader .admMuted");

    const nb = $("a_newBtn"), rb=$("a_refreshBtn");
    const kb = $("k_newBtn"), kr=$("k_refreshBtn");
    const pf = $("p_filters");
    const af = $("a_filters");
    // reset cats controls
    if(kb) kb.style.display="none";
    if(kr) kr.style.display="none";
    const kf0 = $("k_filters");
    if(kf0) kf0.style.display="none";
    const of = $("o_filters");

    if(mode==="orders"){
      if(t) t.textContent = "Поръчки";
      if(s) s.textContent = "Кликни върху поръчка за детайли.";
      if(nb) nb.style.display="none";
      if(rb) rb.style.display="none";
      if(af) af.style.display="none";
      if(of) of.style.display="";
      if(pf) pf.style.display="none";
      loadOrders();
      return;
    }

    if(mode==="pages"){
      if(t) t.textContent = "Страници";
      if(s) s.textContent = "Кликни върху страница за редакция.";
      if(nb) nb.style.display="none";
      if(rb) rb.style.display="none";
      if(af) af.style.display="none";
      if(of) of.style.display="none";
      if(pf) pf.style.display="";
      loadPages();
      return;
    }

    if(mode==="company"){
      if(t) t.textContent = "Фирмени данни";
      if(s) s.textContent = "Редакция на фирмени данни за фактури.";
      if(nb) nb.style.display="none";
      if(rb) rb.style.display="none";
      if(af) af.style.display="none";
      if(of) of.style.display="none";
      if(pf) pf.style.display="none";
      loadCompanySettings();
      return;
    }

    if(mode==="promos"){
      if(t) t.textContent = "Промокодове";
      if(s) s.textContent = "Управление на промокодове (важат за наложен платеж).";
      if(nb) nb.style.display="none";
      if(rb) rb.style.display="none";
      if(af) af.style.display="none";
      if(of) of.style.display="none";
      if(pf) pf.style.display="none";
      loadPromos();
      return;
    }


    if(mode==="cats"){
      if(t) t.textContent = "Категории";
      if(s) s.textContent = "Кликни върху категория за редакция.";
      if(nb) nb.style.display="none";
      if(rb) rb.style.display="none";
      if(kb) kb.style.display="";
      if(kr) kr.style.display="";
      if(af) af.style.display="none";
      if(of) of.style.display="none";
      if(pf) pf.style.display="none";
      const kf = $("k_filters");
      if(kf) kf.style.display="";
      loadCategoriesAdmin();
      return;
    }



    // products (default)
    if(t) t.textContent = "Артикули";
    if(s) s.textContent = "Кликни върху артикул за редакция.";
    if(nb) nb.style.display="";
    if(rb) rb.style.display="";
    if(af) af.style.display="";
    if(of) of.style.display="none";
    if(pf) pf.style.display="none";
    applyFilters();
  }


// ----- Pages (CMS) -----
let pagesCache = [];
let selectedPageId = null;

function pageToRow(p){
  const div = document.createElement("div");
  div.className = "admItem";
  div.setAttribute("role","listitem");
  div.dataset.id = p.id;
  div.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
      <div>
        <div style="font-weight:900">${escapeHtml(p.title||"(без заглавие)")}</div>
        <div class="admMuted" style="font-size:12px">slug: <b>${escapeHtml(p.slug||"")}</b></div>
      </div>
      <div class="admMuted" style="font-size:12px">${p.updated_at ? new Date(p.updated_at).toLocaleString() : ""}</div>
    </div>
  `;
  div.onclick = ()=> selectPage(p.id);
  return div;
}

function clearPageForm(){
  selectedPageId = null;
  $("p_id").value = "";
  $("p_slug").value = "";
  $("p_title").value = "";
  $("p_content").value = "";
  $("p_formTitle").textContent = "Нова страница";
  $("p_formSub").textContent = "Попълни slug, заглавие и съдържание, после Запази.";
  $("p_deleteBtn").disabled = true;
}

function fillPageForm(p){
  selectedPageId = p.id;
  $("p_id").value = p.id;
  $("p_slug").value = p.slug || "";
  $("p_title").value = p.title || "";
  $("p_content").value = p.content || "";
  $("p_formTitle").textContent = "Редакция: " + (p.title || p.slug || ("#" + p.id));
  $("p_formSub").textContent = "Запази промените или изтрий страницата.";
  $("p_deleteBtn").disabled = false;
}

function applyPageFilter(){
  const q = ($("p_search").value||"").trim().toLowerCase();
  const host = $("p_list");
  if(!host) return;
  host.innerHTML = "";
  const list = pagesCache.filter(p=>{
    if(!q) return true;
    return String(p.title||"").toLowerCase().includes(q) || String(p.slug||"").toLowerCase().includes(q);
  });
  for(const p of list) host.appendChild(pageToRow(p));
}

async function loadPages(){
  try{
    await ensureAdmin();
    const rows = await api("/api/admin/pages");
    pagesCache = Array.isArray(rows) ? rows : [];
    applyPageFilter();
    if(selectedPageId && !pagesCache.find(x=>x.id===selectedPageId)) clearPageForm();
  }catch(e){
    alert("Грешка: " + e.message);
  }
}

function selectPage(id){
  const p = pagesCache.find(x=>x.id===id);
  if(!p) return;
  fillPageForm(p);
}

async function savePage(){
  const slug = ($("p_slug").value||"").trim().toLowerCase();
  const title = ($("p_title").value||"").trim();
  const content = ($("p_content").value||"").trim();
  if(!slug || !title || !content) return alert("Моля попълни: slug, заглавие и съдържание.");
  try{
    await ensureAdmin();
    await api("/api/admin/pages", {
      method:"POST",
      headers: { "Content-Type":"application/json" },
      body: JSON.stringify({ id: selectedPageId, slug, title, content })
    });
    await loadPages();
    // Refresh storefront footer list so newly-created pages appear immediately.
    if(typeof window.loadFooterExtraPages === 'function'){
      try{ await window.loadFooterExtraPages(); }catch(_e){}
    }
    const again = pagesCache.find(x=>x.slug===slug);
    if(again) fillPageForm(again);
    alert("Запазено.");
  }catch(e){
    alert("Грешка: " + e.message);
  }
}

async function deletePage(){
  if(!selectedPageId) return;
  if(!confirm("Сигурен ли си, че искаш да изтриеш тази страница?")) return;
  try{
    await ensureAdmin();
    await api("/api/admin/pages/" + selectedPageId, { method:"DELETE" });
    clearPageForm();
    await loadPages();
  }catch(e){
    alert("Грешка: " + e.message);
  }
}

// ----- Tag chips (pro) -----
  function normalizeTag(t){
    return String(t||"").trim().toLowerCase();
  }
  function renderTagChips(){
    const host = $("a_tagsChips");
    if(!host) return;
    const tags = Array.from(selectedTags).filter(Boolean);
    host.innerHTML = tags.map(t=>`<button type="button" class="admChip is-on" data-tag="${t}">${t} ✕</button>`).join("") || `<div class="admMuted" style="font-size:13px">Няма тагове.</div>`;
    host.querySelectorAll("[data-tag]").forEach(b=>{
      b.addEventListener("click", ()=>{
        const tg = b.getAttribute("data-tag");
        if(tg) selectedTags.delete(tg);
        syncTagsToInput();
        renderTagChips();
      });
    });
  }
  function syncTagsToInput(){
    const inp = $("a_tags");
    if(!inp) return;
    inp.value = Array.from(selectedTags).join(", ");
  }
  function addTagsFromText(text){
    const raw = String(text||"");
    const parts = raw.split(/[,\n]/).map(s=>normalizeTag(s)).filter(Boolean);
    for(const p of parts){
      if(p.length>24) continue;
      selectedTags.add(p);
    }
  }


  function escapeHtml(s){
    return String(s ?? "").replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[c]);
  }
  function escapeAttr(s){
    // minimal safe attribute escaping
    return escapeHtml(s).replace(/`/g,'&#96;');
  }

  function fmtDate(iso){
    try{
      const d = new Date(iso);
      return d.toLocaleString("bg-BG");
    }catch{ return String(iso||""); }
  }
  function fmtMoney(cents){
    return ((Number(cents||0)/100)).toFixed(2) + " €";
  }

  
  function orderNumber(o){
    if(!o) return "RT-00000000-000000";
    if(o.order_number) return String(o.order_number);
    const d = o.created_at ? new Date(o.created_at) : null;
    const ymd = d && !isNaN(d.getTime()) ? d.toISOString().slice(0,10).replace(/-/g,"") : "00000000";
    const id = Number(o.id || 0);
    return "RT-" + ymd + "-" + String(id).padStart(6,"0");
  }
function renderOrdersList(list){
    const host = $("o_list");
    if(!host) return;
    if(!list.length){
      host.innerHTML = `<div style="padding:14px" class="admMuted">Няма поръчки.</div>`;
      return;
    }

    // group by date (YYYY-MM-DD)
    const groups = {};
    list.forEach(o=>{
      const d = (o.created_at || "").slice(0,10) || "Без дата";
      (groups[d] ||= []).push(o);
    });

    const days = Object.keys(groups).sort((a,b)=> b.localeCompare(a));
    host.innerHTML = days.map(day=>{
      const items = groups[day].map(o=>{
        const active = (selectedOrderId===o.id) ? "is-active" : "";
        const who = (o.customer_name||"") + (o.customer_phone?(" • "+o.customer_phone):"");
	      const meta = `№${o.id} • ${fmtDate(o.created_at)} • ${fmtMoney(o.total_cents)} • ${o.payment_method || ""}`;
        const st = (o.status || "PENDING").toUpperCase();
        const paid = o.paid ? "PAID" : "UNPAID";
        return `
          <div class="admOrderItem ${active}" data-oid="${o.id}">
            <div class="admOrderLeft">
	            <div class="admOrderTitle">${orderNumber(o)} • ${who}</div>
              <div class="admOrderSub">${meta}</div>
            </div>
            <div class="admListRight">
              <div class="admPill">${st}</div>
              ${o.is_incorrect ? `<div class="admPill" style="border-color:#fecaca;color:#b91c1c;background:#fff5f5">NEK</div>` : ``}
              ${(!o.is_incorrect && o.has_incorrect_history) ? `<div class="admPill" style="border-color:#fde68a;color:#92400e;background:#fffbeb" title="Клиентът има предишни некоректни поръчки">⚠️ HIST</div>` : ``}
              <div class="admPill">${paid}</div>
            </div>
          </div>
        `;
      }).join("");
      return `
        <div style="padding:10px 12px;background:#fff;border-bottom:1px solid #eef0f6">
          <div style="font-weight:900">${day}</div>
          <div class="admMuted">${groups[day].length} поръчки</div>
        </div>
        ${items}
      `;
    }).join("");

    host.querySelectorAll("[data-oid]").forEach(el=>{
      el.onclick = async ()=>{
        const id = Number(el.getAttribute("data-oid"));
        await loadOrderDetail(id);
        host.querySelectorAll(".admOrderItem").forEach(x=>x.classList.remove("is-active"));
        el.classList.add("is-active");
      };
    });
  }

  async function loadOrders(){
    try{
      // Make sure we're logged-in as admin before hitting admin endpoints.
      // This avoids confusing "empty" orders UI when auth isn't ready yet.
      const ok = await ensureAdmin();
      if(!ok) return;
      orders = await api("/api/admin/orders");
      const q = ($("o_search")?.value || "").toLowerCase().trim();
      const from = $("o_from")?.value ? new Date($("o_from").value + "T00:00:00") : null;
      const to = $("o_to")?.value ? new Date($("o_to").value + "T23:59:59") : null;
      const onlyIncorrect = !!($("o_onlyIncorrect")?.checked);

      let list = orders;

      if(q){
        list = list.filter(o=>{
          const hay = (`${o.id} ${orderNumber(o)} ${o.customer_name||""} ${o.customer_phone||""} ${o.customer_email||""}`).toLowerCase();
          return hay.includes(q);
        });
      }
      if(from){
        list = list.filter(o=>{
          const d = new Date(o.created_at);
          return d >= from;
        });
      }
      if(to){
        list = list.filter(o=>{
          const d = new Date(o.created_at);
          return d <= to;
        });
      }
      if(onlyIncorrect){
        list = list.filter(o=>!!o.is_incorrect);
      }

      renderOrdersList(list);
      const sum = $("o_summary");
      if(sum){
        const incorrectCount = list.filter(x=>x.is_incorrect).length;
        sum.innerHTML = `<div class="admRow" style="justify-content:space-between">
          <div>
            <div style="font-weight:900">Показани: ${list.length}</div>
            <div class="admMuted">Некоректни: ${incorrectCount} • Последни 200</div>
          </div>
          <div class="admMuted">Обновено: ${new Date().toLocaleTimeString("bg-BG")}</div>
        </div>`;
      }
    }catch(e){
      const host = $("o_list");
      if(host) host.innerHTML = `<div style="padding:14px" class="admMuted">Не мога да заредя поръчките: ${e.message}. Увери се, че си логнат като админ.</div>`;
      const sum = $("o_summary");
      if(sum) sum.innerHTML = `<div class="admMuted">За да виждаш поръчки, трябва да си логнат като админ.</div>`;
    }
  }

  async function loadOrderDetail(id){
    try{
      const o = await api("/api/admin/orders/" + id);
      selectedOrderId = o.id;

      const detail = $("o_detail");
      if(detail) detail.style.display = "";

      const ordNo = o.order_number || orderNumber(o);
      $("o_title").textContent = `Поръчка #${o.id} • ${ordNo}`;

      const parts = [
        `${ordNo}`,
        fmtDate(o.created_at),
        `Общо: ${fmtMoney(o.total_cents)}`,
        `Статус: ${(o.status||'PENDING')}`,
        `Платена: ${o.paid ? 'Да' : 'Не'}`
      ];
      $("o_meta").textContent = parts.filter(Boolean).join(" • ");

      $("o_status").textContent = (o.status || 'PENDING').toUpperCase();
      $("o_paid").textContent = "PAID: " + String(!!o.paid);
      $("o_total").textContent = fmtMoney(o.total_cents);

      // status buttons + tracking number
      const procBtn = $("o_setProcessingBtn");
      const shipBtn = $("o_setShippedBtn");
      const invBtn = $("o_invoiceBtn");
      const trackIn = $("o_tracking");
      const trackSave = $("o_saveTrackingBtn");

      if(trackIn){
        trackIn.value = o.tracking_number || "";
      }
      if(invBtn){
        invBtn.onclick = ()=>{
          const url = `/api/admin/orders/${o.id}/invoice.pdf`;
          const a = document.createElement("a");
          a.href = url;
          a.download = `invoice_${o.id}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        };
      }


      async function setStatus(newStatus){
        await api("/api/admin/orders/" + o.id + "/status", { method:"POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ status: newStatus }) });
        await loadOrders();
        await loadOrderDetail(o.id);
      }

      if(procBtn) procBtn.onclick = async ()=>{
        await setStatus("PROCESSING");
      };
      if(shipBtn) shipBtn.onclick = async ()=>{
        await setStatus("SHIPPED");
      };

      if(trackSave) trackSave.onclick = async ()=>{
        const tracking_number = (trackIn?.value || "").trim();
        await api("/api/admin/orders/" + o.id + "/tracking", { method:"POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ tracking_number }) });
        await loadOrders();
        await loadOrderDetail(o.id);
      };

      // incorrect buttons
      const flagBtn = $("o_flagBtn");
      const unflagBtn = $("o_unflagBtn");
      if(flagBtn && unflagBtn){
        const isBad = !!o.is_incorrect;
        flagBtn.style.display = isBad ? "none" : "";
        unflagBtn.style.display = isBad ? "" : "none";
        flagBtn.onclick = async ()=>{
          const reason = prompt("Причина (по желание) за некоректна поръчка:", o.incorrect_reason || "") || "";
          await api("/api/admin/orders/" + o.id + "/flag", { method:"POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ reason }) });
          await loadOrders();
          await loadOrderDetail(o.id);
        };
        unflagBtn.onclick = async ()=>{
          if(!confirm("Да премахна маркировката 'некоректна' ?")) return;
          await api("/api/admin/orders/" + o.id + "/flag", { method:"DELETE" });
          await loadOrders();
          await loadOrderDetail(o.id);
        };
      }

      // incorrect reason box (visible in details)
      const badBox = $("o_incorrectBox");
      const badReason = $("o_incorrectReason");
      const badWhen = $("o_incorrectWhen");
      if(badBox && badReason && badWhen){
        const isBad = !!o.is_incorrect;
        badBox.style.display = isBad ? "" : "none";
        if(isBad){
          const r = (o.incorrect_reason || "").trim();
          badReason.textContent = r ? ("Основание: " + r) : "Основание: (не е въведено)";
          badWhen.textContent = o.incorrect_created_at ? fmtDate(o.incorrect_created_at) : "";
        }else{
          badReason.textContent = "";
          badWhen.textContent = "";
        }
      }

      // incorrect history warning (auto-match against previously flagged incorrect orders)
      const histBox = $("o_incorrectHistoryBox");
      const histHint = $("o_incorrectHistoryHint");
      const histBtn = $("o_incorrectHistoryBtn");
      const histList = $("o_incorrectHistoryList");
      if(histBox && histHint && histBtn && histList){
        const hasHist = !!o.has_incorrect_history;
        histBox.style.display = hasHist ? "" : "none";
        if(!hasHist){
          histHint.textContent = "";
          histList.style.display = "none";
          histList.innerHTML = "";
          histBtn.textContent = "Покажи";
        }else{
          const fields = Array.isArray(o.incorrect_history_matched_on) ? o.incorrect_history_matched_on : [];
          const nice = fields.map(f=>{
            if(f==='email') return 'имейл';
            if(f==='phone') return 'телефон';
            if(f==='name+address') return 'име+адрес';
            return f;
          }).join(', ');
          histHint.textContent = fields.length ? ("Съвпадение по: " + nice + ".") : "Открито е съвпадение с предишни некоректни поръчки.";

          let loaded = false;
          histBtn.onclick = async ()=>{
            const open = histList.style.display !== 'none';
            if(open){
              histList.style.display = 'none';
              histBtn.textContent = 'Покажи';
              return;
            }
            histList.style.display = '';
            histBtn.textContent = 'Скрий';
            if(loaded) return;
            loaded = true;
            histList.innerHTML = `<div class="admMuted">Зареждане...</div>`;
            try{
              const r = await api(`/api/admin/orders/${o.id}/incorrect-history`);
              const matches = Array.isArray(r.matches) ? r.matches : [];
              if(!matches.length){
                histList.innerHTML = `<div class="admMuted">Няма намерени съвпадения.</div>`;
                return;
              }
              const rows = matches.map(m=>{
                const mf = Array.isArray(m.matched_on) ? m.matched_on : [];
                const mfNice = mf.map(f=>{
                  if(f==='email') return 'имейл';
                  if(f==='phone') return 'телефон';
                  if(f==='name+address') return 'име+адрес';
                  return f;
                }).join(', ');
                const rr = (m.reason || '').trim();
                const reason = rr ? escapeHtml(rr) : '(няма основание)';
                return `
                  <div style="padding:10px;border:1px solid #fde68a;background:#fff;border-radius:12px;margin-bottom:8px">
                    <div style="font-weight:800">Поръчка #${m.order_id} • ${fmtDate(m.created_at)}</div>
                    <div class="admMuted">Съвпадение: ${escapeHtml(mfNice || '-') }</div>
                    <div class="admMuted">Основание: ${reason}</div>
                  </div>
                `;
              }).join('');
              histList.innerHTML = rows;
            }catch(e){
              histList.innerHTML = `<div class="admMuted">Грешка: ${escapeHtml(e.message||String(e))}</div>`;
            }
          };
        }
      }

      // Customer + linked account
      $("o_customer").textContent = `${o.customer_name||""} • ${o.customer_phone||""} ${o.customer_email?('• '+o.customer_email):''}`.trim();
      const acc = o.account;
      const accText = acc ? `Акаунт: #${acc.id} • ${acc.email||''} • ${acc.role||''}` : (o.user_id ? `Акаунт: #${o.user_id} (липсва в users)` : "Акаунт: (гост / без акаунт)");
      const extras = [];
      if(o.payment_method) extras.push(`Плащане: ${o.payment_method}`);
      if(o.courier) extras.push(`Куриер: ${o.courier}`);
      if(o.shipping_fee_cents != null) extras.push(`Доставка: ${fmtMoney(o.shipping_fee_cents)}`);
      if(o.subtotal_cents != null) extras.push(`Междинна: ${fmtMoney(o.subtotal_cents)}`);
      if(o.stripe_session_id) extras.push(`Stripe: ${o.stripe_session_id}`);
      if(o.tracking_number) extras.push(`Тракинг: ${o.tracking_number}`);
      $("o_contact").textContent = [accText].concat(extras).filter(Boolean).join(" • ");

      // Shipping / Payment box
      const shipBits = [o.shipping_method, o.shipping_address].filter(Boolean).join(" • ");
      $("o_ship").textContent = shipBits || "-";
      {
      const pay = `${o.payment_method||''}`.trim();
      const tr = (o.tracking_number || "").trim();
      $("o_pay").textContent = pay ? (tr ? (pay + " • Тракинг: " + tr) : pay) : (tr ? ("Тракинг: " + tr) : "-");
    }

      // Items table with images
      const items = Array.isArray(o.items) ? o.items : [];
      const rows = items.map(it=>{
        const line = (Number(it.unit_price_cents||0) * Number(it.qty||0));
        const img = it.product_image ? `<img class="admThumb" src="${escapeAttr(it.product_image)}" alt="">` : `<div class="admThumb" style="display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:11px">—</div>`;
        return `<tr>
          <td style="width:56px">${img}</td>
          <td>${escapeHtml(it.product_name||"")}</td>
          <td class="admMuted">${escapeHtml(it.sku||"")}</td>
          <td>${escapeHtml(it.size||"")}</td>
          <td style="text-align:right">${Number(it.qty||0)}</td>
          <td style="text-align:right">${fmtMoney(it.unit_price_cents)}</td>
          <td style="text-align:right">${fmtMoney(line)}</td>
        </tr>`;
      }).join("");

      const table = `
        <div style="overflow:auto">
          <table class="admTable">
            <thead>
              <tr>
                <th style="width:56px">Снимка</th>
                <th>Продукт</th>
                <th>SKU</th>
                <th>Размер</th>
                <th style="text-align:right">Qty</th>
                <th style="text-align:right">Ед. цена</th>
                <th style="text-align:right">Сума</th>
              </tr>
            </thead>
            <tbody>
              ${rows || `<tr><td colspan="7" class="admMuted">Няма артикули.</td></tr>`}
            </tbody>
          </table>
        </div>`;

      $("o_items").innerHTML = table;

    }catch(e){
      const d = $("o_detail");
      if(d) d.style.display = "";
      $("o_items").innerHTML = `<div class="admMuted">Грешка при зареждане: ${escapeHtml(e.message||String(e))}</div>`;
    }
  }

  function shouldOpen(){
    // Admin opens with either:
    //  - ?admin=1 (legacy)
    //  - #admin (shortcut)
    // Some browsers/users paste a trailing "#" (empty hash). In that case,
    // keep behavior stable by normalizing to #admin when ?admin=1 is present.
    const q = new URLSearchParams(location.search);
    const qAdmin = (q.get("admin") === "1");

    const h = String(location.hash||"");
    const hashAdmin = (h === "#admin" || h.startsWith("#admin/"));

    // Normalize a pasted trailing "#" so our hash-based logic and deep links work.
    if(qAdmin && (h === "#" || h === "")){
      try{ location.hash = "#admin"; }catch(_e){}
    }

    return qAdmin || hashAdmin;
  }
  function parseTags(s){ return (s||"").split(",").map(x=>x.trim()).filter(Boolean); }
  function fmtLv(cents){ return (Number(cents||0)/100).toFixed(2); }

  function setPreview(url){
    const img = $("a_preview");
    if(url){ img.src=url; img.style.display="block"; } else { img.style.display="none"; }
  }

  function renderAdminGallery(){
    const host = $("a_gallery");
    if(!host) return;
    host.innerHTML = "";
    if(!Array.isArray(uploadedImages) || !uploadedImages.length){
      host.style.display="none";
      return;
    }
    host.style.display="flex";
    uploadedImages.forEach((u, i)=>{
      const d = document.createElement("div");
      d.className = "admThumb";
      d.draggable = true;
      d.dataset.idx = String(i);
      d.innerHTML = `<img src="${u}" alt=""><span class="n">${i+1}</span><button class="x" type="button" title="Премахни">×</button>`;
      d.querySelector(".x").addEventListener("click", (ev)=>{
        ev.stopPropagation();
        uploadedImages.splice(i,1);
        $("a_image").value = uploadedImages[0] || "";
        setPreview(uploadedImages[0] || "");
        renderAdminGallery();
      });

      d.addEventListener("dragstart", (e)=>{
        e.dataTransfer.setData("text/plain", String(i));
        e.dataTransfer.effectAllowed = "move";
      });
      d.addEventListener("dragover", (e)=>{
        e.preventDefault();
        d.classList.add("dragOver");
        e.dataTransfer.dropEffect = "move";
      });
      d.addEventListener("dragleave", ()=> d.classList.remove("dragOver"));
      d.addEventListener("drop", (e)=>{
        e.preventDefault();
        d.classList.remove("dragOver");
        const from = Number(e.dataTransfer.getData("text/plain"));
        const to = i;
        if(!Number.isFinite(from) || from===to) return;
        const item = uploadedImages.splice(from,1)[0];
        uploadedImages.splice(to,0,item);
        $("a_image").value = uploadedImages[0] || "";
        setPreview(uploadedImages[0] || "");
        renderAdminGallery();
      });

      host.appendChild(d);
    });
  }


  function renderSizeChips(){
    const host = $("a_sizesChips");
    const defaults = ["XS","S","M","L","XL","XXL"];
    const unique = Array.from(new Set([...defaults, ...Array.from(selectedSizes)]));
    host.innerHTML = unique.map(sz=>{
      const on = selectedSizes.has(sz);
      return `<button type="button" class="admChip ${on?"is-on":""}" data-size="${sz}">${sz}</button>`;
    }).join("");
    host.querySelectorAll("[data-size]").forEach(btn=>{
      btn.onclick = ()=>{
        const s = btn.dataset.size;
        if(selectedSizes.has(s)) selectedSizes.delete(s); else selectedSizes.add(s);
        renderSizeChips();
      };
    });
  }

  function clearForm(){
    selectedId = null;
    $("a_formTitle").innerText = "Нов продукт";
    $("a_formSub").innerText = "Попълни полетата и натисни “Запази”.";
    ["a_id","a_sku","a_name","a_price","a_stock","a_tags","a_short","a_desc","a_image","a_sizeCustom"].forEach(id=>$(id).value="");
    $("a_category").value = "Тениски";
    if($("a_subcategory")) $("a_subcategory").value = "";
    $("a_file").value = "";
    $("a_uploadStatus").innerText = "";
    // reset images when creating a new product so the "Нов" button always starts clean
    uploadedImages = [];
    renderAdminGallery();
    selectedSizes = new Set(["S","M","L","XL"]);
    selectedTags = new Set();
    renderSizeChips();
    renderTagChips();
    setPreview("");
    $("a_selectedHint").innerText = "Няма избран артикул.";
    $("a_deleteBtn").disabled = true;
    // unselect list highlights
    modal.querySelectorAll(".admListItem").forEach(x=>x.classList.remove("is-active"));
  }

  function fillForm(p){
    selectedId = p.id;
    $("a_formTitle").innerText = "Редакция: " + (p.name||"");
    $("a_formSub").innerText = "ID #" + p.id + " • Промените се запазват с “Запази”.";
    $("a_id").value = p.id ?? "";
    $("a_sku").value = p.sku ?? "";
    $("a_name").value = p.name ?? "";
    $("a_category").value = p.category ?? "Други";
    updateAdminSubcategoryOptions();
    if($("a_subcategory")) $("a_subcategory").value = p.subcategory ?? "";
    $("a_price").value = fmtLv(p.price_cents);
    $("a_stock").value = p.stock_qty ?? 0;
    selectedTags = new Set(Array.isArray(p.tags) ? p.tags.map(normalizeTag).filter(Boolean) : []);
    syncTagsToInput();
    renderTagChips();
    $("a_short").value = p.short_desc ?? "";
    $("a_desc").value = p.description ?? "";
    uploadedImages = Array.isArray(p.image_urls) ? p.image_urls : (p.image_url ? [p.image_url] : []);
    $("a_image").value = (uploadedImages[0] || p.image_url || "") ?? "";
    setPreview(uploadedImages[0] || "");
    renderAdminGallery();
    selectedSizes = new Set(Array.isArray(p.sizes) ? p.sizes : ["S","M","L","XL"]);
    renderSizeChips();
    setPreview(p.image_url || "");
    $("a_selectedHint").innerText = "Избран: #" + p.id + " • " + (p.name||"");
    $("a_deleteBtn").disabled = false;
  }

  async function api(url, opts){
    opts = opts || {};
    // Send cookies (rt_token) as fallback auth.
    opts.credentials = opts.credentials || 'include';
    // attach JWT for admin endpoints
    try{
      const t = (typeof getToken === 'function') ? getToken() : '';
      if(t){
        // 1) Normal way: Authorization header
        const h = new Headers(opts.headers || {});
        h.set('Authorization', 'Bearer ' + t);
        opts.headers = h;
        // 2) Backup way: token in query string for /api/admin/* (dev-friendly)
        if(typeof url === 'string' && url.startsWith('/api/admin/') && !url.includes('token=')){
          url += (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(t);
        }
      }
    }catch(e){}
    const r = await fetch(url, opts);
    const ct = r.headers.get("content-type")||"";
    const data = ct.includes("application/json") ? await r.json().catch(()=>null) : await r.text().catch(()=>null);
    if(!r.ok){
      const msg = (data && data.error) ? data.error : (typeof data==="string" ? data : ("HTTP "+r.status));
      throw new Error(msg);
    }
    return data;
  }

  // Expose api() globally so other scripts (Company tab, etc.) can reuse it.
  window.api = api;

  // --- v124: Categories + Subcategories (admin editable) ---
  let __catsCache = null; // [{id,name,subcategories:[{id,name}]}]
  async function loadCategoriesPublic(){
    try{
      const data = await api("/api/categories");
      if(Array.isArray(data) && data.length){ __catsCache = data; return data; }
    }catch(e){ /* ignore */ }
    return [];
  }

  function catsToNames(cats){
    return (Array.isArray(cats)?cats:[]).map(c=>String(c.name||"").trim()).filter(Boolean);
  }
  function findCatByName(name){
    name = String(name||"").trim();
    if(!__catsCache) return null;
    return __catsCache.find(c=>String(c.name||"")===name) || null;
  }
  function findCatById(id){
    if(!__catsCache) return null;
    return __catsCache.find(c=>Number(c.id)===Number(id)) || null;
  }

  function fillSelect(el, values, includeAllLabel){
    if(!el) return;
    const cur = el.value;
    const opts = [];
    if(includeAllLabel){
      opts.push(`<option value="">${includeAllLabel}</option>`);
    }
    for(const v of values){
      const s = String(v||"").trim();
      if(!s) continue;
      opts.push(`<option>${escapeHtml(s)}</option>`);
    }
    el.innerHTML = opts.join("");
    // restore previous if possible
    if(cur && values.includes(cur)) el.value = cur;
  }

  async function refreshCategoryUI(){
    const cats = await loadCategoriesPublic();
    if(cats && cats.length){
      // shop filter + chips
      try{
        fillSelect($("cat"), catsToNames(cats), "Всички категории");
        renderHomeCategories(catsToNames(cats));
      }catch(_e){}
      // admin product dropdowns
      try{
        fillSelect($("a_category"), catsToNames(cats), null);
        fillSelect($("a_filterCat"), catsToNames(cats), "Всички категории");
        // keep subcategory in sync
        updateAdminSubcategoryOptions();
      }catch(_e){}
    }
  }

  function updateAdminSubcategoryOptions(){
    const catName = ($("a_category")?.value||"").trim();
    const subSel = $("a_subcategory");
    if(!subSel) return;
    const cat = findCatByName(catName);
    const subs = (cat && Array.isArray(cat.subcategories)) ? cat.subcategories.map(s=>s.name) : [];
    const cur = subSel.value;
    const opts = ['<option value="">(няма)</option>'].concat(subs.map(s=>`<option>${escapeHtml(s)}</option>`));
    subSel.innerHTML = opts.join("");
    if(cur && subs.includes(cur)) subSel.value = cur;
  }

  // --- Admin: categories CRUD ---
  let selectedCatId = null;
  async function loadCategoriesAdmin(){
    try{
      __catsCache = await api("/api/admin/categories");
    }catch(e){
      // fallback to public
      __catsCache = await loadCategoriesPublic();
    }
    renderCatList();
    if(!selectedCatId && __catsCache && __catsCache.length){
      selectCategory(__catsCache[0].id);
    }else if(selectedCatId){
      selectCategory(selectedCatId, true);
    }else{
      clearCategoryEditor();
    }
  }

  function renderCatList(){
    const host = $("k_list");
    if(!host) return;
    const q = ($("k_search")?.value||"").toLowerCase().trim();
    const cats = Array.isArray(__catsCache)?__catsCache:[];
    const filtered = !q ? cats : cats.filter(c=>String(c.name||"").toLowerCase().includes(q));
    host.innerHTML = filtered.map(c=>{
      const cnt = (c.subcategories && c.subcategories.length) ? c.subcategories.length : 0;
      const active = Number(c.id)===Number(selectedCatId) ? 'is-active' : '';
      return `<div class="admItem ${active}" data-id="${c.id}">
        <div class="admItemTitle">${escapeHtml(c.name||"")}</div>
        <div class="admItemSub">${cnt} подкатегории</div>
      </div>`;
    }).join("") || `<div class="admMuted" style="padding:12px">Няма категории.</div>`;
    host.querySelectorAll(".admItem").forEach(el=>{
      el.addEventListener("click", ()=>selectCategory(el.getAttribute("data-id")));
    });
  }

  function clearCategoryEditor(){
    selectedCatId = null;
    if($("k_catName")) $("k_catName").value="";
    if($("k_catHint")) $("k_catHint").textContent="";
    if($("k_subList")) $("k_subList").innerHTML = `<div class="admMuted">Избери категория.</div>`;
  }

  function selectCategory(id, keepId){
    selectedCatId = Number(id)||null;
    const cat = findCatById(selectedCatId);
    if(!cat){ if(!keepId) clearCategoryEditor(); return; }
    if($("k_catName")) $("k_catName").value = cat.name || "";
    if($("k_catHint")) $("k_catHint").textContent = `ID: ${cat.id}`;
    renderSubList(cat);
    renderCatList();
  }

  function renderSubList(cat){
    const host = $("k_subList");
    if(!host) return;
    const subs = Array.isArray(cat.subcategories)?cat.subcategories:[];
    if(!subs.length){
      host.innerHTML = `<div class="admMuted">Няма подкатегории.</div>`;
      return;
    }
    host.innerHTML = `
      <table class="admTable">
        <thead><tr><th>Подкатегория</th><th style="width:180px">Действия</th></tr></thead>
        <tbody>
          ${subs.map(s=>`
            <tr data-sid="${s.id}">
              <td><input class="admInput" data-subname value="${escapeAttr(s.name||"")}" /></td>
              <td>
                <button class="admGhost" data-saveSub>Запази</button>
                <button class="admGhost" data-delSub>Изтрий</button>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
    host.querySelectorAll("[data-saveSub]").forEach(btn=>{
      btn.addEventListener("click", async (e)=>{
        const tr = e.target.closest("tr");
        const sid = tr.getAttribute("data-sid");
        const inp = tr.querySelector("[data-subname]");
        const name = (inp.value||"").trim();
        if(!name) return alert("Въведи име на подкатегория.");
        try{
          await api(`/api/admin/subcategories/${sid}`, {method:"PUT", headers:{"Content-Type":"application/json"}, body: JSON.stringify({name})});
          await loadCategoriesAdmin();
          await refreshCategoryUI();
          try{ showToast("Подкатегорията е запазена.", "success", "Категории"); }catch(_e){}
        }catch(err){ alert("Грешка: "+err.message); }
      });
    });
    host.querySelectorAll("[data-delSub]").forEach(btn=>{
      btn.addEventListener("click", async (e)=>{
        const tr = e.target.closest("tr");
        const sid = tr.getAttribute("data-sid");
        if(!confirm("Да изтрия ли подкатегорията?")) return;
        try{
          await api(`/api/admin/subcategories/${sid}`, {method:"DELETE"});
          await loadCategoriesAdmin();
          await refreshCategoryUI();
          try{ showToast("Подкатегорията е изтрита.", "success", "Категории"); }catch(_e){}
        }catch(err){ alert("Грешка: "+err.message); }
      });
    });
  }


  function applyFilters(){
    const q = ($("a_search").value||"").toLowerCase().trim();
    const cat = $("a_filterCat").value || "";
    const filtered = allProducts.filter(p=>{
      const hay = ((p.name||"") + " " + (p.sku||"")).toLowerCase();
      const okQ = !q || hay.includes(q);
      const okC = !cat || (p.category||"") === cat;
      return okQ && okC;
    });
    renderList(filtered);
  }

  function renderList(list){
    const host = $("a_list");
    if(!list.length){
      host.innerHTML = `<div style="padding:14px" class="admMuted">Няма резултати.</div>`;
      return;
    }
    host.innerHTML = list.map(p=>`
      <div class="admListItem ${selectedId===p.id?'is-active':''}" data-id="${p.id}" role="listitem">
        ${p.image_url ? `<img class="admThumb" src="${p.image_url}" alt="">` : `<div class="admThumb"></div>`}
        <div class="admListMeta">
          <div class="admListName">${p.name||""}</div>
          <div class="admListSub">${p.sku||""} • ${p.category||""}</div>
        </div>
        <div class="admListRight">
          <div class="admPrice">${fmtLv(p.price_cents)}</div>
          <div class="admPill">Stock: ${p.stock_qty ?? 0}</div>
        </div>
      </div>
    `).join("");

    host.querySelectorAll(".admListItem").forEach(el=>{
      el.onclick = ()=>{
        const id = Number(el.dataset.id);
        const p = allProducts.find(x=>x.id===id);
        if(!p) return;
        fillForm(p);
        // highlight
        host.querySelectorAll(".admListItem").forEach(x=>x.classList.remove("is-active"));
        el.classList.add("is-active");
      };
    });
  }

  async function loadList(){
    try{
      allProducts = await api("/api/products");
      applyFilters();
      // keep selection if any
      if(selectedId){
        const p = allProducts.find(x=>x.id===selectedId);
        if(p) fillForm(p);
      }
    }catch(e){
      $("a_list").innerHTML = `<div style="padding:14px" class="admMuted">Грешка: ${e.message}</div>`;
    }
  }

  async function upload(){
  const files = Array.from($("a_file").files || []);
  if(!files.length){ $("a_uploadStatus").innerText = "Избери файл(ове) първо."; return; }

  const token = (typeof getToken === 'function') ? getToken() : '';
  // Token is preferred, but cookie fallback also works. If neither is present,
  // show the admin login gate instead of failing silently.
  if(!token){
    const ok = await ensureAdmin().catch(()=>false);
    if(!ok){
      $("a_uploadStatus").innerText = "Моля, влез като админ първо.";
      try{ showToast("Моля, влез като админ първо.", "error", "Upload"); }catch(e){}
      return;
    }
  }

  $("a_uploadStatus").innerText = "Качвам...";
  const fd = new FormData();
  // Multi-upload: send as 'images' (server accepts 'images' and legacy 'image')
  for(const f of files){ fd.append('images', f); }

  try{
    const data = await api('/api/admin/upload', {
      method: 'POST',
      body: fd,
      credentials: 'include'
    });

    const urls = (data && Array.isArray(data.urls)) ? data.urls : ((data && data.url) ? [data.url] : []);
    if(!urls.length) throw new Error("no url");

    uploadedImages = urls;
    $("a_image").value = urls[0] || '';
    setPreview(urls[0] || '');
    renderAdminGallery();
    $("a_uploadStatus").innerText = 'OK: ' + urls.length + ' снимк(и) качени';
    try{ showToast("Качени: " + urls.length + " снимк(и)", "success", "Upload"); }catch(e){}
  }catch(e){
    $("a_uploadStatus").innerText = 'Upload грешка: ' + e.message;
    try{ showToast("Upload грешка: " + e.message, "error", "Upload"); }catch(_e){}
  }
}

  async function save(){
    const name = $("a_name").value.trim();
    const category = $("a_category").value.trim();
    const subcategory = ($("a_subcategory") ? $("a_subcategory").value.trim() : "");
    const price_lv = Number($("a_price").value);
    const stock_qty = Number($("a_stock").value||0);
    if(!name) return alert("Въведи име.");
    if(!category) return alert("Избери категория.");
    if(!Number.isFinite(price_lv) || price_lv<=0) return alert("Въведи цена.");
    if(!Number.isFinite(stock_qty) || stock_qty<0) return alert("Въведи наличност.");

    // If token is missing/expired, require admin login instead of failing silently.
    let token = (typeof getToken === 'function') ? getToken() : '';
    if(!token){
      const ok = await ensureAdmin().catch(()=>false);
      if(!ok){
        try{ showToast("Моля, влез като админ първо.", "error", "Запази"); }catch(_e){}
        alert("Моля, влез като админ първо.");
        return;
      }
      token = (typeof getToken === 'function') ? getToken() : '';
    }

    const payload = {
      // Backup auth (server accepts token in body too) — helps if Authorization gets dropped.
      _token: token || null,
      id: $("a_id").value ? Number($("a_id").value) : null,
      sku: ($("a_sku").value||"").trim() || null,
      name,
      category,
      subcategory: subcategory || null,
      price_cents: Math.round(price_lv*100),
      stock_qty: Math.round(stock_qty),
      sizes: Array.from(selectedSizes),
      tags: parseTags($("a_tags").value),
      short_desc: ($("a_short").value||"").trim() || null,
      description: ($("a_desc").value||"").trim() || null,
      image_url: (uploadedImages && uploadedImages.length) ? uploadedImages[0] : (($("a_image").value||"").trim() || null),
      image_urls: (uploadedImages && uploadedImages.length) ? uploadedImages : null,
      is_active: true
    };

    try{
      await api("/api/admin/products", {
        method:"POST",
        headers: { "Content-Type":"application/json" },
        body: JSON.stringify(payload)
      });
      await loadList();
      alert("Запазено.");
    }catch(e){
      alert("Грешка: " + e.message);
    }
  }

  async function delSelected(){
    if(!selectedId) return;
    if(!confirm("Сигурен ли си, че искаш да изтриеш избрания артикул?")) return;
    try{
      await api("/api/admin/products/" + selectedId, { method:"DELETE" });
      selectedId = null;
      clearForm();
      await loadList();
    }catch(e){
      alert("Грешка: " + e.message);
    }
  }

  // Wire events
  $("adminClose").onclick = closeAdmin;
  const viewP = $("admViewProductsBtn");
  const viewO = $("admViewOrdersBtn");
  const viewG = $("admViewPagesBtn");
  const viewC = $("admViewCompanyBtn");
  const viewR = $("admViewPromosBtn");
  const viewK = $("admViewCatsBtn");
  if(viewP) viewP.onclick = ()=> setView("products");
  if(viewO) viewO.onclick = ()=> setView("orders");
  if(viewG) viewG.onclick = ()=> setView("pages");
  if(viewC) viewC.onclick = ()=> setView("company");
  if(viewR) viewR.onclick = ()=> setView("promos");
  if(viewK) viewK.onclick = ()=> setView("cats");
  const oRefresh = $("o_refreshBtn");
  if(oRefresh) oRefresh.onclick = ()=> loadOrders();

  const kNew = $("k_newBtn");
  const kRef = $("k_refreshBtn");
  if(kNew) kNew.onclick = ()=>{
    selectedCatId = null;
    if($("k_catName")) $("k_catName").value="";
    if($("k_catName")) $("k_catName").focus();
    if($("k_subList")) $("k_subList").innerHTML = `<div class="admMuted">Запази категорията, за да добавяш подкатегории.</div>`;
    if($("k_catHint")) $("k_catHint").textContent = "Нова категория";
    renderCatList();
  };
  if(kRef) kRef.onclick = ()=> loadCategoriesAdmin();

  const kSaveCat = $("k_saveCatBtn");
  if(kSaveCat) kSaveCat.onclick = async ()=>{
    const name = ($("k_catName")?.value||"").trim();
    if(!name) return alert("Въведи име на категория.");
    try{
      if(selectedCatId){
        await api(`/api/admin/categories/${selectedCatId}`, {method:"PUT", headers:{"Content-Type":"application/json"}, body: JSON.stringify({name})});
      }else{
        const r = await api(`/api/admin/categories`, {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({name})});
        selectedCatId = r?.id || null;
      }
      await loadCategoriesAdmin();
      await refreshCategoryUI();
      try{ showToast("Категорията е запазена.", "success", "Категории"); }catch(_e){}
    }catch(e){ alert("Грешка: "+e.message); }
  };

  const kDelCat = $("k_delCatBtn");
  if(kDelCat) kDelCat.onclick = async ()=>{
    if(!selectedCatId) return;
    if(!confirm("Да изтрия ли категорията? Подкатегориите ще се изтрият също.")) return;
    try{
      await api(`/api/admin/categories/${selectedCatId}`, {method:"DELETE"});
      selectedCatId = null;
      await loadCategoriesAdmin();
      await refreshCategoryUI();
      try{ showToast("Категорията е изтрита.", "success", "Категории"); }catch(_e){}
    }catch(e){ alert("Грешка: "+e.message); }
  };

  const kAddSub = $("k_addSubBtn");
  if(kAddSub) kAddSub.onclick = async ()=>{
    if(!selectedCatId) return alert("Първо избери/запази категория.");
    const name = ($("k_newSubName")?.value||"").trim();
    if(!name) return alert("Въведи име на подкатегория.");
    try{
      await api(`/api/admin/categories/${selectedCatId}/subcategories`, {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({name})});
      if($("k_newSubName")) $("k_newSubName").value="";
      await loadCategoriesAdmin();
      await refreshCategoryUI();
      try{ showToast("Подкатегорията е добавена.", "success", "Категории"); }catch(_e){}
    }catch(e){ alert("Грешка: "+e.message); }
  };

  
  const aCatSel = $("a_category");
  if(aCatSel) aCatSel.addEventListener("change", ()=>updateAdminSubcategoryOptions());

  // Categories filters
  const kSearch = $("k_search");
  if(kSearch) kSearch.addEventListener("input", ()=>renderCatList());

  // Orders filters
  const oSearch = $("o_search");
  const oFrom = $("o_from");
  const oTo = $("o_to");
  const oOnlyBad = $("o_onlyIncorrect");
  if(oSearch) oSearch.addEventListener("input", ()=> { if(viewMode==="orders") loadOrders(); });
  if(oFrom) oFrom.addEventListener("change", ()=> { if(viewMode==="orders") loadOrders(); });
  if(oTo) oTo.addEventListener("change", ()=> { if(viewMode==="orders") loadOrders(); });
  if(oOnlyBad) oOnlyBad.addEventListener("change", ()=> { if(viewMode==="orders") loadOrders(); });

  // Pages filters
  const pSearch = $("p_search");
  if(pSearch) pSearch.addEventListener("input", ()=> { if(viewMode==="pages") applyPageFilter(); });

  const pRefresh = $("p_refreshBtn");
  if(pRefresh) pRefresh.onclick = ()=> loadPages();

  const pNew = $("p_newBtn");
  const pClear = $("p_clearBtn");
  const pSave = $("p_saveBtn");
  const pDel = $("p_deleteBtn");
  if(pNew) pNew.onclick = ()=> clearPageForm();
  if(pClear) pClear.onclick = ()=> clearPageForm();
  if(pSave) pSave.onclick = ()=> savePage();
  if(pDel) pDel.onclick = ()=> deletePage();


  modal.addEventListener("click",(e)=>{ if(e.target===modal) closeAdmin(); });
  document.addEventListener("keydown",(e)=>{
    if(e.key==="Escape" && modal.style.display==="block") closeAdmin();
  });

  $("a_newBtn").onclick = ()=> clearForm();
  $("a_refreshBtn").onclick = ()=> loadList();
  $("a_clearBtn").onclick = ()=> clearForm();
  $("a_saveBtn").onclick = ()=> save();
  $("a_deleteBtn").onclick = ()=> delSelected();

  $("a_search").addEventListener("input", ()=>{ if(viewMode==="orders") loadOrders(); else applyFilters(); });
  $("a_filterCat").addEventListener("change", applyFilters);

  $("a_uploadBtn").onclick = ()=> upload();
  $("a_clearImgBtn").onclick = ()=>{ $("a_image").value=""; $("a_file").value=""; $("a_uploadStatus").innerText=""; setPreview(""); };
  $("a_addSize").onclick = ()=>{
    const v = ($("a_sizeCustom").value||"").trim();
    if(!v) return;
    selectedSizes.add(v);
    $("a_sizeCustom").value="";
    renderSizeChips();
  };
  $("a_image").addEventListener("input", ()=> setPreview($("a_image").value.trim()));

  // Tags: Enter / comma to add, blur to sync
  const tagInp = $("a_tags");
  if(tagInp){
    tagInp.addEventListener("keydown", (e)=>{
      if(e.key==="Enter" || e.key===","){
        e.preventDefault();
        addTagsFromText(tagInp.value);
        tagInp.value = "";
        syncTagsToInput();
        renderTagChips();
      }
    });
    tagInp.addEventListener("blur", ()=>{
      addTagsFromText(tagInp.value);
      syncTagsToInput();
      renderTagChips();
    });
  }

  // init
  renderSizeChips();
  clearForm();
  clearPageForm();
  if(shouldOpen()) openAdmin();
})();


;

/* v69: storefront logic (products + product modal + cart with remove + login modal) */
// v101 hotfix: this block uses await (shop settings). It must run inside an async IIFE.
(async function(){
  const $ = (id)=>document.getElementById(id);
  // Prices are stored in EUR cents in the DB.
  const fmtLv = (cents)=> ((Number(cents||0)/100)).toFixed(2) + " €";

  const elProducts = $("products");
  const elQ = $("q");
  const elCat = $("cat");
  const elReset = $("btnReset");
  const elKpi = $("kpiProducts");
  const elCartCount = $("cartCount");
  const btnCart = $("btnCart");

  let products = [];
  let currentProduct = null;
  let pvImages = [];
  let pvIndex = 0;

  const DEFAULT_CATEGORIES = ["Тениски","Суитчъри","Шапки","Аксесоари","Streetwear","Други"];

  function uniqCategoriesFromProducts(list){
    const set = new Set();
    (Array.isArray(list)?list:[]).forEach(p=>{
      const c = String((p&&p.category)||"").trim();
      if(c) set.add(c);
    });
    const arr = Array.from(set);
    const rest = arr.filter(c=>!DEFAULT_CATEGORIES.includes(c)).sort((a,b)=>a.localeCompare(b,"bg"));
    const presentDefaults = DEFAULT_CATEGORIES.filter(c=>set.has(c));
    const result = [...presentDefaults, ...rest];
    return result.length ? result : DEFAULT_CATEGORIES.slice();
  }

  function setSelectOptions(selectEl, opts, {includeAll=false}={}){
    if(!selectEl) return;
    const cur = String(selectEl.value||"");
    const allOpt = includeAll ? '<option value="">Всички категории</option>' : '';
    selectEl.innerHTML = allOpt + opts.map(c=>`<option>${c}</option>`).join("");
    if(cur && opts.includes(cur)) selectEl.value = cur;
    if(includeAll && !cur) selectEl.value = "";
  }

  function renderHomeCategories(opts){
    const host = $("homeCats");
    if(!host) return;
    const cur = String(elCat?.value || "");
    host.innerHTML = [
      `<button type="button" class="catChip ${!cur?'active':''}" data-cat="">Всички</button>`,
      ...opts.map(c=>`<button type="button" class="catChip ${cur===c?'active':''}" data-cat="${c}">${c}</button>`)
    ].join("");
    host.querySelectorAll("[data-cat]").forEach(b=>{
      b.addEventListener("click", ()=>{
        const c = b.getAttribute("data-cat") || "";
        if(elCat) elCat.value = c;
        renderHomeCategories(opts);
        render();
        const top = document.querySelector(".container");
        if(top) top.scrollIntoView({behavior:"smooth", block:"start"});
      });
    });
  }

  function refreshCategoryUI(){
    const cats = uniqCategoriesFromProducts(products);
    setSelectOptions(elCat, cats, {includeAll:true});
    renderHomeCategories(cats);
    setSelectOptions($("a_filterCat"), cats, {includeAll:true});
    setSelectOptions($("a_category"), cats, {includeAll:false});
  }


  // ----- Modals -----
    function openModal(id){
    const m = $(id);
    if (!m) return;
    m.style.display = "flex";
    m.setAttribute("aria-hidden","false");

    // Cart uses drawer animation
    if (id === "cartModal"){
      document.body.classList.add("noScroll");
      // allow CSS transition to kick in
      requestAnimationFrame(()=> m.classList.add("open"));
    }
  }
    function closeModal(id){
    const m = $(id);
    if (!m) return;

    // Cart drawer: animate out, then hide
    if (id === "cartModal"){
      m.classList.remove("open");
      document.body.classList.remove("noScroll");
      m.setAttribute("aria-hidden","true");

      const shell = m.querySelector(".cartShell") || m;
      const finish = ()=>{
        // only hide if still closed
        if (!m.classList.contains("open")){
          m.style.display = "none";
        }
      };
      shell.addEventListener("transitionend", finish, { once:true });
      // fallback
      setTimeout(finish, 260);
      return;
    }

    m.style.display = "none";
    m.setAttribute("aria-hidden","true");
  }
  document.querySelectorAll("[data-close]").forEach(x=>{
    x.addEventListener("click", ()=> closeModal(x.getAttribute("data-close")));
  });
  document.querySelectorAll(".modal").forEach(m=>{
    m.addEventListener("click",(e)=>{ if(e.target===m) closeModal(m.id); });
  });



// ----- CMS pages (contacts/policy/terms/shipping/home) -----
// Public-safe HTML escape helper (used in the storefront scripts).
// (Admin panel has its own helper scoped in the admin module.)
function escapeHtmlPublic(s){
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

async function fetchPage(slug){
  const r = await fetch("/api/pages/" + encodeURIComponent(slug), { headers:{ "Accept":"application/json" } });
  if(r.status === 404) return null;
  if(!r.ok){
    const t = await r.text().catch(()=> "");
    throw new Error(t || ("HTTP " + r.status));
  }
  return await r.json();
}

async function openPageModal(slug){
  const data = await fetchPage(slug);
  const title = data?.title || "Информация";
  const html = data?.content || "<p class='muted'>Няма съдържание за тази страница.</p>";
  const t = $("pageTitle");
  const b = $("pageBody");
  if(t) t.textContent = title;
  if(b) b.innerHTML = html;
  openModal("pageModal");
}

function bindPageLinks(root=document){
  root.querySelectorAll("[data-page]").forEach(a=>{
    if(a.__pageBound) return;
    a.__pageBound = true;
    a.addEventListener("click", async (e)=>{
      e.preventDefault();
      const slug = a.getAttribute("data-page");
      try{ await openPageModal(slug); }catch(err){ alert("Грешка: " + (err.message||err)); }
    });
  });
}

bindPageLinks();

async function loadFooterExtraPages(){
  const host = $("footExtraPages");
  if(!host) return;
  try{
    const r = await fetch("/api/pages", { headers:{ "Accept":"application/json" } });
    if(!r.ok) return;
    const list = await r.json();
    const reserved = new Set(["contacts","policy","terms","shipping","home"]);
    const extra = (Array.isArray(list) ? list : []).filter(p=>{
      const s = String(p?.slug || "").toLowerCase();
      return s && !reserved.has(s);
    });
    // Always render the section header so it's obvious where new pages will appear.
    if(extra.length === 0){
      host.innerHTML = `<div class="muted" style="margin-bottom:6px">Още</div><div class="muted" style="font-size:12px">Няма добавени допълнителни страници.</div>`;
      return;
    }
    host.innerHTML = `<div class="muted" style="margin-bottom:6px">Още</div>` + extra.map(p=>{
      const s = String(p.slug||"");
      const t = String(p.title||p.slug||"");
      return `<a href="#" data-page="${escapeHtmlPublic(s)}">${escapeHtmlPublic(t)}</a>`;
    }).join("");
    bindPageLinks(host);
  }catch(_e){}
}

// Expose for admin panel to refresh after save.
window.loadFooterExtraPages = loadFooterExtraPages;

loadFooterExtraPages();


(async ()=>{
  try{
    const p = await fetchPage("home");
    const host = $("homeCms");
    if(host && p && p.content){
      host.innerHTML = p.content;
    }
  }catch(_e){}
})();

  // ----- Auth (JWT in localStorage) -----
  // NOTE: Older versions used a different key ("auth_token").
  // We keep compatibility so admin actions never fail with "unauthorized"
  // just because the token is stored under the old key.
  const TOKEN_KEY = "auth_token_v1";
  const TOKEN_KEY_OLD = "auth_token";

  function getToken(){
    return localStorage.getItem(TOKEN_KEY)
      || localStorage.getItem(TOKEN_KEY_OLD)
      || localStorage.getItem("token")
      || localStorage.getItem("jwt")
      || localStorage.getItem("access_token")
      || "";
  }
  function setToken(t){
    if(t){
      localStorage.setItem(TOKEN_KEY, t);
      localStorage.setItem(TOKEN_KEY_OLD, t); // keep in sync for older code paths
    }else{
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY_OLD);
    }
  }

  // Expose auth helpers globally so the embedded admin panel (separate IIFE)
  // can reuse token logic. This fixes "няма токън" in admin actions.
  window.getToken = getToken;
  window.setToken = setToken;
  function decodeJwtPayload(token){
    try{
      const parts = token.split(".");
      if(parts.length<2) return null;
      const b64 = parts[1].replace(/-/g,'+').replace(/_/g,'/');
      const json = decodeURIComponent(atob(b64).split("").map(c=>"%"+("00"+c.charCodeAt(0).toString(16)).slice(-2)).join(""));
      return JSON.parse(json);
    }catch{ return null; }
  }
  function updateUserBadge(){
    const badge = $("userBadge");
    const btnLogout = $("btnLogout");
    const token = getToken();
    if(!badge) return;
    if(!token){
      badge.innerHTML = '<span class="dot"></span> Гост';
      if(btnLogout) btnLogout.style.display = "none";
      return;
    }
    const p = decodeJwtPayload(token) || {};
    const email = p.email || "Потребител";
    const role = p.role || "user";
    badge.innerHTML = `<span class="dot"></span> ${role==="admin" ? "Админ" : "Профил"}: ${email}`;
    if(btnLogout) btnLogout.style.display = "";
  }

  async function authRequest(path, body){
    const r = await fetch(path, {
      credentials: "include",
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(()=>null);
    // If an admin call fails, open the admin login gate (if present).
    if((r.status===401||r.status===403) && String(path).startsWith("/api/admin/")){
      try{ showAdmGate("Влез първо като админ."); }catch(_e){}
    }
    if(!r.ok) throw new Error((data && data.error) ? data.error : ("HTTP "+r.status));
    return data;
  }

  // Expose for admin panel (login inside admin modal uses this).
  window.authRequest = authRequest;
  window.updateUserBadge = updateUserBadge;

  // Also expose authRequest + badge updater for the admin panel.
  window.authRequest = authRequest;
  window.updateUserBadge = updateUserBadge;

  function wireLoginModal(){
    const btnAccount = $("btnAccount");
    const btnLogin = $("btnLogin");
    const btnRegister = $("btnRegister");
    const btnLogout = $("btnLogout");
    if(btnAccount) btnAccount.addEventListener("click", ()=>{
      // If logged in -> go to account panel; otherwise open login.
      if(getToken()) {
        window.location.href = "/account.html";
      } else {
        openModal("loginModal");
      }
    });

    if(btnLogin) btnLogin.addEventListener("click", async ()=>{
      try{
        const email = ($("email").value||"").trim();
        const password = ($("pass").value||"").trim();
        const d = await authRequest("/api/auth/login", { email, password });
        setToken(d.token || "");
        updateUserBadge();
        closeModal("loginModal");
        showToast("Успешен вход.", "success", "Акаунт");
      }catch(e){ showToast(e.message, "error"); }
    });

    if(btnRegister) btnRegister.addEventListener("click", async ()=>{
      try{
        const email = ($("email").value||"").trim();
        const password = ($("pass").value||"").trim();
        const d = await authRequest("/api/auth/register", { email, password });
        setToken(d.token || "");
        updateUserBadge();
        closeModal("loginModal");
        showToast("Успешен вход.", "success", "Акаунт");
      }catch(e){ showToast(e.message, "error"); }
    });

    if(btnLogout) btnLogout.addEventListener("click", ()=>{
      setToken("");
      updateUserBadge();
      showToast("Излязохте от профила.", "info", "Акаунт");
    });

    updateUserBadge();
  }


  // ----- Toasts (pro UX) -----
  const toastHost = document.getElementById("toastHost");
  function showToast(message, type="info", title=""){
    if(!toastHost) return alert(message);
    const t = document.createElement("div");
    const cls = type==="success" ? "is-success" : (type==="error" ? "is-error" : "is-info");
    const ico = type==="success" ? "✓" : (type==="error" ? "!" : "i");
    const ttl = title || (type==="success" ? "Готово" : (type==="error" ? "Грешка" : "Инфо"));
    t.className = "toast " + cls;
    t.innerHTML = `
      <div class="ico">${ico}</div>
      <div class="txt">
        <div class="title">${ttl}</div>
        <div class="msg"></div>
      </div>
      <button class="x" aria-label="Затвори">✕</button>
    `;
    t.querySelector(".msg").textContent = String(message||"");
    t.querySelector(".x").onclick = ()=> t.remove();
    toastHost.appendChild(t);
    // auto dismiss
    const ms = type==="error" ? 5200 : 3400;
    setTimeout(()=>{ if(t.isConnected) t.remove(); }, ms);
  }

  // ----- Cart (localStorage) -----
  function readCart(){
    try { return JSON.parse(localStorage.getItem("cart_v1")||"[]"); } catch { return []; }
  }
  function writeCart(items){
    localStorage.setItem("cart_v1", JSON.stringify(items));
    updateCartCount();
  }
  function updateCartCount(){
    const c = readCart().reduce((s,it)=>s + Number(it.qty||0), 0);
    if(elCartCount) elCartCount.textContent = String(c);
  }

  // ----- Free shipping (frontend) -----
  // Loaded from backend (/api/shop-settings). Fallback is handled by backend.
  let FREE_SHIPPING_THRESHOLD_CENTS = 0;

  async function loadShopSettings(){
    try{
      const r = await fetch('/api/shop-settings');
      const d = await r.json().catch(()=>({}));
      const v = Number(d.free_shipping_threshold_cents);
      if(Number.isFinite(v)) FREE_SHIPPING_THRESHOLD_CENTS = Math.max(0, Math.round(v));
    }catch(e){
      // ignore
    }
  }

  function updateFreeShippingUI(subtotalCents){
    const bar = $("freeShipBar");
    const text = $("freeShipText");
    const hint = $("freeShipHintCart");
    const threshold = Number(FREE_SHIPPING_THRESHOLD_CENTS || 0);
    if(!bar || !text || threshold <= 0){
      if(bar) bar.style.display = "none";
      if(hint) hint.textContent = "";
      return;
    }
    bar.style.display = "";
    const left = Math.max(0, threshold - Math.max(0, Number(subtotalCents||0)));
    if(left <= 0){
      text.innerHTML = `🎉 <b>Безплатна доставка</b> активна!`;
      if(hint) hint.textContent = "🎉 Безплатна доставка активна.";
    } else {
      text.innerHTML = `Добави още <b>${fmtLv(left)}</b> за <b>безплатна доставка</b> над ${fmtLv(threshold)}.`;
      if(hint) hint.textContent = `Добави още ${fmtLv(left)} за безплатна доставка.`;
    }
  }

  // ----- Promo code (checkout) -----
  let __appliedPromo = null; // { code, discount_percent, discount_cents, note }

  function getShippingFeeCents(method, subtotalCents){
    const subtotal = Math.max(0, Number(subtotalCents||0));
    if(FREE_SHIPPING_THRESHOLD_CENTS > 0 && subtotal >= FREE_SHIPPING_THRESHOLD_CENTS) return 0;
    return (String(method||'office') === 'address') ? 1000 : 700;
  }

  function currentShippingMethod(){
    const el = $("cMethod");
    return el ? String(el.value || 'office') : 'office';
  }

  function currentPaymentMethod(){
    const el = $("payMethod");
    return el ? String(el.value || 'cod') : 'cod';
  }

  function promoClear(msg){
    __appliedPromo = null;
    const h = $("promoHint");
    if(h) h.textContent = msg || '';
    updateCheckoutSummary();
  }

  async function promoApply(code){
    const c = String(code||'').trim();
    if(!c) return promoClear('');

    const subtotal = readCart().reduce((s,it)=>{
      const p = products.find(x=>x.id===it.product_id);
      const unit = p ? Number(p.price_cents||0) : 0;
      return s + unit * Math.max(1, Number(it.qty||1));
    }, 0);

    try{
      const r = await fetch('/api/promo/validate', {
        method:'POST',
        headers:{ 'Content-Type':'application/json' },
        body: JSON.stringify({ code: c, subtotal_cents: subtotal, payment_method: currentPaymentMethod() })
      });
      const data = await r.json().catch(()=>null);
      if(!r.ok) throw new Error((data && data.error) ? data.error : 'promo_invalid');
      __appliedPromo = {
        code: data.code,
        discount_percent: Number(data.discount_percent||0),
        discount_cents: Number(data.discount_cents||0),
        note: data.note || null
      };
      const h = $("promoHint");
      if(h) h.textContent = `Промокодът е приложен: -${__appliedPromo.discount_percent}%`;
      updateCheckoutSummary();
      return true;
    }catch(e){
      const msg = String(e.message||e);
      if(msg === 'promo_not_supported_for_card'){
        promoClear('Промокодовете важат само при „Наложен платеж“.');
        return false;
      }
      promoClear('Невалиден промокод.');
      return false;
    }
  }

  function updateCheckoutSummary(){
    const items = readCart();
    const subtotal = items.reduce((s,it)=>{
      const p = products.find(x=>x.id===it.product_id);
      const unit = p ? Number(p.price_cents||0) : 0;
      return s + unit * Math.max(1, Number(it.qty||1));
    }, 0);

    const ship = getShippingFeeCents(currentShippingMethod(), subtotal);
    const disc = (__appliedPromo && __appliedPromo.discount_cents) ? Math.max(0, Number(__appliedPromo.discount_cents||0)) : 0;
    const total = Math.max(0, subtotal + ship - disc);

    const shipEl = $("cartShip2");
    if(shipEl) shipEl.textContent = fmtLv(ship);
    const totalEl = $("cartTotal2");
    if(totalEl) totalEl.textContent = fmtLv(total);

    const discRow = $("cartDiscRow2");
    const discEl = $("cartDisc2");
    const discLabel = $("cartDiscLabel2");
    if(discRow && discEl && discLabel){
      if(disc > 0){
        discRow.style.display = '';
        discEl.textContent = '-' + fmtLv(disc);
        const code = (__appliedPromo && __appliedPromo.code) ? String(__appliedPromo.code) : '';
        discLabel.textContent = 'Отстъпка' + (code ? ` (${code})` : '');
      } else {
        discRow.style.display = 'none';
      }
    }
  }
  
  // --- Promo nudge (shows a promo code after 1–2 minutes of scrolling without add/order) ---
  let __promoTimer = null;
  let __promoStarted = false;
  let __currentPromoCode = "RETRO10";
  let __currentPromoProductId = null;

  function promoMarkConverted(){
    try{ sessionStorage.setItem("promo_converted_v1","1"); }catch(_e){}
    if(__promoTimer){ clearTimeout(__promoTimer); __promoTimer = null; }
    if(__spTimer){ try{ clearTimeout(__spTimer); }catch(_e){} try{ clearInterval(__spTimer); }catch(_e){} __spTimer = null; }
    socialProofHide();
  }

  function promoAlreadyHandled(){
    try{
      if(sessionStorage.getItem("promo_shown_v1")==="1") return true;
      if(sessionStorage.getItem("promo_converted_v1")==="1") return true;
    }catch(_e){}
    return false;
  }

  function shouldShowPromo(){
    if(promoAlreadyHandled()) return false;
    try{ if(readCart().length) return false; }catch(_e){}
    return true;
  }

  function wirePromoModal(){
    const btnCopy = $("btnCopyPromo");
    if(btnCopy && !btnCopy.__wired){
      btnCopy.__wired = true;
      btnCopy.addEventListener("click", async ()=>{
        try{
          await navigator.clipboard.writeText(__currentPromoCode);
          try{ sessionStorage.setItem('promo_code_prefill', __currentPromoCode||''); }catch(_e){}
          const pi = $("promoInput");
          if(pi && !pi.value) pi.value = __currentPromoCode || '';
          showToast("Промокодът е копиран.", "success", "Промокод");
        }catch(_e){
          // fallback: select text
          try{
            const el = $("promoCode");
            const range = document.createRange();
            range.selectNodeContents(el);
            const sel = window.getSelection();
            sel.removeAllRanges(); sel.addRange(range);
            document.execCommand("copy");
            sel.removeAllRanges();
            try{ sessionStorage.setItem('promo_code_prefill', __currentPromoCode||''); }catch(_e){}
            const pi = $("promoInput");
            if(pi && !pi.value) pi.value = __currentPromoCode || '';
            showToast("Промокодът е копиран.", "success", "Промокод");
          }catch(_e2){
            showToast("Не успях да копирам кода. Маркирай и копирай ръчно.", "info", "Промокод");
          }
        }
      });
    }

    const btnView = $("btnPromoView");
    if(btnView && !btnView.__wired){
      btnView.__wired = true;
      btnView.addEventListener("click", ()=>{
        if(__currentPromoProductId){
          const p = products.find(x=>x.id===__currentPromoProductId);
          if(p) showProduct(p);
        }
        closeModal("promoModal");
      });
    }
  }

  async function showPromoModal(){
    if(!shouldShowPromo()) return;
    try{ sessionStorage.setItem("promo_shown_v1","1"); }catch(_e){}

    // Pick a product to highlight (prefer in-stock)
    let p = null;
    if(Array.isArray(products) && products.length){
      const inStock = products.filter(x=>Number(x.stock_qty ?? 0) > 0);
      const pool = inStock.length ? inStock : products;
      p = pool[Math.floor(Math.random()*pool.length)];
    }
    // Load active promo from server (fallback to default)
    __currentPromoCode = "RETRO10";
    try{
      const r = await fetch('/api/promo/active');
      const d = await r.json().catch(()=>null);
      if(r.ok && d && d.active && d.code){
        __currentPromoCode = String(d.code);
      }
    }catch(_e){}
    __currentPromoProductId = p ? p.id : null;

    if($("promoCode")) $("promoCode").textContent = __currentPromoCode;

    const wrap = $("promoProdWrap");
    const noProd = $("promoActionsNoProd");
    if(p && wrap){
      wrap.style.display = "";
      if(noProd) noProd.style.display = "none";
      const img = (p.images && p.images[0]) ? p.images[0] : (p.image_url || "");
      if($("promoProdImg")){
        $("promoProdImg").src = img || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='84' height='84'%3E%3Crect width='84' height='84' fill='%23f2f2f2'/%3E%3Ctext x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' fill='%23999' font-size='10'%3EНяма снимка%3C/text%3E%3C/svg%3E";
        $("promoProdImg").alt = p.name || "";
      }
      if($("promoProdName")) $("promoProdName").textContent = p.name || "";
      if($("promoProdPrice")) $("promoProdPrice").textContent = "Цена: " + fmtLv(p.price_cents);
    }else{
      if(wrap) wrap.style.display = "none";
      if(noProd) noProd.style.display = "";
    }

    wirePromoModal();
    openModal("promoModal");
  }

  function initPromoNudge(){
    if(__promoStarted) return;
    __promoStarted = true;

    // Start only after the user actually scrolls a bit
    const onScroll = ()=>{
      if(promoAlreadyHandled()) return;
      if(window.scrollY < 80) return;

      window.removeEventListener("scroll", onScroll);
      const delay = 60000 + Math.floor(Math.random()*60000); // 1–2 minutes
      __promoTimer = setTimeout(()=>{ showPromoModal(); }, delay);
    };
    window.addEventListener("scroll", onScroll, { passive:true });
  }

  // --- Social proof (small non-intrusive popup) ---
  let __spTimer = null;
  let __spRunning = false;

  function socialProofHide(){
    const box = $("socialProof");
    if(box) box.style.display = "none";
  }

  function socialProofEligible(){
    // Only if the user hasn't added anything or ordered (same rule as the promo nudge)
    return shouldShowPromo();
  }

  function socialProofPick(){
    const list = (Array.isArray(products) ? products : []).filter(p=>Number(p.stock_qty||0) > 0);
    const pool = list.length ? list : (Array.isArray(products) ? products : []);
    const p = pool.length ? pool[Math.floor(Math.random()*pool.length)] : null;
    const cities = ['София','Пловдив','Варна','Бургас','Русе','Стара Загора','Плевен','Благоевград','Велико Търново','Шумен'];
    const city = cities[Math.floor(Math.random()*cities.length)];
    const minutes = 2 + Math.floor(Math.random()*19); // 2–20
    return { p, city, minutes };
  }

  function socialProofShow(){
    if(!socialProofEligible()) return;
    const box = $("socialProof");
    const msg = $("spMsg");
    const title = $("spTitle");
    if(!box || !msg || !title) return;
    const { p, city, minutes } = socialProofPick();
    if(!p) return;
    title.textContent = 'Покупка';
    msg.textContent = `Клиент от ${city} купи „${p.name}“ преди ${minutes} мин.`;
    box.style.display = "";
    setTimeout(()=>{ socialProofHide(); }, 6500);
  }

  function initSocialProof(){
    if(__spRunning) return;
    __spRunning = true;

    const close = $("spClose");
    if(close && !close.__wired){
      close.__wired = true;
      close.addEventListener('click', socialProofHide);
    }

    const onScroll = ()=>{
      if(!__spRunning) return;
      if(window.scrollY < 80) return;
      window.removeEventListener('scroll', onScroll);
      // First popup after 30–60s; then repeat every 45–90s while eligible
      const first = 30000 + Math.floor(Math.random()*30000);
      const tick = ()=>{
        if(document.hidden) return;
        if(!socialProofEligible()) return;
        socialProofShow();
      };
      __spTimer = setTimeout(()=>{
        tick();
        __spTimer = setInterval(tick, 45000 + Math.floor(Math.random()*45000));
      }, first);
    };
    window.addEventListener('scroll', onScroll, { passive:true });
  }


function addToCart(product, size, qty){
    promoMarkConverted();
    const items = readCart();
    const key = `${product.id}:${size||""}`;
    const found = items.find(x => x.key === key);
    if(found) found.qty += qty;
    else items.push({ key, product_id: product.id, size: size || "", qty });
    const cleaned = items.filter(x=>Number(x.qty||0) > 0);
    writeCart(cleaned);
  }
  function setQty(key, qty){
    const items = readCart();
    const it = items.find(x=>x.key===key);
    if(!it) return;
    it.qty = Math.max(0, Number(qty||0));
    const cleaned = items.filter(x=>Number(x.qty||0) > 0);
    writeCart(cleaned);
  }
  function removeItem(key){
    const items = readCart().filter(x=>x.key!==key);
    writeCart(items);
  }

  // ----- Product modal -----
  function renderPvThumbs(){
    const host = $("pvThumbs");
    if(!host) return;
    if(!pvImages.length){ host.innerHTML = ""; return; }
    host.innerHTML = pvImages.map((src, idx)=>`
      <button class="pvThumb ${idx===pvIndex?'is-active':''}" data-idx="${idx}" type="button" aria-label="Снимка ${idx+1}">
        <img src="${src}" alt="" loading="lazy">
      </button>
    `).join("");

    host.querySelectorAll(".pvThumb").forEach(btn=>{
      btn.addEventListener("click", ()=>{
        const i = Number(btn.getAttribute("data-idx")||0);
        setPvIndex(i);
      });
    });
  }

  function setPvIndex(i){
    if(!pvImages.length) return;
    pvIndex = Math.max(0, Math.min(pvImages.length-1, Number(i||0)));
    $("pvImg").src = pvImages[pvIndex];
    const prev = $("pvPrev");
    const next = $("pvNext");
    if(prev) prev.disabled = pvImages.length<=1;
    if(next) next.disabled = pvImages.length<=1;
    renderPvThumbs();
  }

  function stepPv(dir){
    if(!pvImages.length || pvImages.length<=1) return;
    const n = pvImages.length;
    const nextI = (pvIndex + (dir<0 ? -1 : 1) + n) % n;
    setPvIndex(nextI);
  }

  function showProduct(p){
    currentProduct = p;
    $("pvName").textContent = p.name || "Продукт";
    $("pvCat").textContent = p.category || "";
    $("pvPrice").textContent = fmtLv(p.price_cents);
    const st = Number(p.stock_qty ?? 0);
    $("pvStock").textContent = st > 0 ? ("Наличност: " + st) : "Изчерпан";
    $("pvStock").classList.toggle("danger", st <= 0);

    $("pvShort").textContent = p.short_desc || "";
    $("pvDesc").textContent = p.description || "";
    // Gallery: prefer image_urls; fallback to image_url
    const arr = Array.isArray(p.image_urls) ? p.image_urls : [];
    pvImages = arr.map(x=>String(x||"").trim()).filter(Boolean).slice(0,12);
    if(!pvImages.length && p.image_url) pvImages = [String(p.image_url)];
    if(!pvImages.length) pvImages = ["data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22800%22 height=%22800%22%3E%3Crect width=%22100%25%22 height=%22100%25%22 fill=%22%23f2f2f2%22/%3E%3Ctext x=%2250%25%22 y=%2250%25%22 dominant-baseline=%22middle%22 text-anchor=%22middle%22 fill=%22%23999%22 font-size=%2224%22%3E%D0%9D%D1%8F%D0%BC%D0%B0%20%D1%81%D0%BD%D0%B8%D0%BC%D0%BA%D0%B0%3C/text%3E%3C/svg%3E"]; 
    pvIndex = 0;
    setPvIndex(0);

    const sizes = Array.isArray(p.sizes) && p.sizes.length ? p.sizes : ["S","M","L","XL"];
    const sel = $("pvSize");
    sel.innerHTML = sizes.map(s=>`<option value="${s}">${s}</option>`).join("");
    $("pvQty").value = 1;
    openModal("productModal");
  }

  // ----- Render products -----
  function matches(p){
    const q = (elQ?.value || "").trim().toLowerCase();
    const cat = (elCat?.value || "").trim();
    const hay = ((p.name||"") + " " + (p.category||"") + " " + (p.sku||"")).toLowerCase();
    const okQ = !q || hay.includes(q);
    const okC = !cat || (p.category||"") === cat;
    return okQ && okC;
  }

  function render(){
    if(!elProducts) return;
    const list = products.filter(matches);
    if(elKpi) elKpi.textContent = String(products.length);

    elProducts.innerHTML = list.map(p=>{
      const img = (p.image_url || (Array.isArray(p.image_urls) && p.image_urls[0]) || "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22800%22 height=%22800%22%3E%3Crect width=%22100%25%22 height=%22100%25%22 fill=%22%23f2f2f2%22/%3E%3Ctext x=%2250%25%22 y=%2250%25%22 dominant-baseline=%22middle%22 text-anchor=%22middle%22 fill=%22%23999%22 font-size=%2224%22%3E%D0%9D%D1%8F%D0%BC%D0%B0%20%D1%81%D0%BD%D0%B8%D0%BC%D0%BA%D0%B0%3C/text%3E%3C/svg%3E");
      const secImg = (Array.isArray(p.image_urls) && p.image_urls[1]) ? p.image_urls[1] : "";
      const st = Number(p.stock_qty ?? 0);
      const sizes = Array.isArray(p.sizes) && p.sizes.length ? p.sizes.join(", ") : "";
      const tagsArr = Array.isArray(p.tags) ? p.tags : [];
      const labels = tagsArr.filter(t=>/^(new|novo|sale|promo|top|bestseller)$/i.test(String(t||"").trim())).slice(0,2);
      const labelHtml = labels.map(t=>{
        const key = String(t||"").toLowerCase();
        const cls = (key==="sale" || key==="promo") ? "red" : "blue";
        const txt = (key==="novo") ? "new" : key;
        const pretty = ({new:"NEW",sale:"SALE",promo:"PROMO",top:"TOP",bestseller:"BEST"})[txt] || String(t).toUpperCase();
        return `<span class="cardBadge ${cls}">${pretty}</span>`;
      }).join("");
      return `
        <div class="card productCard" data-id="${p.id}" style="cursor:pointer" tabindex="0" role="button" aria-label="Бърз преглед: ${p.name || 'продукт'}">
          <div class="imgWrap" style="border-radius:18px;overflow:hidden;border:1px solid var(--line);background:#eaf2ff">
            <img class="cardImg primary" src="${img}" alt="" loading="lazy">${secImg ? `<img class="cardImg secondary" src="${secImg}" alt="" loading="lazy">` : ``}
            ${labelHtml ? `<div class="cardBadges">${labelHtml}</div>` : ``}
            <button class="qvBtn" type="button" data-qv="${p.id}">👁️ Бърз преглед</button>
          </div>
          <div style="margin-top:10px" class="row">
            <div class="chip">${p.category || "Други"}</div>
            <div class="badge ${st<=0?'danger':''}">${st>0?('Наличност: '+st):'Изчерпан'}</div>
          </div>
          <h3 style="margin:10px 0 6px">${p.name || ""}</h3>
          <div class="muted">${p.short_desc || ""}</div>
          ${sizes ? `<div class="muted" style="margin-top:8px"><b>Размери:</b> ${sizes}</div>` : ""}
          <div class="row" style="margin-top:12px;align-items:center">
            <div class="price">${fmtLv(p.price_cents)}</div>
            <button class="btn primary" type="button" data-add="${p.id}" ${st<=0?'disabled':''}>Добави</button>
          </div>
        </div>
      `;
    }).join("");

    elProducts.querySelectorAll("[data-id]").forEach(card=>{
      card.addEventListener("click",(e)=>{
        const addBtn = e.target && e.target.getAttribute && e.target.getAttribute("data-add");
        if(addBtn) return;
        const id = Number(card.getAttribute("data-id"));
        const p = products.find(x=>x.id===id);
        if(p) showProduct(p);
      });
    });

elProducts.querySelectorAll("[data-qv]").forEach(btn=>{
  btn.addEventListener("click",(e)=>{
    e.stopPropagation();
    const id = Number(btn.getAttribute("data-qv"));
    const p = products.find(x=>x.id===id);
    if(p) showProduct(p);
  });
});

elProducts.querySelectorAll("[data-id]").forEach(card=>{
  card.addEventListener("keydown",(e)=>{
    if(e.key==="Enter" || e.key===" "){
      e.preventDefault();
      const id = Number(card.getAttribute("data-id"));
      const p = products.find(x=>x.id===id);
      if(p) showProduct(p);
    }
  });
});
    elProducts.querySelectorAll("[data-add]").forEach(btn=>{
      btn.addEventListener("click",(e)=>{
        e.stopPropagation();
        const id = Number(btn.getAttribute("data-add"));
        const p = products.find(x=>x.id===id);
        if(!p) return;
        addToCart(p, "", 1);
        showToast("Добавено в количката.", "success", "Количка");
      });
    });
  }

  // ----- Cart UI -----
  let _checkoutPrefilledOnce = false;

  async function prefillCheckoutFromProfile(){
    // Only attempt once per page-load (we still won't overwrite user edits).
    if(_checkoutPrefilledOnce) return;
    _checkoutPrefilledOnce = true;

    const token = (typeof getToken === 'function') ? getToken() : '';
    if(!token) return;

    const nameEl = $("cName");
    const phoneEl = $("cPhone");
    const emailEl = $("cEmail");
    const addrEl = $("cAddress");
    if(!nameEl || !phoneEl || !emailEl || !addrEl) return;

    try{
      const r = await fetch('/api/me/profile', {
        headers: { 'Accept':'application/json', 'Authorization': 'Bearer ' + token },
        credentials: 'include'
      });
      const p = await r.json().catch(()=>null);
      if(!r.ok || !p) return;

      // Fill only empty fields.
      if(!nameEl.value && p.full_name) nameEl.value = p.full_name;
      if(!phoneEl.value && p.phone) phoneEl.value = p.phone;

      // Email is not stored in profile; try from token payload.
      if(!emailEl.value){
        const payload = (typeof decodeJwtPayload === 'function') ? decodeJwtPayload(token) : null;
        const em = payload && payload.email ? String(payload.email) : '';
        if(em) emailEl.value = em;
      }

      if(!addrEl.value){
        const city = (p.city || '').trim();
        const address = (p.address || '').trim();
        const combined = (city && address) ? (city + ', ' + address) : (city || address);
        if(combined) addrEl.value = combined;
      }
    }catch(_e){
      // non-fatal
    }
  }

  function renderCart(){
    const host = $("cartItems");
    const subtotalEl = $("cartSubtotal");
    const items = readCart();
    if(!host) return;

    if(!items.length){
      host.innerHTML = `<div class="muted">Количката е празна.</div>`;
      if(subtotalEl) subtotalEl.textContent = fmtLv(0);
      updateFreeShippingUI(0);
      return;
    }

    let subtotal = 0;
    host.innerHTML = items.map(it=>{
      const p = products.find(x=>x.id===it.product_id);
      const name = p ? p.name : ("#"+it.product_id);
      const unit = p ? Number(p.price_cents||0) : 0;
      const qty = Number(it.qty||1);
      subtotal += unit * qty;
      const img = p?.image_url || "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22800%22 height=%22800%22%3E%3Crect width=%22100%25%22 height=%22100%25%22 fill=%22%23f2f2f2%22/%3E%3Ctext x=%2250%25%22 y=%2250%25%22 dominant-baseline=%22middle%22 text-anchor=%22middle%22 fill=%22%23999%22 font-size=%2224%22%3E%D0%9D%D1%8F%D0%BC%D0%B0%20%D1%81%D0%BD%D0%B8%D0%BC%D0%BA%D0%B0%3C/text%3E%3C/svg%3E";
      const key = it.key;
      return `
        <div class="card cartItem" style="margin-bottom:10px">
          <img class="cartThumb" src="${img}" alt="">
          <div class="cartInfo">
            <div class="cartName">${name}</div>
            <div class="cartMeta">${it.size ? ("Размер: "+it.size+" • ") : ""}ID: ${it.product_id}</div>
            <div class="cartMeta">Ед. цена: ${fmtLv(unit)}</div>

            <div class="cartControls">
              <div class="qtyGroup" aria-label="Количество">
                <button class="btn secondary qtyBtn" type="button" data-dec="${key}" aria-label="Намали">−</button>
                <input class="input cartQty" type="number" min="1" step="1" inputmode="numeric" value="${qty}" data-qty="${key}" aria-label="Количество">
                <button class="btn secondary qtyBtn" type="button" data-inc="${key}" aria-label="Увеличи">+</button>
              </div>
              <button class="btn secondary cartRemove" type="button" data-rm="${key}">Премахни</button>
            </div>
          </div>

          <div class="cartSum">
            <div class="price cartLineTotal">${fmtLv(unit * qty)}</div>
            <div class="cartUnitLine">${qty} × ${fmtLv(unit)}</div>
          </div>
        </div>
      `;
    }).join("");

    if(subtotalEl) subtotalEl.textContent = fmtLv(subtotal);
    const subtotal2 = $("cartSubtotal2"); if(subtotal2) subtotal2.textContent = fmtLv(subtotal);

    updateFreeShippingUI(subtotal);

    // Update checkout totals (shipping/discount/total)
    const pi = $("promoInput");
    if(__appliedPromo && pi && pi.value){
      promoApply(pi.value);
    } else {
      updateCheckoutSummary();
    }

    host.querySelectorAll("[data-dec]").forEach(b=>{
      b.addEventListener("click", ()=>{
        const key = b.getAttribute("data-dec");
        const it = readCart().find(x=>x.key===key);
        if(!it) return;
        setQty(key, Number(it.qty||1)-1);
        renderCart();
      });
    });
    host.querySelectorAll("[data-inc]").forEach(b=>{
      b.addEventListener("click", ()=>{
        const key = b.getAttribute("data-inc");
        const it = readCart().find(x=>x.key===key);
        if(!it) return;
        setQty(key, Number(it.qty||1)+1);
        renderCart();
      });
    });
    host.querySelectorAll("[data-rm]").forEach(b=>{
      b.addEventListener("click", ()=>{
        const key = b.getAttribute("data-rm");
        removeItem(key);
        renderCart();
      });
    });
    host.querySelectorAll("[data-qty]").forEach(inp=>{
      inp.addEventListener("change", ()=>{
        const key = inp.getAttribute("data-qty");
        setQty(key, Number(inp.value||1));
        renderCart();
      });
    });
  }

  function setCartStep(step){
    const cartTabBtn = $("cartTabBtn");
    const checkoutTabBtn = $("checkoutTabBtn");
    const cartStep = $("cartStep");
    const checkoutStep = $("checkoutStep");
    if(!cartStep || !checkoutStep) return;
    if(cartTabBtn && checkoutTabBtn){
      cartTabBtn.classList.toggle("is-active", step==="cart");
      checkoutTabBtn.classList.toggle("is-active", step!=="cart");
    }

    if(step === "cart"){
      cartStep.style.display = "";
      checkoutStep.style.display = "none";
    } else {
      cartStep.style.display = "none";
      checkoutStep.style.display = "";
      // Prefill checkout fields from the user's saved profile (if logged in).
      // We only fill empty fields so we never overwrite what the user already typed.
      prefillCheckoutFromProfile();

      // Prefill promo code if user copied it from the promo popup
      try{
        const pc = sessionStorage.getItem('promo_code_prefill') || '';
        const pi = $("promoInput");
        if(pi && pc && !pi.value) pi.value = pc;
      }catch(_e){}
      updateCheckoutSummary();
    }
  }

  async function finishOrder(){
    const items = readCart();
    if(!items.length) return showToast("Количката е празна.", "info", "Количка");
    const name = ($("cName").value||"").trim();
    const phone = ($("cPhone").value||"").trim();
    const email = ($("cEmail").value||"").trim();
    const isCompany = !!($('cIsCompany') && $('cIsCompany').checked);
    const company_name = isCompany ? ($('cCompanyName')?.value || '').trim() : '';
    const company_eik = isCompany ? ($('cCompanyEIK')?.value || '').trim() : '';
    const company_vat = isCompany ? ($('cCompanyVAT')?.value || '').trim() : '';
    const company_address = isCompany ? ($('cCompanyAddress')?.value || '').trim() : '';
    const address = ($("cAddress").value||"").trim();
    const method = ($("cMethod").value||"office");
    const payMethod = ($("payMethod").value||"cod");
    const agree = $("agree") ? $("agree").checked : true;

    // If user typed a promo code but didn't press "Приложи", try applying it automatically.
    const promoRaw = ($("promoInput") ? $("promoInput").value : "").trim();
    if(promoRaw){
      const want = promoRaw.toUpperCase().replace(/\s+/g,'');
      const have = (__appliedPromo && __appliedPromo.code) ? String(__appliedPromo.code) : "";
      if(have !== want){
        const ok = await promoApply(promoRaw);
        if(!ok) return; // show message already set
      }
    }

    if(!agree) return showToast("Трябва да се съгласиш с условията.", "error", "Поръчка");
    if(!name || !phone || !address) return showToast("Попълни задължителните полета (име, телефон, адрес/офис).", "error", "Поръчка");
    if(isCompany){
      if(!company_name || !company_eik || !company_address){
        return showToast("Попълни фирмените данни (Фирма, ЕИК/Булстат, Адрес на фирмата).", "error", "Поръчка");
      }
    }

    const payload = {
      customer: { 
        name, 
        phone, 
        email: email || null,
        company: isCompany ? {
          is_company: true,
          name: company_name,
          eik: company_eik,
          vat: company_vat || null,
          address: company_address
        } : null
      },
      shipping: { address, method },
      payment_method: (payMethod === "card" ? "card" : "cod"),
      promo_code: (__appliedPromo && __appliedPromo.code) ? __appliedPromo.code : null,
      items: items.map(it=>{
        const p = products.find(x=>x.id===it.product_id);
        return {
          product_id: it.product_id,
          product_name: p?.name || ("#"+it.product_id),
          sku: p?.sku || null,
          size: it.size || "",
          qty: Number(it.qty||1),
          unit_price_cents: p?.price_cents || 0
        };
      })
    };

    try{
      const r = await fetch("/api/orders", {
        method:"POST",
        headers:{ "Content-Type":"application/json" },
        body: JSON.stringify(payload)
      });
      const data = await r.json().catch(()=>null);
      if(!r.ok) throw new Error((data && data.error) ? data.error : "order_failed");
      const oid = (data && data.order && data.order.id) ? data.order.id : (data && data.order_id ? data.order_id : "");
      promoMarkConverted();
      writeCart([]);
      setCartStep("cart");
      closeModal("cartModal");
      if(data && data.checkoutUrl){
        window.location.href = data.checkoutUrl;
        return;
      }
      showToast("Поръчката е приета! №" + (oid || ""), "success", "Поръчка");
    }catch(e){
      showToast(e.message, "error", "Поръчка");
    }
  }

  // ----- Wiring -----
  if(elQ) elQ.addEventListener("input", render);
  if(elCat) elCat.addEventListener("change", render);
  if(elReset) elReset.addEventListener("click", ()=>{ if(elQ) elQ.value=""; if(elCat) elCat.value=""; render(); });

  if(btnCart) btnCart.addEventListener("click", ()=>{ renderCart(); setCartStep("cart"); openModal("cartModal"); });

  const btnAddFromView = $("btnAddToCartFromView");
  if(btnAddFromView){
    btnAddFromView.addEventListener("click", ()=>{
      if(!currentProduct) return;
      const qty = Math.max(1, Number($("pvQty").value||1));
      const size = $("pvSize").value || "";
      addToCart(currentProduct, size, qty);
      updateCartCount();
      closeModal("productModal");
      showToast("Добавено в количката.", "success", "Количка");
    });
  }

  const btnSizeGuide = $("btnSizeGuide");
  if(btnSizeGuide){
    btnSizeGuide.addEventListener("click", ()=> openModal("sizeGuideModal"));
  }

  const pvPrev = $("pvPrev");
  const pvNext = $("pvNext");
  if(pvPrev) pvPrev.addEventListener("click", ()=> stepPv(-1));
  if(pvNext) pvNext.addEventListener("click", ()=> stepPv(1));

  // Keyboard navigation inside quick view
  document.addEventListener("keydown", (e)=>{
    const pm = $("productModal");
    if(!pm || pm.getAttribute("aria-hidden")!="false") return;
    if(e.key==="ArrowLeft") stepPv(-1);
    if(e.key==="ArrowRight") stepPv(1);
  });

  const btnGoCheckout = $("btnGoCheckout");
  const cartTabBtn = $("cartTabBtn");
  const checkoutTabBtn = $("checkoutTabBtn");
  if(btnGoCheckout) btnGoCheckout.addEventListener("click", ()=> setCartStep("checkout"));
  if(checkoutTabBtn) checkoutTabBtn.addEventListener("click", ()=> setCartStep("checkout"));
  if(cartTabBtn) cartTabBtn.addEventListener("click", ()=> setCartStep("cart"));

  const btnBack = $("btnBackToCart");
  if(btnBack) btnBack.addEventListener("click", ()=> setCartStep("cart"));
  if(cartTabBtn) cartTabBtn.addEventListener("click", ()=> setCartStep("cart"));

  const btnClear = $("btnClearCart");
  if(btnClear) btnClear.addEventListener("click", ()=>{ writeCart([]); renderCart(); });

  const btnFinish = $("btnFinishOrder");
  if(btnFinish) btnFinish.addEventListener("click", finishOrder);

  const promoBtn = $("promoApplyBtn");
  if(promoBtn) promoBtn.addEventListener('click', async ()=>{
    const val = $("promoInput") ? $("promoInput").value : '';
    await promoApply(val);
  });

  const cm = $("cMethod");
  if(cm) cm.addEventListener('change', ()=>{
    updateCheckoutSummary();
  });
  const pm = $("payMethod");
  if(pm) pm.addEventListener('change', ()=>{
    // Re-validate promo when switching payment method
    const val = $("promoInput") ? $("promoInput").value : '';
    if(val) promoApply(val);
    else updateCheckoutSummary();
  });

  // Company fields toggle (checkout)
  const cIsCompany = $("cIsCompany");
  const cCompanyBox = $("cCompanyBox");
  if(cIsCompany && cCompanyBox){
    const syncCompanyUI = ()=>{
      cCompanyBox.style.display = cIsCompany.checked ? "" : "none";
    };
    cIsCompany.addEventListener('change', syncCompanyUI);
    syncCompanyUI();
  }

  // init
  wireLoginModal();
  await loadShopSettings();
  updateCartCount();
  // skeleton loading
  if(elProducts){
    elProducts.innerHTML = Array.from({length:8}).map(()=>`
      <div class="card">
        <div class="skelImg skeleton"></div>
        <div class="info">
          <div class="row">
            <div class="skelLine skeleton" style="width:42%"></div>
            <div class="skelLine skeleton" style="width:34%"></div>
          </div>
          <div class="skelSpace"></div>
          <div class="skelLine lg skeleton" style="width:78%"></div>
          <div class="skelSpace"></div>
          <div class="skelLine skeleton" style="width:90%"></div>
          <div class="skelSpace"></div>
          <div class="skelLine skeleton" style="width:64%"></div>
        </div>
      </div>
    `).join("");
  }
  fetch("/api/products").then(r=>r.json()).then(list=>{
    products = Array.isArray(list) ? list : [];
    refreshCategoryUI();
    render();
    initPromoNudge();
    initSocialProof();
  }).catch(()=>{
    if(elProducts) elProducts.innerHTML = `<div class="muted">Грешка при зареждане на продукти.</div>`;
  });
})();

;

    (function(){
      try{
        fetch('/api/version?_t=' + Date.now(), {cache:'no-store'})
          .then(r => r.ok ? r.json() : null)
          .then(j => {
            if(j && j.version){
              var el = document.getElementById('appVersionBadge');
              if(el) el.textContent = j.version;
            }
          })
          .catch(function(){});
      }catch(_e){}
    })();
  
;

// DOM helper (admin panel uses it in multiple sections). Framework-free (no jQuery).
const $ = (id)=>document.getElementById(id);

	// HTML escaping helper (used by admin tables such as Promo codes).
	// This is *not* jQuery "$"; it's a small utility to avoid XSS when rendering text into innerHTML.
	function escapeHtml(s){
	  return String(s ?? "").replace(/[&<>"']/g, c => ({
	    '&': '&amp;',
	    '<': '&lt;',
	    '>': '&gt;',
	    '"': '&quot;',
	    "'": '&#39;'
	  })[c]);
	}

let lang="bg";
async function loadLang(l){
 const r=await fetch("/i18n/"+l+".json");
 const t=await r.json();
 document.title=t.title;
}
document.getElementById("langSwitch").onchange=e=>{
 lang=e.target.value;
 loadLang(lang);
};
loadLang(lang);

  // --- Company settings (admin) ---
  // Use the same api() helper the rest of the admin panel uses.
  // Some builds may not expose ensureAdmin() globally (depending on script order).
  // Keep this tab resilient by using a safe wrapper.
  function showAdminGateSafe(msg){
    try{
      if (typeof window.showAdmGate === "function") return window.showAdmGate(msg);
      if (typeof window.showAdminGate === "function") return window.showAdminGate(msg);
    }catch(_e){}
    alert(msg || "Влез първо като админ.");
  }

  async function ensureAdminSafe(){
    // If already verified in this session, do NOT ask again.
    try{ if (window.__admin_ok) return true; }catch(_e){}

    // Re-check via the existing ensureAdmin() (it already uses /api/auth/me and only
    // shows the login gate if the session/token is actually missing).
    if (typeof window.ensureAdmin === "function") {
      try { return !!(await window.ensureAdmin()); } catch(_e) { return false; }
    }

    // Last resort: direct check.
    try{
      const me = await (window.api ? window.api("/api/auth/me") : fetch("/api/auth/me", {credentials:"include"}).then(r=>r.json()));
      const u = me && me.user;
      if(u && u.role === "admin"){ window.__admin_ok = true; try{ window.hideAdmGate && window.hideAdmGate(); }catch(_e){}; return true; }
      return false;
    }catch(_e){
      return false;
    }
  }

  async function loadCompanySettings(){
    try{
      if(!(await ensureAdminSafe())) { showAdminGateSafe("Влез първо като админ."); return; }
      const cs = await (window.api ? window.api("/api/admin/company-settings") : fetch("/api/admin/company-settings", {credentials:"include"}).then(r=>r.json()));
      $("c_company_name").value = cs.company_name || "";
      $("c_bulstat").value = cs.bulstat || "";
      $("c_vat_number").value = cs.vat_number || "";
      $("c_address").value = cs.address || "";
      $("c_city").value = cs.city || "";
      $("c_country").value = cs.country || "България";
      $("c_email").value = cs.email || "";
      $("c_phone").value = cs.phone || "";
      $("c_bank_name").value = cs.bank_name || "";
      $("c_iban").value = cs.iban || "";
      if($("c_free_ship_lv")){
        const v = Number(cs.free_shipping_threshold_cents);
        $("c_free_ship_lv").value = Number.isFinite(v) ? Math.round(v/100) : "";
      }

      // Logo preview (optional)
      try{
        const img = $("c_logo_preview");
        const rm = $("c_logo_removeBtn");
        if (img) {
          if (cs.logo_url) {
            img.src = cs.logo_url + (cs.logo_url.includes('?') ? '&' : '?') + '_t=' + Date.now();
            img.style.display = 'inline-block';
            if (rm) rm.disabled = false;
          } else {
            img.removeAttribute('src');
            img.style.display = 'none';
            if (rm) rm.disabled = true;
          }
        }
      }catch(_e){}
    }catch(e){
      try{ showToast("Грешка при зареждане на фирмени данни: " + (e.message||e), "error", "Фирмени данни"); }catch(_e){}
      alert("Грешка при зареждане на фирмени данни: " + (e.message||e));
    }
  }

  async function uploadCompanyLogo(){
    try{
      if(!(await ensureAdminSafe())) { showAdminGateSafe("Влез първо като админ."); return; }
      const inp = $("c_logo_file");
      if(!inp || !inp.files || !inp.files[0]){ alert("Моля избери файл за лого."); return; }
      const f = inp.files[0];
      const fd = new FormData();
      fd.append('logo', f);
      const r = await (window.api ? window.api('/api/admin/company-logo', { method:'POST', body: fd }) : fetch('/api/admin/company-logo', { method:'POST', credentials:'include', body: fd }).then(x=>x.json()));
      inp.value = '';
      try{ await loadCompanySettings(); }catch(_e){}
      try{ showToast("Логото е качено ✅", "success", "Фирмени данни"); }catch(_e){}
    }catch(e){
      try{ showToast("Грешка при качване на лого: " + (e.message||e), "error", "Фирмени данни"); }catch(_e){}
      alert("Грешка при качване на лого: " + (e.message||e));
    }
  }

  async function removeCompanyLogo(){
    try{
      if(!(await ensureAdminSafe())) { showAdminGateSafe("Влез първо като админ."); return; }
      await (window.api ? window.api('/api/admin/company-logo', { method:'DELETE' }) : fetch('/api/admin/company-logo', { method:'DELETE', credentials:'include' }).then(r=>r.json()));
      try{ await loadCompanySettings(); }catch(_e){}
      try{ showToast("Логото е премахнато ✅", "success", "Фирмени данни"); }catch(_e){}
    }catch(e){
      try{ showToast("Грешка при премахване: " + (e.message||e), "error", "Фирмени данни"); }catch(_e){}
      alert("Грешка при премахване: " + (e.message||e));
    }
  }

  async function saveCompanySettings(){
    try{
      if(!(await ensureAdminSafe())) { showAdminGateSafe("Влез първо като админ."); return; }
      const payload = {
        company_name: $("c_company_name").value.trim(),
        bulstat: $("c_bulstat").value.trim(),
        vat_number: $("c_vat_number").value.trim(),
        address: $("c_address").value.trim(),
        city: $("c_city").value.trim(),
        country: $("c_country").value.trim() || "България",
        email: $("c_email").value.trim(),
        phone: $("c_phone").value.trim(),
        bank_name: $("c_bank_name").value.trim(),
        iban: $("c_iban").value.trim(),
        free_shipping_threshold_lv: $("c_free_ship_lv") ? Number($("c_free_ship_lv").value||0) : 0
      };
      await (window.api ? window.api("/api/admin/company-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }) : fetch("/api/admin/company-settings", {credentials:"include", method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(payload)}).then(r=>{if(!r.ok) return r.json().then(d=>Promise.reject(new Error(d?.error||("HTTP "+r.status)))); return r.json().catch(()=>({}));}));
      // Reload so the user sees persisted values immediately
      try{ await loadCompanySettings(); }catch(_e){}
      // Refresh public settings in this session (banner + cart)
      try{ await loadShopSettings(); }catch(_e){}
      try{
        const items = readCart();
        const subtotal = items.reduce((s,it)=>{
          const p = products.find(x=>x.id===it.product_id);
          return s + (Number(p?.price_cents||0) * Math.max(1,Number(it.qty||1)));
        },0);
        updateFreeShippingUI(subtotal);
      }catch(_e){}
      try{ showToast("Запазено ✅", "success", "Фирмени данни"); }catch(_e){}
      alert("Запазено ✅");
    }catch(e){
      try{ showToast("Грешка при запис: " + (e.message||e), "error", "Фирмени данни"); }catch(_e){}
      alert("Грешка при запис: " + (e.message||e));
    }
  }

  (function wireCompanySettings(){
    const rb = $("c_refreshBtn");
    const sb = $("c_saveBtn");
    if(rb) rb.onclick = ()=> loadCompanySettings();
    if(sb) sb.onclick = ()=> saveCompanySettings();

    const ub = $("c_logo_uploadBtn");
    const delb = $("c_logo_removeBtn");
    if(ub) ub.onclick = ()=> uploadCompanyLogo();
    if(delb) delb.onclick = ()=> removeCompanyLogo();
  })();


  // ----- Promo codes (admin) -----
  let promosCache = [];
  let selectedPromoId = null;

  function dtToLocalInput(v){
    if(!v) return "";
    const d = new Date(v);
    if(!isFinite(d.getTime())) return "";
    const pad = (n)=> String(n).padStart(2,'0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function localInputToIso(v){
    const s = String(v||"").trim();
    if(!s) return null;
    const d = new Date(s);
    if(!isFinite(d.getTime())) return null;
    return d.toISOString();
  }

  function clearPromoForm(){
    selectedPromoId = null;
    $("pr_id").value = "";
    $("pr_code").value = "";
    $("pr_percent").value = "";
    $("pr_active").checked = true;
    $("pr_start").value = "";
    $("pr_end").value = "";
    $("pr_limit").value = "";
    $("pr_note").value = "";
    $("pr_used").value = "0";
    const del = $("pr_deleteBtn");
    if(del) del.disabled = true;
    const t = $("pr_formTitle");
    if(t) t.textContent = "Нов промокод";
  }

  function fillPromoForm(p){
    selectedPromoId = p.id;
    $("pr_id").value = p.id;
    $("pr_code").value = p.code || "";
    $("pr_percent").value = String(p.discount_percent ?? "");
    $("pr_active").checked = !!p.active;
    $("pr_start").value = dtToLocalInput(p.starts_at);
    $("pr_end").value = dtToLocalInput(p.ends_at);
    $("pr_limit").value = (p.usage_limit === null || typeof p.usage_limit === 'undefined') ? "" : String(p.usage_limit);
    $("pr_note").value = p.note || "";
    $("pr_used").value = String(p.used_count || 0);
    const del = $("pr_deleteBtn");
    if(del) del.disabled = false;
    const t = $("pr_formTitle");
    if(t) t.textContent = `Редакция: ${p.code || ('#'+p.id)}`;
  }

  function renderPromoTable(){
    const host = $("pr_table");
    if(!host) return;
    if(!promosCache.length){
      host.innerHTML = `<div style="padding:12px" class="admMuted">Няма промокодове.</div>`;
      return;
    }
    const rows = promosCache.map(p=>{
      const isOn = !!p.active;
      const now = Date.now();
      const st = p.starts_at ? new Date(p.starts_at).getTime() : null;
      const en = p.ends_at ? new Date(p.ends_at).getTime() : null;
      const isLive = isOn && (!st || st <= now) && (!en || en >= now) && (!p.usage_limit || (p.used_count||0) < p.usage_limit);
      const pill = isLive ? 'АКТИВЕН' : (isOn ? 'включен' : 'изключен');
      return `<tr data-id="${p.id}" style="cursor:pointer">
        <td style="padding:10px 12px;font-weight:900">${escapeHtml(p.code||'')}</td>
        <td style="padding:10px 12px;white-space:nowrap">-${Number(p.discount_percent||0)}%</td>
        <td style="padding:10px 12px"><span class="admPill">${pill}</span></td>
        <td style="padding:10px 12px">${p.used_count||0}${p.usage_limit ? (' / '+p.usage_limit) : ''}</td>
        <td style="padding:10px 12px" class="admMuted">${p.note ? escapeHtml(p.note) : ''}</td>
      </tr>`;
    }).join('');

    host.innerHTML = `
      <table style="width:100%;border-collapse:collapse">
        <thead>
          <tr style="background:#f7f8fb;border-bottom:1px solid #eef0f6">
            <th style="text-align:left;padding:10px 12px">Код</th>
            <th style="text-align:left;padding:10px 12px">Отстъпка</th>
            <th style="text-align:left;padding:10px 12px">Статус</th>
            <th style="text-align:left;padding:10px 12px">Ползвания</th>
            <th style="text-align:left;padding:10px 12px">Бележка</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;

    host.querySelectorAll('tr[data-id]').forEach(tr=>{
      tr.addEventListener('click', ()=>{
        const id = Number(tr.getAttribute('data-id'));
        const p = promosCache.find(x=>x.id===id);
        if(p) fillPromoForm(p);
      });
    });
  }

  async function loadPromos(){
    try{
      await ensureAdmin();
      const rows = await api('/api/admin/promo-codes');
      promosCache = Array.isArray(rows) ? rows : [];
      renderPromoTable();
      if(selectedPromoId){
        const p = promosCache.find(x=>x.id===selectedPromoId);
        if(p) fillPromoForm(p);
      }
    }catch(e){
      alert('Грешка при зареждане на промокодове: ' + (e.message||e));
    }
  }

  async function savePromo(){
    try{
      await ensureAdmin();
      const payload = {
        id: selectedPromoId || null,
        code: $("pr_code").value,
        discount_percent: Number($("pr_percent").value||0),
        active: $("pr_active").checked,
        starts_at: localInputToIso($("pr_start").value),
        ends_at: localInputToIso($("pr_end").value),
        usage_limit: $("pr_limit").value === '' ? null : Number($("pr_limit").value),
        note: $("pr_note").value
      };
      if(!String(payload.code||'').trim()) return alert('Въведи код.');
      if(!isFinite(payload.discount_percent)) return alert('Невалидна отстъпка.');
      await api('/api/admin/promo-codes', {
        method:'POST',
        headers:{ 'Content-Type':'application/json' },
        body: JSON.stringify(payload)
      });
      await loadPromos();
      alert('Запазено ✅');
    }catch(e){
      alert('Грешка при запис: ' + (e.message||e));
    }
  }

  async function deletePromo(){
    if(!selectedPromoId) return;
    if(!confirm('Сигурен ли си, че искаш да изтриеш промокода?')) return;
    try{
      await ensureAdmin();
      await api('/api/admin/promo-codes/' + selectedPromoId, { method:'DELETE' });
      clearPromoForm();
      await loadPromos();
    }catch(e){
      alert('Грешка при изтриване: ' + (e.message||e));
    }
  }

  (function wirePromos(){
    const rb = $("pr_refreshBtn");
    const nb = $("pr_newBtn");
    const sb = $("pr_saveBtn");
    const db = $("pr_deleteBtn");
    if(rb) rb.onclick = ()=> loadPromos();
    if(nb) nb.onclick = ()=> clearPromoForm();
    if(sb) sb.onclick = ()=> savePromo();
    if(db) db.onclick = ()=> deletePromo();
  })();

