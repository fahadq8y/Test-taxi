// Driver summary only. Keep reconstructions isolated from the driver's live record.
(function (root) {
  "use strict";
  const DAY = 86400000,
    offset = 10800000;
  const date = (v) => {
    if (v == null || v === "") return null;
    const d = v.toDate?.() ?? new Date(v);
    return Number.isFinite(+d) ? d : null;
  };
  const day = (d) => new Date(+d + offset).toISOString().slice(0, 10);
  const midnight = (d) => Date.parse(day(d) + "T00:00:00+03:00");
  const sealed = (c) =>
    c.sealed === true ||
    c.type === "إنهاء عقد" ||
    c.carryOver !== undefined ||
    c.transferredToOldDebts !== undefined;
  function atDate(driver, at) {
    const history = driver.contractHistory || [],
      items = driver.oldDebtDetails || [];
    const oldDebtDetails = items.filter((o) => {
      if (
        o.contractType === "legacy" ||
        (o.sourceNeedsReview && !o.contractEnd)
      )
        return true;
      const effective =
        date(o.contractEnd) || date(o.effectiveDate) || date(o.createdAt);
      return !effective || effective <= at;
    });
    const future = history.filter(
      (c) => sealed(c) && date(c.actualEndDate || c.endDate) > at,
    );
    const d = {
      ...driver,
      oldDebtDetails,
      contractHistory: history.filter((c) => !future.includes(c)),
    };
    if (items.length && !oldDebtDetails.length) d.oldDebts = 0;
    if (!items.length && future.length)
      d.oldDebts = Math.max(
        0,
        Number(driver.oldDebts || 0) -
          future.reduce(
            (s, c) =>
              s +
              Math.max(0, Number(c.carryOver ?? c.transferredToOldDebts) || 0),
            0,
          ),
      );
    // A later closure must not hide a historical payment or bring its carry forward early.
    const active = future.find(
      (c) => date(c.startDate) && date(c.startDate) <= at,
    );
    if (active) {
      const { startDate, contractId, contractType, dailyRent, monthlyPayment } =
        active;
      const endDate = active.actualEndDate || active.endDate;
      d.contractHistory = d.contractHistory.filter(
        (c) => sealed(c) || date(c.startDate) < date(startDate),
      );
      d.contractHistory.push({
        startDate,
        endDate,
        contractId,
        contractType,
        dailyRent,
        monthlyPayment,
      });
      Object.assign(d, {
        contractStartDate: startDate,
        contractEndDate: endDate,
        currentContractId: contractId,
        contractType,
        dailyRent,
        dailyWage: dailyRent,
        monthlyPayment,
      });
    } else if (
      date(d.contractStartDate) > at &&
      !d.contractHistory.some(
        (c) => date(c.startDate) && date(c.startDate) <= at,
      )
    ) {
      d.contractStartDate = null;
      d.contractEndDate = null;
      d.contractHistory = [];
    }
    return d;
  }
  const fields = {
    rent: "rentPaid",
    old: "oldPayment",
    violationIn: "violationsCollected",
    violationOut: "violationsCharged",
    residencyIn: "residencyCollected",
    residencyOut: "residencyCharged",
    advanceIn: "advancesCollected",
    advanceOut: "advancesGiven",
  };
  function buckets(driver, range, now, live, rows, engine, parts, classify) {
    const first = midnight(now) - (range - 1) * DAY,
      monthly = range > 45;
    const payments = rows.filter(
      (p) =>
        p.driverId === driver.id &&
        String(p.status || "").toLowerCase() !== "voided",
    );
    const dated = payments.filter((p) => date(p.date));
    const estimate = (at) => engine(driver.id, atDate(driver, at), dated, at);
    const result = [];
    for (let start = first; start <= +now; ) {
      const local = new Date(start + offset),
        next = monthly
          ? Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) -
            offset
          : start + (7 - ((local.getUTCDay() + 6) % 7)) * DAY;
      const end = new Date(Math.min(next - 1, +now)),
        current = next > +now;
      const b = {
        start: new Date(start),
        end,
        label: day(end),
        source: current ? "live" : "estimate",
        undated: payments.length - dated.length,
      };
      for (const f of Object.values(fields)) b[f] = 0;
      const value = current ? live : estimate(end);
      b.totalDebt = Number.isFinite(value.totalDebt) ? value.totalDebt : null;
      b.oldDebtOpening = result.length
        ? 0
        : estimate(new Date(start - 1)).oldDebts;
      // Difference of completed accruals, not floor(duration of each clipped week).
      b.rentDue = [
        ...(live.periods || []),
        ...(live.sealedPeriods || []),
      ].reduce((sum, p) => {
        const anchor = date(p.start),
          stop = date(p.end);
        if (!anchor || !stop || stop < start || anchor > end) return sum;
        const units = (t) =>
          t < anchor
            ? 0
            : p.contractType === "monthly"
              ? _completedMonthsAnchored(anchor, new Date(t))
              : Math.floor((t - anchor) / DAY);
        return (
          sum +
          Math.max(0, units(Math.min(+end, +stop)) - units(start - 1)) *
            Number(p.rate || 0)
        );
      }, 0);
      result.push(b);
      start = next;
    }
    for (const p of dated) {
      const t = date(p.date),
        b = result.find((x) => x.start <= t && t <= x.end);
      if (!b) continue;
      for (const a of parts(p)) {
        const key = fields[classify(p, a)];
        if (key) b[key] += Number(a.amount || 0);
      }
    }
    return result;
  }
  // Only immutable balances live in memory. Share daily reads across drivers and mode changes.
  function snapshots(read) {
    const cache = new Map();
    let session;
    function clear() {
      session = null;
      cache.clear();
    }
    function load(d, user) {
      const hit = cache.get(d);
      if (hit && hit.until > Date.now()) return hit.request;
      const entry = { until: Date.now() + 60000 };
      cache.set(d, entry);
      entry.request = Promise.resolve()
        .then(() => read(d))
        .then((r) => {
          if (session !== user || r.day !== d) throw Error("stale");
          const totals = new Map();
          if (r.summary?.day === d && Array.isArray(r.drivers)) {
            for (const x of r.drivers)
              if (Number.isFinite(x.total)) totals.set(x.id, x.total);
            entry.until = Infinity;
          }
          return { first: r.first, totals };
        })
        .catch(() => null);
      return entry.request;
    }
    async function apply(rows, id, user) {
      if (session !== user) {
        clear();
        session = user;
      }
      let failed = false,
        first;
      for (const b of rows.slice(0, -1).reverse()) {
        if (session !== user || (first && b.label < first)) break;
        const info = await load(b.label, user);
        if (!info) {
          failed = true;
          continue;
        }
        first = info.first;
        if (info.totals.has(id)) {
          b.totalDebt = info.totals.get(id);
          b.source = "closed";
        }
        if (!first && !info.totals.size) break;
      }
      return failed;
    }
    return { apply, clear };
  }
  const api = { buckets, snapshots, atDate };
  if (typeof module !== "undefined") module.exports = api;
  else root.OwnerDebtTrend = api;
})(globalThis);
