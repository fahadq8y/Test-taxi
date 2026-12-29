(() => {
  "use strict";
  const root = document.getElementById("owner-alert-settings"),
    dialog = document.getElementById("ownerNotice"),
    scope = "/owner-dashboard.html",
    key = "owner-device-v1",
    esc = AuditHistory.escape;
  const categories = {
    cancel: "إلغاء أو حذف حركة مالية",
    edit: "تعديل مالي أو استعادة",
    old: "الديون القديمة وتحصيلها",
    transfer: "تحويل بين رامي ووربة",
    diff: "فرق مطابقة محفوظ",
    failed: "فشل الإقفال",
    health: "ملاحظات سلامة الحسابات عند الإقفال",
    daily: "ملخص اليوم السابق",
  };
  const states = {
    sending: "بدأ الإرسال ولم يتأكد بعد",
    ready: "مفعّل",
    accepted: "قبلت خدمة الإرسال آخر إشعار، الاستلام غير مؤكد",
    expired: "انتهى الاشتراك، أعد التفعيل",
    failed: "تعذر الإرسال، تحقق من الإذن وجرّب من جديد",
    retry: "الإرسال متعثر، راجع الحالة لاحقاً",
    stopped: "متوقف",
    replaced: "استُبدل التسجيل",
  };
  const defaults = {
    ...Object.fromEntries(Object.keys(categories).map((k) => [k, true])),
    limit: 50000,
    time: "00:15",
  };
  const owner = () => {
    const u = firebase.auth().currentUser;
    return u?.email === OWNER_EMAIL && !u.isAnonymous ? u : null;
  };
  const valid = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
  const local = () => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const support = () =>
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "Notification" in window &&
    "PushManager" in window;
  const registration = async () => {
    if (!navigator.serviceWorker) return null;
    const r = await navigator.serviceWorker.getRegistration(scope);
    return r && r.scope === new URL(scope, location.origin).href ? r : null;
  };
  async function api(op, args = {}) {
    const u = owner();
    if (!u) throw Error("سجّل دخول المالك أولاً");
    const res = await fetch(
      "https://us-central1-taxi-management-system-d8210.cloudfunctions.net/ownerAlerts",
      {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: "Bearer " + (await u.getIdToken()),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: { op, ...args } }),
      },
    );
    if (!res.ok || u !== owner())
      throw Error(
        res.status === 403
          ? "تعذّر التحقق من حساب المالك"
          : "خدمة التنبيهات غير متاحة",
      );
    const { result } = await res.json();
    if (!result || u !== owner()) throw Error("لم تتأكد الاستجابة");
    return result;
  }
  const button = (op, label, id = "") =>
    `<button type="button" class="btn ${op === "enable" ? "" : "outline"}" data-push="${op}" data-id="${esc(id)}">${label}</button>`;
  let config = null,
    devices = [],
    selected = "",
    busy = false,
    dirty = false;
  function status(t) {
    const box = root.querySelector("[role=status]");
    if (box) box.textContent = t;
  }
  function supportMessage() {
    return !support()
      ? "هذا المتصفح لا يدعم التنبيهات هنا."
      : Notification.permission === "denied"
        ? "الإذن مرفوض. اسمح بالإشعارات من إعدادات الموقع والجهاز."
        : Notification.permission === "granted"
          ? "الإذن مسموح، والتفعيل منفصل لكل جهاز."
          : "لن نطلب الإذن قبل ضغط التفعيل.";
  }
  function draw() {
    const here = devices.find((x) => x.id === local() && x.active),
      target = devices.find((x) => x.id === selected && x.active) || here,
      p = target?.prefs || defaults;
    selected = target?.id || "";
    root.innerHTML = `<h3>تنبيهات التلفون</h3><p>${supportMessage()}</p><p class="hint">افتح الموقع مباشرة باتصال آمن. على آيفون أو آيباد 16.4 فأحدث، أضف لوحة المالك للشاشة الرئيسية وافتحها من أيقونتها. على أندرويد استخدم متصفحاً يدعم التنبيهات. قد يؤخر توفير الطاقة الوصول.</p><p class="hint">شاشة القفل تعرض رسالة عامة فقط، دون أسماء أو مبالغ. لا تنبيه للدفعات العادية.</p><p role="status" aria-live="polite"></p>${button("reload", "تحديث الحالة")}<div id="pushDevices">${devices.map((d) => `<article><b>${esc(d.name)} ${d.id === local() ? "· هذا الجهاز" : ""}</b><p>${esc(states[d.state] || "حالة غير مؤكدة")}</p>${d.active ? button("choose", "إعداداته", d.id) + button("test", "جرّب إشعاراً", d.id) + button("stop", "إيقاف", d.id) : ""}</article>`).join("")}</div><form id="pushPrefs"><h4>${target ? "إعدادات " + esc(target.name) : "اختيارات هذا الجهاز"}</h4><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:6px">${Object.entries(
      categories,
    )
      .map(
        ([k, t]) =>
          `<label style="padding:5px"><input style="display:inline;width:auto;vertical-align:middle;margin:5px" name="${k}" type="checkbox" ${p[k] ? "checked" : ""}> ${t}</label>`,
      )
      .join(
        "",
      )}</div><div class="mini-grid"><label>حد التعديل (د.ك)<input name="limit" type="number" min="0" max="10000000" step="0.001" value="${p.limit / 1000}" required></label><label>وقت الملخص · الكويت<input name="time" type="time" step="300" value="${esc(p.time)}" required></label></div><p class="hint">ننبّه عند بلوغ فرق التعديل الحد، أو قيمة الحركة إذا لم يتغيّر مبلغها. الإلغاء مستقل عن الحد. الملخص بعد منتصف الليل وفق الوقت المحدد بمضاعفات ٥ دقائق.</p>${target ? button("save", "حفظ الاختيارات", target.id) : ""}${support() && Notification.permission !== "denied" && (!target || target === here) ? `<label>اسم هذا الجهاز<input name="device" maxlength="40" value="${esc(here?.name || "تلفوني")}"></label>${button("enable", here ? "تجديد اشتراك هذا الجهاز" : "تفعيل على هذا الجهاز")}` : ""}</form>`;
    root.querySelector("form").oninput = () => (dirty = true);
    root
      .querySelectorAll('[data-push="enable"]')
      .forEach((b) => (b.disabled = !config));
    dirty = false;
  }
  async function refresh(message = "") {
    const u = owner();
    if (!u) return;
    status("جاري التحقق…");
    try {
      const r = await api("list");
      if (u !== owner()) return;
      config = r.publicKey;
      devices = r.devices;
      if (!dirty) draw();
      const here = devices.find((d) => d.active && d.id === local());
      let warning = "";
      if (here && support()) {
        try {
          const reg = await registration();
          if (!(await reg?.pushManager.getSubscription()))
            warning = "اشتراك المتصفح غير موجود. جدّد الاشتراك على هذا الجهاز.";
        } catch {
          warning = "تعذّر التأكد من اشتراك المتصفح.";
        }
      }
      status(
        [
          message,
          warning,
          devices.some((d) => d.active && d.id === local())
            ? ""
            : "التنبيهات غير مفعّلة على هذا الجهاز.",
          !config ? "خدمة الإرسال بانتظار ضبط مفتاح الويب العام." : "",
          dirty ? "بقيت مسودتك، احفظها أو أعد التحميل." : "",
        ].join(" "),
      );
    } catch {
      status(
        "تعذر تأكيد الخدمة. تحقق من الاتصال وتفعيل التنبيهات على الخادم. لم يتأكد أي تغيير.",
      );
    }
  }
  function settings() {
    const f = root.querySelector("form");
    if (!f.reportValidity() || Number(f.elements.time.value.slice(3)) % 5)
      throw Error("settings");
    return {
      ...Object.fromEntries(
        Object.keys(categories).map((k) => [k, f.elements[k].checked]),
      ),
      limit: Math.round(Number(f.elements.limit.value) * 1000),
      time: f.elements.time.value,
    };
  }
  async function enable() {
    const prefs = settings(),
      name = root.querySelector("[name=device]").value.trim();
    if (!config || !support() || !name) throw Error("settings");
    localStorage.setItem("owner-push-check", "1");
    localStorage.removeItem("owner-push-check");
    if ((await Notification.requestPermission()) !== "granted") {
      status("لم تمنح الإذن، لم يتم التفعيل. " + supportMessage());
      return false;
    }
    if (!firebase.messaging) {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src =
          "https://www.gstatic.com/firebasejs/9.22.2/firebase-messaging-compat.js";
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
    if (!(await firebase.messaging.isSupported())) throw Error("unsupported");
    const reg = await navigator.serviceWorker.register("/owner-push-sw.js", {
      scope,
    });
    if (!reg.active)
      await new Promise((resolve, reject) => {
        const w = reg.installing || reg.waiting;
        const timer = setTimeout(() => reject(Error("worker")), 12000);
        w.addEventListener("statechange", () => {
          if (w.state === "activated") {
            clearTimeout(timer);
            resolve();
          }
        });
      });
    const token = await firebase
      .messaging()
      .getToken({ vapidKey: config, serviceWorkerRegistration: reg });
    const r = await api("register", { name, prefs, token, id: local() });
    localStorage.setItem(key, r.id);
    selected = r.id;
    return true;
  }
  async function unregister() {
    const r = await registration();
    if (!r) return;
    const sub = await r.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
    for (const n of await r.getNotifications()) n.close();
    await r.unregister();
  }
  async function stop(id) {
    await api("stop", { id });
    if (id === local()) {
      localStorage.removeItem(key);
      await unregister();
    }
  }
  async function logout() {
    const id = local();
    if (!valid(id)) {
      try {
        await unregister();
      } catch {}
      return;
    }
    try {
      await stop(id);
    } catch {
      try {
        await unregister();
      } catch {}
      alert(
        "لم يتأكد إيقاف التنبيهات على الخادم. أوقف الجهاز من لوحة المالك عند عودة الاتصال.",
      );
    }
  }
  root.onclick = async (e) => {
    const b = e.target.closest("[data-push]");
    if (!b || busy || !owner()) return;
    const { push: op, id } = b.dataset;
    if (
      ["choose", "reload", "stop"].includes(op) &&
      dirty &&
      !confirm("تجاهل التعديلات غير المحفوظة؟")
    )
      return;
    busy = true;
    root.querySelectorAll("input").forEach((el) => (el.readOnly = true));
    try {
      let msg = "";
      status("جاري التنفيذ…");
      if (op === "choose") {
        selected = id;
        draw();
        return;
      }
      if (op === "stop") {
        await stop(id);
        msg = "تم إيقاف الجهاز.";
      }
      if (op === "enable") {
        if (!(await enable())) return;
        msg = "تم التفعيل. اضغط «جرّب إشعاراً» للتحقق.";
      }
      if (op === "test") {
        const r = await api("test", { id });
        msg = r.ok
          ? "قبلت خدمة الإرسال التجربة. تحقّق من التلفون."
          : "لم يتأكد الإرسال. راجع حالة الجهاز.";
      }
      if (op === "save") {
        await api("save", { id, prefs: settings() });
        msg = "تم حفظ الاختيارات.";
      }
      if (op !== "test") dirty = false;
      await refresh(msg);
    } catch (err) {
      status(
        err.message === "settings"
          ? "راجع الاسم والحد ووقت الملخص."
          : err.message === "unsupported"
            ? "هذا المتصفح غير متوافق."
            : "تعذر تأكيد العملية. راجع الاتصال والصلاحيات ثم حدّث الحالة.",
      );
    } finally {
      busy = false;
      root.querySelectorAll("input").forEach((el) => (el.readOnly = false));
    }
  };
  function show(html) {
    dialog.style.cssText =
      "margin:auto;width:min(94vw,640px);max-height:85vh;color:var(--ink);overflow-wrap:anywhere";
    dialog.innerHTML = `<button class="btn outline" data-dismiss>إغلاق</button> ${html}`;
    if (!dialog.open) dialog.showModal();
  }
  async function openNotice() {
    const id = location.hash.match(/^#notice=([a-f0-9]{64})$/)?.[1],
      u = owner();
    if (!id || !u) return;
    try {
      const x = await api("detail", { id });
      if (owner() !== u) return;
      let body = "";
      if (x.kind === "test") body = "وصل إشعار التجربة لهذا الجهاز.";
      else if (x.kind === "diff") {
        const kd = (v) =>
          Number.isSafeInteger(v) ? (v / 1000).toFixed(3) : "غير مثبت";
        body = `<h3>فرق المطابقة</h3>${esc(x.range)}<p>المتوقع ${kd(x.expected)} · الفعلي ${kd(x.actual)} · الفرق <bdi>${kd(x.diff)}</bdi> د.ك</p>`;
      } else {
        const r = await OwnerLedger.readDay(x.day);
        if (owner() !== u) return;
        body = `<h3>${esc(categories[x.kind] || "الحركة المسجلة")} · ${esc(x.day)}</h3>`;
        if (x.kind === "events") {
          const rows = r.events.filter((e) => e.commit === x.commit);
          body +=
            rows.map(OwnerLedger.eventHtml).join("") ||
            "لم يكتمل تحميل الدليل.";
        } else if (x.kind === "failed")
          body += r.summary ? "نجح الإقفال لاحقاً." : "لا يوجد إقفال مؤكد.";
        else if (!r.summary) body += "الإقفال غير متاح. لا توجد أرقام مؤكدة.";
        else if (x.kind === "health")
          body += r.summary.checks
            .filter((c) => c.status !== "ok")
            .map((c) => `<p>${esc(c.label)} · ${c.count}</p>`)
            .join("");
        else {
          const s = r.summary;
          body += `<p>${s.complete ? "" : "الأرقام جزئية · "}المستلم ${s.flows.received.toFixed(3)} · المصروف ${s.flows.spent.toFixed(3)} د.ك</p><p>تعديلات ${s.edits} · إلغاء وحذف ${s.voids}</p>`;
        }
        body += `<button class="btn" data-notice-day="${esc(x.day)}">تفاصيل الإقفال والتدقيق</button>`;
      }
      show(body);
      history.replaceState(null, "", location.pathname + location.search);
    } catch {
      if (owner() === u)
        show(
          "تعذر التحقق من الإشعار أو تحميل الدليل. أعد تحميل الصفحة للمحاولة مجدداً.",
        );
    }
  }
  dialog.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-dismiss")) dialog.close();
    if (b.dataset.noticeDay) {
      dialog.close();
      switchTab("ledger");
      OwnerLedger.show(b.dataset.noticeDay);
    }
  };
  window.OwnerAlerts = { logout };
  window.addEventListener("hashchange", openNotice);
  firebase.auth().onAuthStateChanged(() => {
    if (!owner()) {
      root.replaceChildren();
      dialog.close();
      dialog.replaceChildren();
      devices = [];
      config = null;
      selected = "";
      dirty = false;
      return;
    }
    draw();
    openNotice();
    refresh();
  });
})();
