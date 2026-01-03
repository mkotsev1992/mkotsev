
/* v69: storefront logic (products + product modal + cart with remove + login modal) */
// v101 hotfix: this block uses await (shop settings). It must run inside an async IIFE.
(async function(){
  const $ = (id)=>document.getElementById(id);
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
      // Use the same pricing logic as the cart (includes active category promotions).
      const unit = p ? unitPriceForProduct(p) : 0;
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
            <div class="muted">${it.size ? ("Размер: "+it.size+" • ") : ""}${fmtLv(unit)} / бр.</div>

            <div class="cartControls">
              <button class="btn secondary" type="button" data-dec="${key}">−</button>
              <input class="input cartQty" type="number" min="1" value="${qty}" data-qty="${key}">
              <button class="btn secondary" type="button" data-inc="${key}">+</button>
              <button class="btn secondary" type="button" data-rm="${key}">Махни</button>
            </div>

            <div class="cartPrice price">${fmtLv(unit * qty)}</div>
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
    const address = ($("cAddress").value||"").trim();
    const method = ($("cMethod").value||"office");
    // v163: Only Cash on Delivery is supported (Stripe removed).
    const payMethod = 'cod';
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

    const payload = {
      customer: { name, phone, email: email || null },
      shipping: { address, method },
      payment_method: 'cod',
      promo_code: (__appliedPromo && __appliedPromo.code) ? __appliedPromo.code : null,
      items: items.map(it=>{
        const p = products.find(x=>x.id===it.product_id);
        return {
          product_id: it.product_id,
          product_name: p?.name || ("#"+it.product_id),
          sku: p?.sku || null,
          size: it.size || "",
          qty: Number(it.qty||1),
          unit_price_cents: (p ? unitPriceForProduct(p) : 0)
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
