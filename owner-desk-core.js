(function (root) {
  "use strict";
  const day = (v) => {
    const ms = +(v?.toDate?.() ?? new Date(v));
    return v != null && Number.isFinite(ms)
      ? new Date(ms + 10800000).toISOString().slice(0, 10)
      : "";
  };
  const move = (d, n) => day(Date.parse(d) + 86400000 * n);
  function period(p, t = day(Date.now())) {
    const end = p === "yesterday" ? move(t, -1) : t;
    return [
      p === "month"
        ? t.slice(0, 8) + "01"
        : p === "week"
          ? move(t, -new Date(t).getUTCDay())
          : end,
      end,
    ];
  }
  const inside = (d, [a, b]) => !!d && d >= a && d <= b;
  const fils = (x) => Math.round(Number(x) * 1000);
  const moneyIn = [
    "أجرة يومية",
    "أجرة شهرية",
    "دين قديم",
    "تحصيل مخالفة",
    "تحصيل رسوم إقامة",
    "تحصيل سلفة من السائق",
    "تحصيل رسوم رواتب",
    "تحصيل رسوم إيداعات الرواتب",
  ];
  const moneyOut = ["سداد مخالفة", "سداد رسوم إقامة", "سلفة إلى السائق"];
  function direction(k, x) {
    if (x.status === "voided") return "void";
    if (x.type === "تحويل من حساب رامي إلى بنك وربه") return "toBank";
    if (x.type === "تحويل من بنك وربه إلى حساب رامي") return "fromBank";
    if (k === "revenues") return "in";
    if (k === "expenses") return x.type === "سحب فهد" ? "warba" : "out";
    return moneyIn.includes(x.type)
      ? "in"
      : moneyOut.includes(x.type)
        ? "out"
        : x.type === "سداد رواتب"
          ? "salary"
          : x.type === "إجازة سنوية"
            ? "leave"
            : "unknown";
  }
  const sign = { in: 1, out: -1, toBank: -1, fromBank: 1 };
  function statement(data, range, engine) {
    const groups = {
      opening: [],
      in: [],
      out: [],
      toBank: [],
      fromBank: [],
      warba: [],
      salary: [],
      leave: [],
      void: [],
      unknown: [],
    };
    const active = [],
      prior = [],
      through = [];
    for (const [k, rows] of Object.entries(data))
      for (const x of rows) {
        const date = day(x.date ?? x.paymentDate ?? x.expenseDate),
          amount = fils(x.amount),
          dir = direction(k, x),
          row = { k, x, date, amount, dir, delta: amount * (sign[dir] || 0) };
        if (date > range[1]) continue;
        if (dir === "void") {
          if (inside(date, range)) groups.void.push(row);
          continue;
        }
        if (
          !date ||
          !Number.isSafeInteger(amount) ||
          x.amount == null ||
          String(x.amount).trim() === "" ||
          dir === "unknown"
        ) {
          groups.unknown.push(row);
          continue;
        }
        through.push(row);
        if (date < range[0]) {
          prior.push(row);
          if (sign[dir]) groups.opening.push(row);
        } else {
          active.push(row);
          groups[dir].push(row);
        }
      }
    const calc = (rows) =>
      engine(
        ...["revenues", "expenses", "driverPayments"].map((k) =>
          rows.filter((r) => r.k === k).map((r) => r.x),
        ),
        [],
      );
    const sums = Object.fromEntries(
      Object.entries(groups).map(([k, rows]) => [
        k,
        rows.reduce((s, r) => s + r.delta, 0),
      ]),
    );
    const expected =
      sums.opening + sums.in + sums.out + sums.toBank + sums.fromBank;
    const valid =
      !groups.unknown.length &&
      expected === fils(calc(through).bankBalance) &&
      sums.opening === fils(calc(prior).bankBalance);
    return { groups, sums, expected, valid, active, cash: calc(active).cash };
  }
  function batches(ids) {
    let a = [],
      size = 0;
    const out = [];
    for (const id of new Set(ids)) {
      if (size + id.length > 150000) {
        out.push(a);
        a = [];
        size = 0;
      }
      a.push(id);
      size += id.length + 8;
    }
    if (a.length) out.push(a);
    return out;
  }
  function cases(events) {
    const index = new Map(),
      payments = new Map(),
      records = new Map(),
      related = new Map();
    for (const x of events) {
      const m = x.meta,
        key =
          m.recordId && m.recordType
            ? JSON.stringify([m.recordType, m.recordId])
            : "event:" + x.id;
      const g = index.get(key) || {
        key,
        rows: [],
        flags: new Set(),
        possible: new Set(),
        links: new Set(),
      };
      index.set(key, g);
      g.rows.push(x);
      records.set(x.id, g);
      if (x.del || m.action === "void" || x.after?.status === "voided")
        g.flags.add("إلغاء أو حذف");
      if (x.amountDelta < 0) g.flags.add("تخفيض مبلغ");
      if (x.preview?.delta < 0 || x.decrease)
        g.flags.add("انخفاض مسجّل بالدين");
      if (x.changed.some((k) => /type/i.test(k))) g.flags.add("تغيير نوع");
      if (x.changed.some((k) => /date/i.test(k))) g.flags.add("تغيير تاريخ");
      if (
        x.day &&
        x.effectiveAfter &&
        x.effectiveAfter < x.day &&
        (x.add || x.changed.some((k) => /date|amount/i.test(k)))
      )
        g.flags.add("بأثر رجعي");
      if (
        /archive/i.test(m.recordType + " " + m.action) &&
        !/(restore|unarchive)/i.test(m.action)
      )
        g.flags.add(
          x.archivedDebt > 0 ? "أرشفة مع دين مسجّل" : "أرشفة · تحقق من الدين",
        );
      if (m.recordType === "expense" && x.unusual)
        g.flags.add("مصروف غير معتاد");
      if (m.correlationId) {
        const s = related.get(m.correlationId) || new Set();
        s.add(g);
        related.set(m.correlationId, s);
      }
      if (
        m.driverId &&
        /payment/i.test(m.recordType) &&
        (x.add || x.del || m.action === "void")
      ) {
        const p = x.add ? x.after : x.before;
        if (!p?.type || !(p.amount > 0)) continue;
        const k = JSON.stringify([m.driverId, p.type, fils(p.amount)]);
        const list = payments.get(k) || [];
        list.push({ x, g });
        payments.set(k, list);
      }
    }
    for (const x of events) {
      const g = records.get(x.id);
      const targets = [
        records.get(
          x.original?.restoredFromHistoryId ||
            x.original?.fullSnapshotAfter?.restoredFromHistoryId,
        ),
        records.get(x.original?.reversedByHistoryId),
        ...(x.meta.relatedPaymentIds || []).map((id) =>
          index.get(JSON.stringify(["driverPayment", id])),
        ),
      ];
      for (const h of targets)
        if (h && h !== g) {
          h.links.add(g);
          g.links.add(h);
        }
    }
    for (const s of related.values())
      for (const g of s) for (const h of s) if (g !== h) g.links.add(h);
    for (const g of index.values()) {
      g.rows.sort((a, b) => a.at - b.at);
      if (
        g.rows.filter((x) => !x.add && !x.del && x.meta.action !== "void")
          .length >= 3
      )
        g.flags.add("تعديل متكرر");
      let total = 0,
        known = true,
        prev;
      for (const x of g.rows) {
        const a = x.add || x.before?.status === "voided" ? 0 : x.a,
          b =
            x.del || x.meta.action === "void" || x.after?.status === "voided"
              ? 0
              : x.b;
        if (a == null || b == null || (prev != null && prev !== a) || !x.at)
          known = false;
        else total += fils(b) - fils(a);
        prev = b;
      }
      g.net = known ? total : null;
    }
    for (const list of payments.values()) {
      list.sort((a, b) => a.x.at - b.x.at);
      list.forEach(({ x, g }, i) => {
        for (let j = i + 1; j < list.length; j++) {
          const { x: y, g: h } = list[j];
          if (y.at - x.at > 86400000) break;
          if (!x.at || !y.add || !y.at) continue;
          const exact = g === h || g.links.has(h);
          if (!exact) {
            g.possible.add(h);
            h.possible.add(g);
          }
          const tag = x.add
            ? "تكرار محتمل"
            : exact
              ? "إلغاء وإعادة تسجيل مرتبطان"
              : "إلغاء وإعادة تسجيل محتملان";
          g.flags.add(tag);
          h.flags.add(tag);
        }
      });
    }
    return [...index.values()];
  }
  // One impact per database commit and driver; simultaneous documents share that impact.
  function reductions(events) {
    const map = new Map();
    for (const e of events)
      for (const v of e.impacts) {
        const key = e.commit + ":" + v.driverId;
        if (!map.has(key)) map.set(key, { key, v, rows: [] });
        map.get(key).rows.push(e);
      }
    return [...map.values()]
      .map((g) => {
        let cash = 0,
          uncertain = false;
        const reasons = new Set();
        for (const e of g.rows) {
          if (e.collection === "driverPayments") {
            const receipts = (x) =>
              x?.driverId === g.v.driverId &&
              direction(e.collection, x) === "in"
                ? fils(x.amount)
                : 0;
            cash += receipts(e.after) - receipts(e.before);
            if (
              [e.before, e.after].some(
                (x) =>
                  x &&
                  (direction(e.collection, x) === "unknown" ||
                    (direction(e.collection, x) === "in" &&
                      (x.amount == null || !x.driverId))),
              )
            )
              uncertain = true;
            reasons.add(e.after?.type || e.before?.type || "دفعة");
          } else
            reasons.add(
              e.links?.find((l) => l.reason)?.reason || "تغيير ملف أو عقد",
            );
        }
        const unknown =
          uncertain ||
          !Number.isFinite(cash) ||
          g.v.unknown ||
          !Number.isFinite(g.v.delta);
        return {
          ...g,
          unknown,
          cash,
          reasons: [...reasons],
          drop: unknown
            ? null
            : Math.max(0, -fils(g.v.delta) - Math.max(0, cash)),
        };
      })
      .filter((g) => g.unknown || g.drop > 0);
  }
  function staff(x) {
    return (
      /^(accountant|محاسب|المحاسب)$/i.test(x.role) ||
      /^(رامي|rami|محاسب|المحاسب|accountant)(\s|$)/i.test(x.actor.trim())
    );
  }
  const api = {
    staff,
    day,
    move,
    period,
    inside,
    fils,
    statement,
    batches,
    cases,
    reductions,
  };
  root.OwnerDeskCore = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
