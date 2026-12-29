(() => {
  "use strict";
  const {
    day,
    move,
    period,
    inside,
    fils,
    statement,
    batches,
    cases,
    reductions,
  } = OwnerDeskCore;
  const $ = (id) => document.getElementById(id),
    esc = AuditHistory.escape,
    now = () => day(Date.now()),
    kd = (n) =>
      Number.isFinite(n)
        ? `<bdi>${(n / 1000).toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}</bdi> د.ك`
        : "غير مثبت",
    time = (n) =>
      n
        ? new Date(n).toLocaleString("ar-KW", { timeZone: "Asia/Kuwait" })
        : "وقت غير مسجل";
  const card = (t, h) =>
      `<section class="card desk"><h3>${t}</h3>${h}</section>`,
    hint = (t) => `<p class="hint">${t}</p>`,
    btn = (t, k, v, style = "outline") =>
      `<button class="btn ${style}" data-${k}="${esc(String(v))}">${t}</button>`,
    go = (t, v) => btn(t, "go", v),
    fold = (t, h, k = t) =>
      `<details data-fold="${esc(k)}"><summary>${t}</summary>${h || hint("لا توجد سجلات")}</details>`;
  const labels = {
    pending: "لم تراجع",
    review: "للمراجعة",
    clarification: "يحتاج توضيح",
    defer: "مؤجل",
    ignore: "متجاهل",
    approved: "تمت المراجعة",
  };
  const nav = {
    home: ["الرئيسية", "M3 10 12 3 21 10V21H15V14H9V21H3Z"],
    finance: ["المالية", "M21 7H3V20H21ZM3 7V5L18 2V7M21 11H15V16H21"],
    drivers: [
      "السائقين والعقود",
      "M15 21V18Q15 14 9 14T3 18V21M13 7A4 4 0 1 1 5 7A4 4 0 1 1 13 7M17 4Q23 7 17 11M18 15Q22 16 21 21",
    ],
    control: ["الرقابة", "M12 2L21 6Q21 18 12 22Q3 18 3 6ZM8 12L11 15 16 9"],
    more: ["المزيد", "M4 6H20M4 12H20M4 18H20"],
  };
  $("deskNav").innerHTML = Object.entries(nav)
    .map(([k, [t, d]]) =>
      btn(
        `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${d}"/></svg>${t}`,
        "go",
        k,
        "dock",
      ),
    )
    .join("");
  let preset = "today",
    range = period(preset),
    ready = false,
    online = false,
    privateOK = false,
    events = [],
    notes = [],
    seen = new Set(),
    reviews = new Map(),
    audit = [],
    groups = [],
    stop = [],
    lastActual = new Map(),
    proof = "",
    generation = 0,
    filters = { view: "changes" },
    saving = false;
  const allowed = () => firebase.auth().currentUser?.email === OWNER_EMAIL;
  const privateStore = () => {
    if (!allowed() || !privateOK) throw Error("تأكد من الاتصال بحساب المالك");
    return firebase.firestore().collection("ownerNotes");
  };
  const review = (id, raw = false) => {
    const key = raw ? id : "desk:" + id;
    return btn(
      esc(labels[reviews.get(key)?.decision] || "مراجعة خاصة"),
      "review",
      key,
    );
  };
  const driver = (id) =>
    id && Object.hasOwn(gDriverMap, id)
      ? btn(esc(gDriverMap[id].name || id) + " · " + esc(id), "driver", id)
      : esc(id || "دون سائق");
  function replace(el, html) {
    const open = new Set(
      [...el.querySelectorAll("details[open]")].map((d) => d.dataset.fold),
    );
    el.innerHTML = html;
    for (const d of el.querySelectorAll("details[data-fold]"))
      if (open.has(d.dataset.fold)) d.open = true;
  }
  function controls() {
    const custom = preset === "custom";
    $("deskRange").innerHTML = `<div class="periods">${Object.entries({
      today: "اليوم",
      yesterday: "أمس",
      week: "الأسبوع",
      month: "الشهر",
      custom: "تحديد",
    })
      .map(([k, t]) => btn(t, "period", k, preset === k ? "chosen" : "outline"))
      .join(
        "",
      )}</div>${custom ? `<form id="deskDates"><label>من <input required type="date" value="${range[0]}" max="${now()}"></label> <label>إلى <input required type="date" value="${range[1]}" max="${now()}"></label><button class="btn">عرض</button></form>` : ""}<p class="hint">${range.join(" — ")} · توقيت الكويت · الحركات والحالات حسب الفترة، وملفات السائقين بحالتها الحالية</p>`;
    if (custom)
      $("deskDates").onsubmit = (e) => {
        e.preventDefault();
        const [a, b] = [...e.target.querySelectorAll("input")].map(
          (i) => i.value,
        );
        if (a > b) return alert("تاريخ البداية بعد النهاية");
        changeRange([a, b]);
      };
  }
  function changeRange(next) {
    range = next;
    proof = "";
    generation++;
    controls();
    render();
  }
  function select(name) {
    if (ready) render();
    const parent =
      {
        ledger: "control",
        monitor: "control",
        weekly: "more",
        monthly: "more",
      }[name] || name;
    for (const b of $("deskNav").children)
      b.setAttribute(
        "aria-current",
        b.dataset.go === parent ? "page" : "false",
      );
    $("deskRange").hidden = !["home", "finance", "control"].includes(name);
    window.scrollTo(0, 0);
  }
  function history() {
    const expenses = gExpenses.filter(
      (x) => x.status !== "voided" && !_ubTransfer(x),
    );
    audit = events
      .map((raw) => {
        const e = AuditHistory.normalize(raw),
          x = ownerHistoryEntry(e);
        x.id = e.id;
        x.meta.recordId = e.recordId || null;
        x.meta.correlationId =
          typeof e.correlationId === "string" ? e.correlationId : null;
        x.original = e;
        x.ids = OwnerAuditCore.driverIds(e, {
          payments: gPayments,
          expenses: gExpenses,
          revenues: gRevenues,
        });
        x.meta.driverId ??= x.ids.length === 1 ? x.ids[0] : null;
        x.actor =
          x.meta.actor || e.actor?.name || x.meta.claimedUid || "غير مسجل";
        x.role = OwnerAuditCore.eventRole(e);
        x.changed = [
          ...new Set([
            ...x.changed,
            ...AuditHistory.comparison(e).map((c) => c.field),
          ]),
        ];
        x.title = AuditHistory.operationSummary(e).title;
        x.decrease = AuditHistory.deltas(e).find(
          (d) => d.kind === "debt" && d.value < 0,
        );
        x.archivedDebt =
          e.archiveData?.totalDebt ?? e.fullSnapshot?.totalDebt ?? e.debtBefore;
        if (
          x.meta.recordType === "expense" &&
          x.b > 0 &&
          !_ubTransfer(x.after || {})
        ) {
          const peers = expenses
            .filter(
              (r) =>
                r.type === x.after?.type &&
                day(r.date) < x.day &&
                r.id !== x.meta.recordId,
            )
            .map((r) => +r.amount)
            .filter(Number.isFinite)
            .sort((a, b) => a - b);
          x.unusual =
            peers.length >= 3 && x.b > 3 * peers[Math.floor(peers.length / 2)];
        }
        return x;
      })
      .sort((a, b) => b.at - a.at);
    groups = cases(audit);
  }
  const evidence = (x) =>
    x.ids.map(driver).join(" ") +
    AuditHistory.operationBody(x.original, true) +
    OwnerLedger.priorEntry(x) +
    (x.day && x.day <= now()
      ? btn("الأثر الموثّق في يوم التسجيل", "evidence-day", x.day)
      : "") +
    review(x.id, true);
  const event = (x) =>
    fold(
      `${esc(x.title)}<small>${esc(x.actor)} · ${time(x.at)}</small>`,
      `<div data-evidence="${esc(x.id)}"></div>`,
      "ev" + x.id,
    );
  const linked = (g) => g.rows.map(event).join("");
  function caseHtml(g) {
    const x = g.rows.at(-1);
    return fold(
      `${esc(x.title)} · ${g.rows.length}<small>${esc([...g.flags].join(" · ") || "سجل العملية")} · ${time(x.at)}</small>`,
      hint(
        "التسلسل حسب مرجع السجل نفسه، من الأقدم. صافي تغيّر المبلغ الساري للسجل وليس الدين: " +
          kd(g.net),
      ) +
        linked(g) +
        (g.links.size
          ? fold(
              "مراجع مترابطة صراحةً",
              [...g.links]
                .map(
                  (h) =>
                    hint("صافي تغيّر مبلغ السجل المرتبط: " + kd(h.net)) +
                    linked(h),
                )
                .join(""),
            )
          : "") +
        (g.possible.size
          ? fold(
              "تشابه خلال ٢٤ ساعة فقط، ليس إثباتاً",
              [...g.possible].map(linked).join(""),
            )
          : "") +
        review("case:" + x.id),
      "case" + g.key,
    );
  }
  const scope = () =>
    hint(
      `سجل الموقع: ${audit.length} عملية، ${audit.filter((x) => !x.day).length} بلا تاريخ. ${online ? "يشمل كل السجل المتاح، وليس ضماناً لتوثيق الماضي." : "التغطية غير مؤكدة، تأكيد المراجعة متوقف."} ${privateOK ? "" : "تعذر تأكيد بياناتك الخاصة."}`,
    );
  function score(x) {
    return (
      (x.del || x.meta.action === "void" || x.decrease || x.amountDelta < 0
        ? 4
        : 0) +
      (/payment|contract|debt|expense|revenue/i.test(x.meta.recordType) ? 2 : 0)
    );
  }
  function summary() {
    const pending = audit
        .filter((x) => !seen.has(x.id))
        .sort((a, b) => score(b) - score(a)),
      changes = pending.filter((x) => !x.add),
      adds = pending.filter((x) => x.add);
    const latest = notes
      .filter((x) => x.kind === "deskSeen")
      .sort((a, b) => b.at?.toMillis() - a.at?.toMillis())[0];
    return card(
      "منذ آخر تأكيد · كل الفترات",
      `<div class="lead"><strong>${pending.length}</strong> عملية جديدة ${latest ? " · " + time(latest.at?.toMillis()) : " · لم تؤكد بعد"}</div>` +
        scope() +
        fold(
          `التغييرات (${changes.length})`,
          changes.map(event).join(""),
          "changes",
        ) +
        fold(`الإضافات (${adds.length})`, adds.map(event).join(""), "adds") +
        (pending.length && online && privateOK
          ? btn(
              "تأكيد مراجعة هذه العمليات فقط",
              "confirm",
              pending.length,
              "primary",
            )
          : "") +
        hint("التأكيد لا يعتمد الحالات ولا يغيّر الحسابات."),
    );
  }
  async function confirmRead() {
    const ids = audit.filter((x) => !seen.has(x.id)).map((x) => x.id);
    if (
      !online ||
      !privateOK ||
      !ids.length ||
      saving ||
      !confirm(
        `تأكيد الاطلاع على ${ids.length} عملية، بما فيها الإضافات؟ لن يشمل أي عملية تصل بعدها.`,
      )
    )
      return;
    saving = true;
    try {
      const coll = privateStore(),
        batch = firebase.firestore().batch(),
        chunks = batches(ids);
      if (chunks.length > 450) throw Error();
      for (const chunk of chunks)
        batch.set(coll.doc(), {
          kind: "deskSeen",
          ids: chunk,
          at: firebase.firestore.FieldValue.serverTimestamp(),
        });
      await batch.commit();
      showToast("تم التأكيد", ids.length + " عملية");
    } catch {
      alert("لم يتأكد الحفظ، راجع حالة الاتصال");
    } finally {
      saving = false;
    }
  }
  function home(s) {
    const alerts = priorityItems(),
      priority = groups
        .filter((g) => g.flags.size && g.rows.some((x) => inside(x.day, range)))
        .sort((a, b) => b.rows.at(-1).at - a.rows.at(-1).at);
    const list = (rows) =>
      rows
        .map((i) =>
          fold(
            esc(i.title + " · " + (i.d.name || i.d.id)),
            hint(esc(i.reason)) +
              driver(i.d.id) +
              review(JSON.stringify([i.d.id, i.title, i.reason, now()])),
          ),
        )
        .join("");
    const track = alerts.filter((i) => i.title.includes("التتبع")),
      financial = alerts.filter((i) => !track.includes(i));
    const radar = [
      ["بلا عقد", (d) => detailed(d).status === "بلا عقد"],
      ...[7, 14, 30].map((n) => [
        "تنتهي خلال " + n + " يوم",
        (d) => {
          const x = detailed(d),
            end = toDate(x.contractEnd);
          return (
            end &&
            !x.contractEnded &&
            end >= new Date() &&
            end - Date.now() <= 86400000 * n
          );
        },
      ]),
      ["منتهية", (d) => detailed(d).contractEnded],
      ["بيانات غير متسقة", (d) => bad.has(d)],
    ];
    const bad = new Set(contractInconsistencies());
    const start = move(now(), -27),
      receipts = gPayments.filter(
        (p) => isIncomingPayment(p) && inside(day(p.date), [start, now()]),
      );
    const left =
      new Date(
        Date.UTC(+now().slice(0, 4), +now().slice(5, 7), 0),
      ).getUTCDate() - Number(now().slice(-2));
    const follow = notes.filter(
      (n) =>
        Object.hasOwn(gDriverMap, n.id) && (n.promisedDate || n.followUpDate),
    );
    replace(
      $("tab-home"),
      `<div class="deskHero">${btn(`صافي التدفق ${s.valid ? "" : "· جزئي"}<strong>${kd(fils(s.cash.net))}</strong>فتح كشف المالية ←`, "go", "finance", "hero")}${btn(`حالات الفترة<strong>${priority.length}</strong>فتح الرقابة ←`, "alerts", "control", "hero")}</div><div class="decision-grid"><div>` +
        summary() +
        card(
          "أولويات المراجعة",
          hint(
            "مؤشرات فقط، مو دليل على خطأ. المصروف غير المعتاد يتجاوز ٣ أمثال وسيط ٣ مصاريف سابقة أو أكثر لنفس النوع.",
          ) +
            fold(
              `حالات مالية وإدارية للفترة · ${priority.length}`,
              priority.map(caseHtml).join(""),
              "priorities",
            ) +
            fold(
              `السداد والعقود الآن · ${financial.length}`,
              list(financial),
              "contracts",
            ) +
            fold(`متابعة التتبع · ${track.length}`, list(track), "track"),
        ) +
        `</div><div>` +
        card(
          "العقود والوعود الآن",
          radar
            .map(([t, f]) => {
              const rows = gDrivers.filter(f);
              return fold(
                t + " · " + rows.length,
                rows.map((d) => driver(d.id)).join(" "),
                t,
              );
            })
            .join("") +
            fold(
              "المتابعات والوعود · " + follow.length,
              follow
                .map(
                  (n) =>
                    `<p>${driver(n.id)} ${esc(n.followUpDate || "")} ${esc(n.promisedDate || "")} ${esc(fulfillment({ ...gDriverMap[n.id], ownerNotes: n }))}</p>`,
                )
                .join(""),
            ),
        ) +
        card(
          "توقع التحصيل لباقي الشهر",
          fold(
            kd(
              Math.round(
                (receipts.reduce((a, p) => a + fils(p.amount), 0) * left) / 28,
              ),
            ),
            hint(
              "متوسط آخر ٢٨ يوماً، بما فيها الأيام بلا تحصيل × " +
                left +
                " أيام متبقية. تقدير وليس رصيداً.",
            ) +
              receipts
                .map((x) =>
                  source({
                    x,
                    date: day(x.date),
                    amount: fils(x.amount),
                    k: "driverPayments",
                  }),
                )
                .join(""),
          ),
        ) +
        card(
          "حالة التتبع",
          fold(
            "كل السائقين · " + gDrivers.length,
            gDrivers
              .map(
                (d) =>
                  `<div class="money-row">${driver(d.id)}<span>${trackingLabel(d)}</span></div>`,
              )
              .join(""),
          ),
        ) +
        `</div></div>`,
    );
  }
  const source = ({ x, date, amount, k, delta }) =>
    fold(
      `${esc(date || "بلا تاريخ")} · ${esc(x.type)} · ${kd(delta || amount)}`,
      `${driver(x.driverId)} ${esc(x.id)} · ${esc(x.description || x.notes || "")} ${esc(x.status || "")} ` +
        audit
          .filter(
            (a) =>
              a.meta.recordId === x.id &&
              {
                driverPayments: "driverPayment",
                expenses: "expense",
                revenues: "revenue",
              }[k] === a.meta.recordType,
          )
          .map(event)
          .join("") +
        review(JSON.stringify([k, x.id, date, x.type, amount])),
      "source" + k + x.id,
    );
  const data = () => ({
    revenues: gRevenues,
    expenses: gExpenses,
    driverPayments: gPayments,
  });
  const totals = (s) =>
    `<div class="totals">${[
      ["الإيراد قبل تحصيل الذمم", "income", []],
      ["المستلم", "received", ["in"]],
      ["المصروف", "spent", ["out", "warba", "salary"]],
      ["الصافي", "net", ["in", "out", "warba", "salary"]],
      ["تحصيل ذمم", "receivableSettlement", []],
    ]
      .map(([t, k, dirs]) =>
        fold(
          t + " · " + kd(fils(s.cash[k])),
          s.active
            .filter((r) =>
              dirs.length
                ? dirs.includes(r.dir)
                : k === "income"
                  ? (r.k === "revenues" && r.dir === "in") ||
                    (r.k === "driverPayments" &&
                      _ubCashParts(r.x).some((a) =>
                        ["operatingRevenue", "salaryIncome"].includes(
                          _ubCashKind({ ...r.x, ...a }),
                        ),
                      ))
                  : r.k === "driverPayments" &&
                    _ubCashParts(r.x).some(
                      (a) =>
                        _ubCashKind({ ...r.x, ...a }) ===
                        "receivableSettlement",
                    ),
            )
            .map(source)
            .join(""),
          k,
        ),
      )
      .join("")}</div>`;
  let current;
  function finance(s) {
    current = s;
    const key = range.join("/"),
      old = lastActual.get(key) || {},
      days = (Date.parse(range[1]) - Date.parse(range[0])) / 86400000 + 1,
      prev = [move(range[0], -days), move(range[0], -1)],
      p = statement(data(), prev, calculateUnifiedBalances);
    const section = (k, t) =>
      fold(
        `${t} (${s.groups[k].length}) · ${k in { opening: 1, in: 1, out: 1, toBank: 1, fromBank: 1 } ? kd(s.sums[k]) : ""}`,
        s.groups[k].map(source).join(""),
        k,
      );
    const daily = new Map();
    for (const r of s.active) {
      if (!daily.has(r.date)) daily.set(r.date, []);
      daily.get(r.date).push(r);
    }
    const log = notes
      .filter((n) => n.kind === "deskBalance" && n.range === key)
      .sort((a, b) => b.at?.toMillis() - a.at?.toMillis());
    const provisional = !s.valid || !ready;
    replace(
      $("tab-finance"),
      `<div class="decision-grid"><div>` +
        card(
          "مطابقة حساب رامي",
          hint(
            "الافتتاح من كل الحركات السابقة المسجلة حالياً. التحويلات تغيّر الحساب، مو الإيرادات والمصروفات.",
          ) +
            Object.entries({
              opening: "الافتتاح",
              in: "داخل",
              out: "خارج",
              toBank: "إلى وربة",
              fromBank: "من وربة",
            })
              .map(([k, t]) => section(k, t))
              .join("") +
            `<p class="lead">المتوقع ${provisional ? "· جزئي" : ""} <strong>${kd(s.expected)}</strong></p>` +
            (provisional
              ? hint(
                  "تعذرت المطابقة مع محرك الرصيد أو توجد بيانات ناقصة. الحفظ متوقف.",
                )
              : "") +
            `<form id="matchForm"><label>الرصيد الفعلي بنهاية الفترة (د.ك)<input required id="actual" type="text" inputmode="decimal" dir="ltr" value="${esc(old.actual || "")}" placeholder="0.000"></label><p id="difference" aria-live="polite"></p><label>ملاحظتك الخاصة<input id="balanceMemo" value="${esc(old.memo || "")}"></label><button class="btn" ${provisional || !privateOK ? "disabled" : ""}>حفظ المطابقة الخاصة</button></form>` +
            hint("الفرق = الفعلي − المتوقع. لا تعديل على الدفاتر.") +
            fold(
              "سجل المطابقة · " + log.length,
              log
                .map((n) =>
                  fold(
                    `${time(n.at?.toMillis())} · الفرق ${kd(n.diff)}`,
                    `المتوقع ${kd(n.expected)} · الفعلي ${kd(n.actual)} · ${esc(n.memo)} ` +
                      review("match:" + n.id),
                  ),
                )
                .join(""),
              "log",
            ),
        ) +
        card(
          "خارج حساب رامي",
          section("warba", "سحب فهد من وربة") +
            section("salary", "سداد من رصيد الرواتب") +
            section("leave", "إجازات غير نقدية") +
            section("void", "ملغى") +
            section("unknown", "ناقص أو غير مصنف"),
        ) +
        "</div><div>" +
        card(
          "تدفق الشركة · بدون تحويلات",
          totals(s) +
            hint(
              "المستلم يشمل تحصيل الذمم. افتح المجموع لعرض السجلات الأصلية.",
            ) +
            fold(
              "مقارنة بالفترة السابقة · " + prev.join(" — "),
              totals(p) +
                hint("تغير الصافي " + kd(fils(s.cash.net) - fils(p.cash.net))),
            ) +
            fold(
              "اتجاه الصافي · أيام الحركة فقط",
              [...daily]
                .sort(([a], [b]) => b.localeCompare(a))
                .map(([date, rows]) =>
                  fold(
                    date +
                      " · " +
                      kd(
                        rows.reduce(
                          (v, r) =>
                            v +
                            (r.dir === "in"
                              ? r.amount
                              : ["salary", "warba", "out"].includes(r.dir)
                                ? -r.amount
                                : 0),
                          0,
                        ),
                      ),
                    rows.map(source).join(""),
                  ),
                )
                .join(""),
            ),
        ) +
        card(
          "انخفاض الدين دون تحصيل",
          hint(
            "نحسب الانخفاض المثبت مرة لكل سائق وعملية حفظ، بعد طرح زيادة التحصيل في نفس العملية. لا يثبت ذلك وجود خطأ. قد تتأخر الأدلة.",
          ) +
            btn("قراءة الأثر الموثّق للفترة", "proof", "1") +
            '<div id="proof">' +
            proof +
            "</div>" +
            fold(
              "إشارات من سجل الموقع · ليست إثباتاً",
              audit
                .filter(
                  (x) =>
                    inside(x.day, range) &&
                    (x.decrease || x.preview?.delta < 0),
                )
                .map(event)
                .join(""),
            ) +
            go("الإقفال والتصحيحات", "ledger"),
        ) +
        "</div></div>",
    );
    const form = $("matchForm");
    form.oninput = () => {
      let value = $("actual")
        .value.trim()
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
        .replace("٫", ".");
      const actual =
        /^-?\d+(\.\d{1,3})?$/.test(value) && Number.isSafeInteger(fils(value))
          ? fils(value)
          : null;
      lastActual.set(key, {
        actual: $("actual").value,
        memo: $("balanceMemo").value,
      });
      $("difference").innerHTML =
        actual === null
          ? "أدخل رقماً حتى ٣ منازل عشرية"
          : provisional
            ? "المطابقة غير متاحة"
            : "الفرق " + kd(actual - s.expected);
      return actual;
    };
    form.oninput();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const actual = form.oninput();
      if (actual === null || provisional || saving || current !== s) return;
      saving = true;
      const draft = lastActual.get(key);
      try {
        await privateStore().add({
          kind: "deskBalance",
          range: key,
          sums: s.sums,
          expected: s.expected,
          actual,
          diff: actual - s.expected,
          memo: draft.memo,
          at: firebase.firestore.FieldValue.serverTimestamp(),
        });
        if (
          lastActual.get(key)?.actual === draft.actual &&
          lastActual.get(key)?.memo === draft.memo
        )
          lastActual.delete(key);
        showToast("حُفظت المطابقة", "لم تتغير الدفاتر");
        render();
      } catch {
        alert("تعذر حفظ المطابقة");
      } finally {
        saving = false;
      }
    };
  }
  async function loadProof() {
    const n = ++generation,
      [a, b] = range,
      results = [],
      missing = [];
    for (let d = a; d <= b; d = move(d, 1)) {
      if (n !== generation || !allowed()) return;
      $("proof").textContent = "جاري قراءة " + d;
      try {
        const r = await OwnerLedger.readDay(d);
        if (n !== generation) return;
        results.push(...r.events);
        if (!r.summary) missing.push(d);
      } catch {
        if (n === generation) {
          proof = hint(
            "القراءة غير مكتملة عند " +
              d +
              "، لا تعتمد نتيجة للفترة. تحقق من تفعيل الخدمة والاتصال.",
          );
          $("proof").innerHTML = proof;
        }
        return;
      }
    }
    const rows = reductions(results);
    proof =
      hint(
        `انخفاض غير مغطى بتحصيل: ${rows.filter((x) => !x.unknown).length} · أثر مجهول: ${rows.filter((x) => x.unknown).length}`,
      ) +
      hint(
        `قراءة ${results.length} سجلاً متاحاً. أيام بلا إقفال مؤكد: ${missing.join("، ") || "لا يوجد"}. نقص الدليل لا يعني عدم وجود انخفاض.`,
      ) +
      rows
        .map((g) =>
          fold(
            `${esc(g.v.driverId)} · ${time(g.rows[0].at)} · ${g.unknown ? "أثر غير مثبت" : kd(g.drop)}`,
            hint(esc(g.reasons.join(" · ")) + " · صافي التحصيل " + kd(g.cash)) +
              g.rows.map(OwnerLedger.eventHtml).join("") +
              review("drop:" + g.key),
          ),
        )
        .join("");
    $("proof").innerHTML = proof;
  }
  function control() {
    const staff = audit.filter(OwnerDeskCore.staff);
    const stats = Object.entries({
      today: "اليوم",
      week: "الأسبوع",
      month: "الشهر",
    })
      .map(([k, t]) => {
        const rows = staff.filter((x) => inside(x.day, period(k)));
        return fold(
          `${t} · ${rows.length} عملية`,
          hint(
            `إضافات ${rows.filter((x) => x.add).length} · إلغاء وحذف ${rows.filter((x) => x.del || x.meta.action === "void").length} · باقي العمليات ${rows.filter((x) => !x.add && !x.del && x.meta.action !== "void").length}`,
          ) + rows.map(event).join(""),
          k,
        );
      })
      .join("");
    const select = (k, t, options) =>
      `<label>${t}<select data-filter="${k}"><option value="">الكل</option>${Object.entries(
        options,
      )
        .map(
          ([v, l]) =>
            `<option value="${esc(v)}" ${filters[k] === v ? "selected" : ""}>${esc(l)}</option>`,
        )
        .join("")}</select></label>`;
    const options = (values) =>
      Object.fromEntries(
        [...new Set(values.filter(Boolean))].map((v) => [
          v,
          AuditHistory.label(v),
        ]),
      );
    replace(
      $("tab-control"),
      card(
        "الرقابة",
        go("الإقفال وفحص السلامة", "ledger") +
          go("السجل المفصّل والمراجعات السابقة", "monitor") +
          scope(),
      ) +
        card(
          "شغل المحاسب · حسب وقت التسجيل",
          hint(
            "بحسب دور المحاسب أو اسم رامي المسجّل، وليس تحققاً مستقلاً من الشخص. السجلات غير المنسوبة متاحة بالبحث.",
          ) + stats,
        ) +
        card(
          "الحالات المرتبطة",
          hint(
            "تُطبّق الفلاتر على العملية، ثم نعرض تسلسل السجل كاملاً للسياق حتى خارج الفترة.",
          ) +
            `<div class="filters"><label>بحث<input data-filter="q" value="${esc(filters.q)}"></label>` +
            select("view", "العرض", {
              changes: "التغييرات",
              alerts: "المؤشرات",
              work: "شغل المحاسب",
              cancel: "الحذف والإلغاء",
              new: "منذ آخر تأكيد · كل الفترات",
            }) +
            select("actor", "المنفّذ", options(audit.map((x) => x.actor))) +
            select(
              "id",
              "السائق",
              Object.fromEntries(
                audit
                  .flatMap((x) => x.ids)
                  .map((id) => [id, (gDriverMap[id]?.name || "") + " " + id]),
              ),
            ) +
            select(
              "type",
              "النوع",
              options(audit.map((x) => x.meta.recordType)),
            ) +
            select("state", "قرار العملية", labels) +
            '</div><div id="caseList"></div>',
        ),
    );
    $("tab-control").oninput = (e) => {
      const k = e.target.dataset.filter;
      if (k) {
        filters[k] = e.target.value;
        filterCases();
      }
    };
    filterCases();
  }
  function filterCases() {
    const f = filters;
    const rows = groups.filter((g) =>
      g.rows.some(
        (x) =>
          (f.view === "new" ? !seen.has(x.id) : inside(x.day, range)) &&
          (f.view !== "changes" || !x.add) &&
          (f.view !== "alerts" || g.flags.size) &&
          (f.view !== "work" || OwnerDeskCore.staff(x)) &&
          (f.view !== "cancel" || x.del || x.meta.action === "void") &&
          (!f.actor || x.actor === f.actor) &&
          (!f.id || x.ids.includes(f.id)) &&
          (!f.type || x.meta.recordType === f.type) &&
          (!f.state ||
            (reviews.get(x.id)?.decision || "pending") === f.state) &&
          (!f.q ||
            [
              x.title,
              x.actor,
              x.meta.recordId,
              x.meta.reason,
              ...x.ids,
              ...g.flags,
            ]
              .join(" ")
              .toLowerCase()
              .includes(f.q.toLowerCase())),
      ),
    );
    replace(
      $("caseList"),
      hint(rows.length + " حالة") + rows.map(caseHtml).join(""),
    );
  }
  const dialog = $("privateDecision"),
    drafts = new Map();
  let request = 0;
  async function decide(id) {
    const n = ++request;
    dialog.innerHTML =
      '<button class="btn" data-close>إغلاق</button><p>جاري القراءة…</p>';
    dialog.showModal();
    try {
      const [item, log] = await Promise.all([
        OwnerReviewStore.load(id),
        OwnerReviewStore.history(id),
      ]);
      if (n !== request || !allowed() || !dialog.open) return;
      const initial = drafts.get(id) || item;
      dialog.innerHTML =
        `<form><h3>قرار خاص بالمالك</h3><label>الحالة<select>${Object.entries(
          labels,
        )
          .map(
            ([k, l]) =>
              `<option value="${k}" ${initial.decision === k ? "selected" : ""}>${l}</option>`,
          )
          .join(
            "",
          )}</select></label><label>ملاحظة<textarea rows="4">${esc(initial.note)}</textarea></label><button class="btn">حفظ</button> <button type="button" class="btn outline" data-close>رجوع</button></form>` +
        fold(
          "سجل القرارات · " + log.length,
          log
            .map(
              (r) =>
                `<p>${time(r.at?.toMillis())} · ${esc(labels[r.decision])} · ${esc(r.note)}</p>`,
            )
            .join(""),
        );
      const form = dialog.querySelector("form"),
        value = () => ({
          decision: form.querySelector("select").value,
          note: form.querySelector("textarea").value,
        });
      form.oninput = () => drafts.set(id, value());
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (saving) return;
        saving = true;
        const v = value();
        try {
          privateStore();
          await OwnerReviewStore.save(id, v.decision, v.note);
          if (n === request && JSON.stringify(v) === JSON.stringify(value())) {
            drafts.delete(id);
            dialog.close();
          }
          showToast("تم حفظ القرار", "خاص بالمالك فقط");
        } catch {
          alert("تعذر الحفظ، بقيت المسودة");
        } finally {
          saving = false;
        }
      };
    } catch {
      dialog.querySelector("p")?.replaceChildren("تعذر تحميل القرار");
    }
  }
  function more() {
    replace(
      $("owner-more-content"),
      card(
        "التقارير والأدوات",
        go("تقرير الأسبوع", "weekly") +
          go("تقرير الشهريين", "monthly") +
          go("التدقيق والإقفال", "ledger") +
          go("سجل العمليات", "monitor") +
          hint(
            "الملاحظات والوعود داخل ملف كل سائق. التصدير والطباعة في رأس الصفحة.",
          ),
      ) +
        card(
          "قرارات الحالات الخاصة",
          [...reviews.values()]
            .filter((r) => r.recordId?.startsWith("desk:"))
            .map((r) =>
              fold(
                `${esc(labels[r.decision])} · ${time(r.updatedAt?.toMillis())}`,
                esc(r.recordId.slice(5)) +
                  " · " +
                  esc(r.note) +
                  review(r.recordId, true),
              ),
            )
            .join("") || hint("لا قرارات بعد"),
        ),
    );
  }
  function render() {
    if (!allowed()) return;
    $("liveStatus").textContent =
      online && privateOK ? "السجل متصل" : "بانتظار مزامنة السجل";
    if (!ready) {
      generation++;
      for (const id of ["home", "finance", "control"])
        $("tab-" + id).innerHTML = hint(
          "بانتظار بيانات مؤكدة، أعد التحديث إذا تأخرت القراءة.",
        );
      return;
    }
    const focus = document.activeElement,
      field = focus?.dataset.filter,
      position = focus?.selectionStart;
    if (gActiveTab === "home" || gActiveTab === "finance") {
      const s = statement(data(), range, calculateUnifiedBalances);
      if (gActiveTab === "home") home(s);
      else finance(s);
    } else if (gActiveTab === "control") control();
    else if (gActiveTab === "more") more();
    const next = field
      ? $("tab-control").querySelector(`[data-filter="${field}"]`)
      : ["actual", "balanceMemo"].includes(focus?.id)
        ? $(focus.id)
        : null;
    if (next) {
      next.focus({ preventScroll: true });
      if (position != null) next.setSelectionRange(position, position);
    }
  }
  function loaded() {
    ready = true;
    if (preset !== "custom" && range[1] !== period(preset)[1]) {
      range = period(preset);
      proof = "";
      generation++;
      controls();
    }
    history();
    render();
  }
  function reference(f) {
    if (typeof f.ref !== "string") return "";
    const [k, id] = f.ref.includes("/")
      ? f.ref.split("/")
      : ["duplicate", "allocation"].includes(f.code)
        ? ["driverPayments", f.ref]
        : ["drivers", f.ref];
    if (k === "drivers") return Object.hasOwn(gDriverMap, id) ? driver(id) : "";
    const x = data()[k]?.find?.((x) => x.id === id);
    return x
      ? hint("للسياق: السجل الحالي وليس نسخة الإقفال") +
          source({ x, k, date: day(x.date), amount: fils(x.amount) })
      : hint("السجل الحالي غير متاح");
  }
  window.OwnerDesk = {
    inspect(tab, dates, kind) {
      if (!ready || !allowed()) return false;
      if (dates) {
        preset = "custom";
        changeRange(dates);
      }
      if (tab === "control")
        filters = {
          view:
            kind === "pending"
              ? "new"
              : kind === "work"
                ? "work"
                : kind === "cancel"
                  ? "cancel"
                  : "",
        };
      switchTab(tab);
      return true;
    },
    reference,
    loaded,
    failed() {
      ready = false;
      render();
    },
    select,
    review,
  };
  document.addEventListener(
    "toggle",
    (e) => {
      if (!e.target.open) return;
      const box = e.target.querySelector(":scope > [data-evidence]");
      if (!box || box.childNodes.length) return;
      const x = audit.find((r) => r.id === box.dataset.evidence);
      if (x) box.innerHTML = evidence(x);
    },
    true,
  );
  document.addEventListener("input", (e) => {
    if (["fuDate", "fuAmount", "fuPromised", "fuStatus"].includes(e.target.id))
      $("fuStatus").dataset.dirty = "1";
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || !allowed()) return;
    const d = b.dataset;
    if (d.alerts) {
      filters = { view: "alerts" };
      switchTab("control");
    }
    if (d.go) switchTab(d.go);
    if (d.period) {
      preset = d.period;
      changeRange(preset === "custom" ? range : period(preset));
    }
    if (d.driver) openDriverModal(d.driver);
    if (d.evidenceDay) {
      switchTab("ledger");
      OwnerLedger.show(d.evidenceDay);
    }
    if (d.review) {
      if (encodeURIComponent(d.review).length > 1350) {
        crypto.subtle
          .digest("SHA-256", new TextEncoder().encode(d.review))
          .then((hash) =>
            decide("desk:ref:" + Array.from(new Uint8Array(hash)).join("-")),
          );
      } else decide(d.review);
    }
    if (d.close != null) dialog.close();
    if (d.confirm) confirmRead();
    if (d.proof) loadProof();
  });
  controls();
  select("home");
  firebase.auth().onAuthStateChanged((user) => {
    stop.forEach((fn) => fn());
    stop = [];
    generation++;
    request++;
    if (user?.email !== OWNER_EMAIL) {
      if (gAuthUser) location.reload();
      return;
    }
    const db = firebase.firestore();
    stop.push(
      db.collection("editHistory").onSnapshot(
        { includeMetadataChanges: true },
        (s) => {
          if (!allowed()) return;
          online = !s.metadata.fromCache && !s.metadata.hasPendingWrites;
          events = s.docs.map((d) => ({ ...d.data(), id: d.id }));
          gEditHistory = events.slice();
          history();
          gEditHistory = audit.map((x) => x.original);
          render();
          window.dispatchEvent(new CustomEvent("owner-history-updated"));
        },
        () => {
          online = false;
          render();
        },
      ),
    );
    stop.push(
      db.collection("ownerNotes").onSnapshot(
        { includeMetadataChanges: true },
        (s) => {
          if (!allowed() || s.metadata.hasPendingWrites) return;
          privateOK = !s.metadata.fromCache;
          notes = s.docs.map((d) => ({ ...d.data(), id: d.id }));
          reviews = new Map(
            notes
              .filter((n) => n.kind === "ownerReview")
              .map((n) => [n.recordId, n]),
          );
          seen = new Set(
            notes.filter((n) => n.kind === "deskSeen").flatMap((n) => n.ids),
          );
          render();
        },
        () => {
          privateOK = false;
          render();
        },
      ),
    );
  });
})();
