(() => {
  "use strict";
  const host = document.getElementById("tab-ledger");
  const kw = (ms) => new Date(ms + 10800000).toISOString().slice(0, 10);
  const when = (ms) =>
    ms
      ? new Date(ms).toLocaleString("ar-KW", { timeZone: "Asia/Kuwait" })
      : "غير مسجل";
  const esc = (v) =>
    String(v ?? "غير مسجل").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const kd = (n) =>
    Number.isFinite(n) ? `<bdi>${n.toFixed(3)}</bdi> د.ك` : "غير مثبت";
  const action = {
    create: "إضافة",
    edit: "تعديل",
    delete: "حذف",
    void: "إلغاء",
    restore: "استعادة",
  };
  const label = {
    drivers: "ملف سائق",
    driverPayments: "دفعة",
    revenues: "إيراد",
    expenses: "مصروف",
    archivedDrivers: "أرشيف",
    editHistory: "حدث تدقيق",
    users: "حساب مستخدم",
    appConfig: "إعدادات",
    documentChangeRequests: "طلب وثيقة",
    cars: "سيارة",
    notifications: "إشعار",
    oilChangeHistory: "تغيير زيت",
  };
  const text = (dict, k) => esc(Object.hasOwn(dict, k) ? dict[k] : k);
  const row = (name, value) =>
    `<div class="money-row"><span>${esc(name)}</span><b>${value}</b></div>`;
  const card = (title, content) =>
    `<div class="card"><h3>${esc(title)}</h3>${content}</div>`;
  const grid = (cells) =>
    `<div class="mini-grid">${cells.map(([k, v]) => `<div class="kpi"><div class="lbl">${esc(k)}</div><strong>${v}</strong></div>`).join("")}</div>`;
  const detail = (title, body) =>
    `<details class="lifecycle-group"><summary>${title}</summary><div class="detail-panel">${body}</div></details>`;
  const review = (id) => window.OwnerDesk?.review(id) || "";
  function findings(r) {
    return card(
      "سلامة الحسابات",
      `<p>النتائج للمراجعة فقط. المقارنة تختبر حسبة الإيرادات والمصروفات، مو كل شاشة مفتوحة.</p>` +
        r.summary.checks
          .map((c) => {
            const rows = r.findings.filter((f) => c.code === f.code);
            const tag =
              c.status === "unknown"
                ? "تعذّر التأكد"
                : c.count
                  ? "للمراجعة"
                  : "لا فرق مكتشف";
            const title = `${esc(c.label)} · ${tag}${rows.length ? " (" + rows.length + ")" : ""}`;
            return !rows.length
              ? row(c.label, tag)
              : detail(
                  title,
                  rows
                    .map((f) =>
                      row(
                        f.ref,
                        esc(f.reason) +
                          (f.amount == null ? "" : " · " + kd(f.amount)) +
                          review(
                            JSON.stringify([
                              r.summary.day,
                              c.code,
                              f.ref,
                              f.reason,
                              f.amount,
                            ]),
                          ) +
                          (window.OwnerDesk?.reference(f) || ""),
                      ),
                    )
                    .join(""),
                );
          })
          .join(""),
    );
  }
  function totals(r, saved) {
    const s = r.summary;
    if (!s) return "";
    const f = s.flows;
    return (
      card(
        (saved ? "الإقفال الأصلي الثابت · " : "قراءة حالية غير محفوظة · ") +
          s.day,
        (!s.complete
          ? '<p class="delta-unavailable">الأرقام جزئية: توجد حركات غير قابلة للتصنيف بالتاريخ أو المبلغ.</p>'
          : "") +
          grid([
            ["حساب رامي", kd(s.rami)],
            ["بنك وربة", kd(s.warba)],
            ["رصيد الرواتب", kd(s.salary)],
            ["إجمالي الديون", kd(s.total)],
            ["الإيراد اليومي", kd(f.income)],
            ["تحصيل مستحقات", kd(f.receivableSettlement)],
            ["المستلم", kd(f.received)],
            ["المصروف", kd(f.spent)],
            ["عقود منتهية / بعقد", s.ended + " / " + s.contracts],
            ...(saved
              ? [
                  ["تعديلات مسجلة", s.edits],
                  ["إلغاء أو حذف مسجل", s.voids],
                  ["أحداث التدقيق", s.historyCount],
                  ["مبالغ الإلغاء المعروفة", kd(s.voidAmounts.amount)],
                  ["إلغاءات بلا مبلغ مسجل", s.voidAmounts.unknown],
                  [
                    "قيم السجلات المعدلة قبل التغيير",
                    kd(s.editedAmounts.amount),
                  ],
                  ["تعديلات بلا مبلغ مثبت", s.editedAmounts.unknown],
                ]
              : []),
          ]) +
          `<p class="small-muted">الأرصدة تراكمية. حركات مرتبطة بالأرشيف: ${s.archivedMovements}. نقص مرجع التدقيق لا يثبت وجود خطأ مالي. حركة اليوم بتاريخ الاستحقاق، وعدد العمليات بحسب وقت التسجيل بالكويت.</p>` +
          detail(
            "عقود وديون السائقين · " + r.drivers.length,
            r.drivers
              .map((x) =>
                detail(
                  `${esc(x.id)} · ${esc(x.state)} · ${kd(x.total)}`,
                  row("العقد", esc(x.term)) +
                    row("الفترة", esc(x.start) + " — " + esc(x.end)) +
                    row("الأجرة", kd(x.rate)) +
                    row("الإيجار المتأخر", kd(x.rent)) +
                    row("القديم", kd(x.old)) +
                    row("مخالفات", kd(x.violations)) +
                    row("الإقامة", kd(x.residency)) +
                    row("السلف", kd(x.advance)) +
                    row("رصيد للسائق", kd(x.credit)) +
                    x.terms
                      .map((t) =>
                        row(
                          t.id || "فترة",
                          esc(t.start) +
                            " — " +
                            esc(t.end) +
                            " · " +
                            kd(t.rate),
                        ),
                      )
                      .join(""),
                ),
              )
              .join(""),
          ),
      ) + findings(r)
    );
  }
  function eventHtml(e) {
    const links = e.audit ? [{ ...e.audit, historyId: e.id }] : e.links;
    const meta = links
      .map(
        (a) =>
          row("العملية المسجلة", esc(a.action)) +
          row("الاسم المسجل", esc(a.actor || a.claimedUid)) +
          row("الصفحة", esc(a.source)) +
          row("السبب", esc(a.reason)) +
          row("مرجع السجل", esc(a.historyId)) +
          row("مرجع الربط", esc(a.correlationId)) +
          row("العقد", esc(a.contractId)),
      )
      .join("");
    const evidence = e.impacts
      .map((v) =>
        v.unknown
          ? row(v.driverId, "تعذر إثبات الدين وقت الحفظ")
          : row(
              "دين " + v.driverId + " قبل",
              v.before ? kd(v.before.total) : "لا يوجد ملف سابق",
            ) +
            row("بعد", v.after ? kd(v.after.total) : "لم يعد الملف نشطاً") +
            row("فرق الدين للعملية كاملة", kd(v.delta)),
      )
      .join("");
    const amount =
      e.before?.amount != null || e.after?.amount != null
        ? row(
            "المبلغ قبل",
            e.before ? kd(e.before.amount) : "لا يوجد سجل سابق",
          ) +
          row("المبلغ بعد", e.after ? kd(e.after.amount) : "حُذف السجل") +
          row("تغيير قيمة المبلغ", kd(e.amountDelta)) +
          row("فرق المبلغ الساري", kd(e.activeAmountDelta))
        : "";
    return detail(
      `${text(action, e.action)} ${text(label, e.collection)} · ${esc(e.id)} · ${esc(when(e.at))}`,
      (e.lateDays.length
        ? row("حركة تخص يوماً سابقاً", esc(e.lateDays.join("، ")))
        : "") +
        row("السائق", esc(e.driverIds.join("، ") || null)) +
        row(
          "استحقاق قبل / بعد",
          esc(e.effectiveBefore) + " / " + esc(e.effectiveAfter),
        ) +
        amount +
        evidence +
        review(JSON.stringify([e.commit, e.collection, e.id])) +
        row(
          "مصدر التنفيذ",
          e.principal ? esc(e.principal) : "هوية الشخص غير مثبتة مستقلاً",
        ) +
        (meta ||
          "<p>لا يوجد سجل مطابق بنفس وقت الحفظ حتى الآن. السبب واسم المنفّذ غير مثبتين.</p>") +
        (e.credentialsChanged
          ? "<p>تغيرت بيانات الدخول، دون حفظ قيمتها.</p>"
          : "") +
        detail(
          "تفاصيل القيم المحفوظة",
          `<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify({ قبل: e.before ?? "لا يوجد سجل سابق", بعد: e.after ?? "محذوف", "حقول تغيرت": e.fields, "مرجع الحفظ": e.commit, العقود: e.contractIds }, null, 2))}</pre>`,
        ),
    );
  }
  function savedReport(r) {
    const notice = r.summary
      ? "تم حفظ الإقفال"
      : r.day === kw(Date.now())
        ? "اليوم لم ينتهِ بعد"
        : !r.first || r.day < r.first
          ? "لا يوجد إقفال موثّق لهذه الفترة"
          : "الإقفال غير متوفر؛ راجع سجل المحاولات";
    return (
      card(
        notice,
        row("أول يوم مجدول", esc(r.first)) +
          row("آخر إقفال محفوظ", esc(r.latest)) +
          row(
            "أيام ناقصة",
            esc(r.missing.join("، ") || (r.first ? "لا يوجد" : "غير معروف")),
          ) +
          r.attempts
            .map((a) =>
              row(
                when(a.at),
                a.status === "success"
                  ? "نجح الإقفال"
                  : `تعذر الإقفال · ${esc(a.code)}`,
              ),
            )
            .join(""),
      ) +
      review("close:" + r.day + ":" + !!r.summary) +
      totals(r, true) +
      card(
        "تغييرات سُجّلت بعد هذا اليوم · " + r.corrections.length,
        "الأصل لا يتغير. افتح يوم التنفيذ لعرض الأثر." +
          r.corrections
            .map((c) =>
              row(
                text(label, c.collection) + " · " + c.id,
                `<button class="btn outline" data-date="${esc(c.day)}">${text(action, c.action)} · ${esc(c.day)}</button>${review(JSON.stringify([c.commit, c.collection, c.id]))}`,
              ),
            )
            .join(""),
      ) +
      card(
        "أثر العمليات حسب وقت الحفظ · " + r.events.length,
        `<p>بلا مرجع تدقيق مطابق حتى الآن: ${r.unmatched}. قد تتأخر المطابقة. فرق الدين يُحسب مرة لكل سائق في نفس عملية الحفظ، ولا يُجمع بين بنودها.</p><p>السجل يبدأ عند تفعيل التوثيق. الأحداث السابقة في رقابة المحاسب. لا يشمل تحديثات الموقع الجغرافي أو تغييرات خدمة تسجيل الدخول خارج قاعدة البيانات.</p>` +
          r.events.map(eventHtml).join(""),
      )
    );
  }
  function priorEntry(x) {
    const m = x.meta;
    return detail(
      `${text(action, m.action)} · ${esc(m.recordId || x.id)} · ${esc(when(x.at))}`,
      row("نوع السجل", esc(m.recordType)) +
        row("مرجع العملية", esc(x.id)) +
        row("السائق", esc(m.driverId)) +
        row("الاسم المسجل، غير مثبت مستقلاً", esc(m.actor || m.claimedUid)) +
        row("السبب", esc(m.reason)) +
        row("المصدر", esc(m.source)) +
        row(
          "تاريخ الحركة قبل / بعد",
          esc(x.effectiveBefore) + " / " + esc(x.effectiveAfter),
        ) +
        (x.a != null || x.b != null
          ? row("المبلغ قبل", x.add ? "لا يوجد سجل سابق" : kd(x.a)) +
            row("المبلغ بعد", x.del && !x.after ? "حُذف السجل" : kd(x.b)) +
            row("تغير المبلغ", kd(x.amountDelta))
          : "") +
        (x.preview
          ? row(
              "معاينة الدين التي سجلتها الصفحة، ليست إقفالاً",
              kd(x.preview.a) + " ← " + kd(x.preview.b),
            ) + row("فرق المعاينة", kd(x.preview.delta))
          : row("فرق الدين وقت الحفظ", "غير مثبت")) +
        detail(
          "الحقول المتوفرة فقط",
          `<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify({ قبل: x.add ? "لا يوجد سجل سابق" : (x.before ?? "غير مسجل"), بعد: x.after ?? "غير مسجل", حقول: x.changed }, null, 2))}</pre>`,
        ),
    );
  }
  async function prior(day) {
    const docs = await firebase
      .firestore()
      .collection("editHistory")
      .get({ source: "server" });
    const all = docs.docs.map((d) =>
      window.ownerHistoryEntry({ ...d.data(), id: d.id }),
    );
    const entries = all
      .filter((x) => x.day === day)
      .sort((a, b) => b.at - a.at);
    const additions = entries.filter((x) => x.add),
      changes = entries.filter((x) => !x.add);
    return card(
      "سجل الموقع · " + day,
      `<p>هذه الحقول كما سجّلتها الصفحات، وليست لقطة إقفال أو إثباتاً مستقلاً للهوية. بدون وقت صالح في كامل السجل: ${all.filter((x) => !x.day).length}.</p>` +
        detail(
          "كل الإضافات · " + additions.length,
          additions.map(priorEntry).join(""),
        ) +
        `<h3>التغييرات · ${changes.length}</h3>` +
        changes.map(priorEntry).join(""),
    );
  }
  async function readDay(selected) {
    const user = owner();
    if (!user) throw Error("owner");
    const response = await fetch(
      "https://us-central1-taxi-management-system-d8210.cloudfunctions.net/ownerLedger",
      {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + (await user.getIdToken()),
        },
        body: JSON.stringify({ data: { day: selected } }),
      },
    );
    if (!response.ok) throw Error("unavailable");
    const { result: report } = await response.json();
    if (report.day !== selected) throw Error("date");
    if (owner() !== user) throw Error("owner");
    return report;
  }
  let request = 0,
    timer;
  const owner = () =>
    firebase.auth().currentUser?.email === OWNER_EMAIL
      ? firebase.auth().currentUser
      : null;
  async function load(live = false) {
    const user = owner(),
      n = ++request;
    clearTimeout(timer);
    if (!user) return;
    const result = host.querySelector("[data-output]"),
      input = host.querySelector("input");
    const selected = input.value;
    if (!selected) return;
    result.textContent = "جاري القراءة…";
    try {
      let html;
      if (live === "prior") {
        html = await prior(selected);
      } else if (live) {
        const names = [
          "drivers",
          "archivedDrivers",
          "expenses",
          "revenues",
          "driverPayments",
          "editHistory",
        ];
        const data = await Promise.all(
          names.map(async (k) => [
            k,
            (
              await firebase.firestore().collection(k).get({ source: "server" })
            ).docs.map((doc) => ({ ...doc.data(), id: doc.id })),
          ]),
        );
        html =
          "<p>فحص اللحظة فقط، من قراءات متتابعة قد تتغير أثناء الفحص. لا ينشئ إقفالاً ولا يثبت حالة يوم سابق.</p>" +
          totals(window.ownerLiveCheck(Object.fromEntries(data)), false);
      } else {
        const report = await readDay(selected);
        html = savedReport(report);
      }
      if (n === request && owner() === user) {
        result.innerHTML = html;
        result.querySelectorAll("[data-date]").forEach(
          (b) =>
            (b.onclick = () => {
              input.value = b.dataset.date;
              load();
            }),
        );
      }
    } catch {
      if (n === request && owner() === user)
        result.textContent = live
          ? "تعذر إتمام الفحص. لا تعتبر الأرقام مطابقة."
          : "تعذّر تأكيد خدمة الإقفال. قد تكون بانتظار التفعيل أو الاتصال غير متاح. لا توجد لقطة مؤكدة للعرض. تقدر تفحص الوضع الحالي بدون حفظ.";
    }
    if (n === request && owner() === user && live !== true)
      timer = setTimeout(() => {
        if (
          host.classList.contains("active") &&
          !host.querySelector("details[open]")
        )
          load(live);
      }, 120000);
  }
  function open() {
    if (!owner()) return;
    if (!host.children.length) {
      host.innerHTML =
        card(
          "الإقفال والتدقيق · توقيت الكويت",
          `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><label>اليوم <input type="date" value="${kw(Date.now())}" max="${kw(Date.now())}" style="padding:9px;font:inherit"></label><button class="btn" data-prior>سجل الموقع</button><button class="btn outline" data-read>الإقفال والأثر الموثّق</button><button class="btn outline" data-live>فحص الآن بدون حفظ</button></div>`,
        ) + `<div data-output aria-live="polite"></div>`;
      let mode = "prior";
      host.querySelector("[data-prior]").onclick = () => load((mode = "prior"));
      host.querySelector("[data-read]").onclick = () => load((mode = false));
      host.querySelector("input").onchange = () => load(mode);
      host.querySelector("[data-live]").onclick = () => load(true);
    }
    host.querySelector("[data-prior]").click();
  }
  firebase.auth().onAuthStateChanged(() => {
    request++;
    clearTimeout(timer);
    host.replaceChildren();
  });
  window.OwnerLedger = { open };
  Object.assign(window.OwnerLedger, {
    readDay,
    eventHtml,
    priorEntry,
    show(day) {
      host.querySelector("input").value = day;
      host.querySelector("[data-read]").click();
    },
  });
})();
