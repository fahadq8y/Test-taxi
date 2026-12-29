(() => {
  "use strict";
  const panel = document.getElementById("owner-assistant"),
    escape = AuditHistory.escape;
  const owner = () => {
    const u = firebase.auth().currentUser;
    return u?.email === OWNER_EMAIL && !u.isAnonymous ? u : null;
  };
  const prompts = [
    "شنو سوّى رامي اليوم؟",
    "شنو إلغاءات هالشهر؟",
    "وين نزل الدين بدون تحصيل؟",
    "ليش تغيّر دين السائق؟",
    "جم رصيد رامي المتوقع؟",
    "قارن تحصيل اليوم بأمس",
    "شنو صار من آخر مراجعة؟",
  ];
  const time = (ms) =>
    new Date(ms).toLocaleString("ar-KW", { timeZone: "Asia/Kuwait" });
  const labels = {
    balance: "حساب رامي",
    compare: "مقارنة التحصيل",
    drops: "انخفاض بلا تحصيل",
    pending: "منذ آخر مراجعة",
    debt: "تغيّر دين السائق",
    work: "حركة المحاسب",
    cancel: "الإلغاء والحذف",
  };
  let generation = 0,
    controller,
    thread,
    form;
  function draw() {
    panel.innerHTML = `<h3>المساعد المالي <span class="badge" style="background:#e1f2eb">للقراءة فقط</span></h3><p class="hint">اسألني عن الحسابات أو اختَر سؤال. أستخدم أرقام الموقع فقط. ما أغيّر أي سجل ولا أؤكد المراجعة عنك.</p><div style="display:flex;gap:4px;flex-wrap:wrap">${prompts.map((p, i) => `<button type="button" class="btn outline" data-ask="${i}">${p}</button>`).join("")}</div><div role="log" aria-live="polite" style="max-height:55vh;overflow:auto;scroll-margin:16px"></div><form><label>سؤالك<input autocomplete="off" name="question" maxlength="240" placeholder="مثلاً: ليش تغيّر دين يونس هالشهر؟" required></label><button class="btn">اسأل</button><button type="button" class="btn outline" data-clear>مسح المحادثة</button></form><p class="hint">الفترات بتوقيت الكويت. تقدر تحدد تاريخ بصيغة 2026-12-01 أو فترة من يوم إلى ٣١ يوم. المحادثة مؤقتة على هالصفحة.</p>`;
    thread = panel.querySelector("[role=log]");
    form = panel.querySelector("form");
    form.onsubmit = (e) => {
      e.preventDefault();
      const input = form.elements.question,
        q = input.value.trim();
      if (q && !controller) {
        input.value = "";
        ask(q);
      }
    };
    panel.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b || !owner()) return;
      if (b.hasAttribute("data-clear")) {
        reset();
        draw();
        return;
      }
      if (controller || b.dataset.ask == null) return;
      const i = +b.dataset.ask;
      if (i === 3) {
        const el = form.elements.question;
        el.value = "ليش تغيّر دين ";
        el.focus();
        return;
      }
      ask(prompts[i]);
    };
  }
  function reset() {
    generation++;
    controller?.abort();
    controller = null;
    panel.replaceChildren();
    panel.onclick = null;
    thread = form = null;
  }
  const sourceLabel = (r) => {
    switch (r.kind) {
      case "finance":
        return "كشف المالية · " + r.range.join(" — ");
      case "driver":
        return "ملف السائق الحالي · " + r.id;
      case "audit":
        return (r.day || "بلا تاريخ") + " · " + r.id;
      case "close":
        return "إقفال " + r.day + " · " + r.id;
      case "commit":
        return [r.day, r.id, r.text].join(" · ");
      default:
        return "مصدر غير متاح";
    }
  };
  async function openSource(r, box) {
    const u = owner();
    if (!u) return;
    const n = generation;
    try {
      if (r.kind === "driver") {
        if (!Object.hasOwn(gDriverMap, r.id)) throw Error();
        openDriverModal(r.id);
        return;
      }
      if (r.kind === "finance") {
        if (!OwnerDesk.inspect("finance", r.range)) throw Error();
        return;
      }
      if (r.kind === "close") {
        switchTab("ledger");
        OwnerLedger.show(r.day);
        return;
      }
      if (r.kind === "audit") {
        const record = gEditHistory.find((x) => x.id === r.id);
        if (!record) throw Error();
        const summary = AuditHistory.operationSummary(record);
        box.innerHTML =
          `<b>${escape(summary.title)}</b>` +
          AuditHistory.operationBody(record, false);
        return;
      }
      if (r.kind === "commit") {
        box.textContent = "جاري فتح الدليل…";
        const report = await OwnerLedger.readDay(r.day);
        if (n !== generation || u !== owner()) return;
        const events = report.events.filter(
          (x) =>
            x.commit === r.commit && x.impacts.some((v) => v.driverId === r.id),
        );
        if (!events.length) throw Error();
        const html = document.createElement("template");
        html.innerHTML = events.map(OwnerLedger.eventHtml).join("");
        html.content.querySelectorAll("button").forEach((b) => b.remove());
        html.content
          .querySelectorAll("details.lifecycle-group")
          .forEach((d) => (d.open = true));
        box.replaceChildren(html.content);
        return;
      }
      throw Error();
    } catch {
      if (n === generation && owner() === u)
        box.textContent = "تعذر فتح المصدر. حدّث اللوحة أو راجع توفر التوثيق.";
    }
  }
  function answer(box, r, q) {
    if (r.error) {
      box.textContent = r.error;
      for (const x of r.choices || []) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn outline";
        b.textContent = x.name + " · " + x.id;
        b.onclick = () => {
          if (!controller) ask(q, x.id);
        };
        box.append(b);
      }
      return;
    }
    if (!Object.hasOwn(labels, r.kind)) throw Error();
    const dates = r.range
      ? r.range.join(" — ")
      : r.last
        ? "من " + time(r.last)
        : "كل السجل المتاح";
    box.innerHTML = `<b>${labels[r.kind]}</b><p class="hint">${escape(dates)} · الكويت · وقت القراءة ${time(r.at)}</p>${r.lines.map((t) => `<p style="margin:6px 0">${escape(t)}</p>`).join("")}${r.warnings.map((t) => `<p class="hint">${escape(t)}</p>`).join("")}<details><summary>المصادر (${r.refs.length})</summary></details>`;
    const detail = box.querySelector("details");
    for (const ref of r.refs) {
      const b = document.createElement("button"),
        content = document.createElement("div");
      b.type = "button";
      b.className = "btn outline";
      b.style.overflowWrap = "anywhere";
      b.style.maxWidth = "100%";
      b.textContent = sourceLabel(ref);
      b.onclick = () => {
        if (content.childNodes.length) content.replaceChildren();
        else openSource(ref, content);
      };
      detail.append(b, content);
    }
    if (["pending", "work", "cancel"].includes(r.kind)) {
      const b = document.createElement("button");
      b.className = "btn outline";
      b.textContent = "فتح سجل الرقابة";
      b.onclick = () => {
        if (owner() && !OwnerDesk.inspect("control", r.range, r.kind))
          b.textContent = "بانتظار تحديث السجل";
      };
      detail.append(b);
    }
  }
  async function ask(question, driverId) {
    const u = owner();
    if (!u || controller) return;
    const n = generation;
    controller = new AbortController();
    const timer = setTimeout(() => controller?.abort(), 45000);
    const bubble = document.createElement("article");
    bubble.style.cssText =
      "margin:14px 0;padding:14px;background:#f3f7f4;border-radius:12px;overflow-wrap:anywhere";
    bubble.innerHTML = `<p style="color:#086e68;font-weight:bold;margin-bottom:10px">${escape(question)} ${escape(driverId || "")}</p><div>جاري قراءة السجلات…</div>`;
    const box = bubble.querySelector("div");
    thread.append(bubble);
    thread.scrollTop = thread.scrollHeight;
    form.querySelector("button").disabled = true;
    try {
      const token = await u.getIdToken();
      if (n !== generation || u !== owner()) return;
      const response = await fetch(
        "https://us-central1-taxi-management-system-d8210.cloudfunctions.net/ownerAssistant",
        {
          method: "POST",
          signal: controller.signal,
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ data: { question, driverId } }),
        },
      );
      if (!response.ok) throw Error(String(response.status));
      const { result } = await response.json();
      if (n !== generation || owner() !== u) return;
      answer(box, result, question);
    } catch (e) {
      if (n === generation && u === owner())
        box.textContent = ["401", "403"].includes(e.message)
          ? "تعذّر التحقق من حساب المالك."
          : "ما قدرت أقرأ البيانات. تأكد من الاتصال وتفعيل خدمة المساعد. ما عندي نتيجة مؤكدة.";
    } finally {
      clearTimeout(timer);
      if (n === generation) {
        controller = null;
        form.querySelector("button").disabled = false;
        thread.scrollTop =
          bubble.offsetTop - thread.firstElementChild.offsetTop;
      }
    }
  }
  firebase.auth().onAuthStateChanged(() => {
    reset();
    if (owner()) draw();
  });
})();
