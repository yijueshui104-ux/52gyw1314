/* Date helpers for the birthday site.
   Pure functions, no dependencies, work in the browser and in Node tests. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.DateUtils = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MS_DAY = 86400000;

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function isValidISO(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  }

  function parseISO(value) {
    if (!isValidISO(value)) throw new Error("Invalid ISO date: " + value);
    var parts = value.split("-");
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    var d = parseInt(parts[2], 10);
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      throw new Error("Invalid calendar date: " + value);
    }
    return { y: y, m: m, d: d };
  }

  function toUTC(value) {
    var p = parseISO(value);
    return Date.UTC(p.y, p.m - 1, p.d);
  }

  function fromUTC(ms) {
    var dt = new Date(ms);
    return {
      y: dt.getUTCFullYear(),
      m: dt.getUTCMonth() + 1,
      d: dt.getUTCDate(),
      iso: dt.getUTCFullYear() + "-" + pad2(dt.getUTCMonth() + 1) + "-" + pad2(dt.getUTCDate())
    };
  }

  function todayISO(now) {
    now = now || new Date();
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(now);
      var map = {};
      for (var i = 0; i < parts.length; i++) map[parts[i].type] = parts[i].value;
      return map.year + "-" + map.month + "-" + map.day;
    } catch (e) {
      return now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
    }
  }

  function diffDays(startISO, endISO) {
    return Math.round((toUTC(endISO) - toUTC(startISO)) / MS_DAY);
  }

  function daysInclusive(startISO, endISO) {
    return diffDays(startISO, endISO) + 1;
  }

  function isLeapYear(y) {
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  }

  function daysInMonth(y, m) {
    var lengths = [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return lengths[m - 1];
  }

  function makeISO(y, m, d) {
    return y + "-" + pad2(m) + "-" + pad2(d);
  }

  /* Add months to a date, clamping the day to the target month's length.
     This is how a calendar month is normally understood: Jan 31 + 1 month
     is Feb 28/29, not Mar 3. */
  function addMonthsClamped(p, count) {
    var total = p.y * 12 + (p.m - 1) + count;
    var y = Math.floor(total / 12);
    var m = (total % 12 + 12) % 12 + 1;
    var d = Math.min(p.d, daysInMonth(y, m));
    return { y: y, m: m, d: d, iso: makeISO(y, m, d) };
  }

  /* Calendar breakdown: the number of full years, full months, and leftover
     days between two dates.  We grow from the start date instead of
     subtracting components, because subtraction breaks at month ends
     (Aug 31 -> Dec 1 is 3 months and 1 day, not 3 months and 0 days). */
  function breakdown(startISO, endISO) {
    var s = parseISO(startISO);
    var end = toUTC(endISO);
    var monthsTotal = 0;
    // 240 months (20 years) is far beyond any use here; the guard prevents
    // an accidental infinite loop if the dates are inverted.
    while (monthsTotal < 240) {
      var next = addMonthsClamped(s, monthsTotal + 1);
      if (Date.UTC(next.y, next.m - 1, next.d) > end) break;
      monthsTotal += 1;
    }
    var anchor = addMonthsClamped(s, monthsTotal);
    var anchorUTC = Date.UTC(anchor.y, anchor.m - 1, anchor.d);
    var days = Math.round((end - anchorUTC) / MS_DAY);
    return {
      years: Math.floor(monthsTotal / 12),
      months: monthsTotal % 12,
      days: Math.max(0, days)
    };
  }

  function durationCN(startISO, endISO) {
    var b = breakdown(startISO, endISO);
    var bits = [];
    if (b.years) bits.push(b.years + " 年");
    if (b.months) bits.push(b.months + " 个月");
    if (b.days || bits.length === 0) bits.push(b.days + " 天");
    return bits.join(" ");
  }

  function weekdayCN(iso) {
    var names = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
    var dt = new Date(toUTC(iso));
    return names[dt.getUTCDay()];
  }

  function formatCN(iso) {
    var p = parseISO(iso);
    return p.y + "." + pad2(p.m) + "." + pad2(p.d);
  }

  function formatISOFromParts(y, m, d) {
    return makeISO(y, m, d);
  }

  /* The next occurrence of a month/day birthday, relative to today.
     If today is the birthday, daysUntil is 0 and isToday is true. */
  function nextBirthday(month, day, today, birthYear) {
    var t = parseISO(today || todayISO());
    var targetYear = t.y;
    var candidateMonth = month;
    var candidateDay = day;

    function makeCandidate(year) {
      var realDay = Math.min(candidateDay, daysInMonth(year, candidateMonth));
      return { y: year, m: candidateMonth, d: realDay, iso: makeISO(year, candidateMonth, realDay) };
    }

    var candidate = makeCandidate(targetYear);
    if (diffDays(today, candidate.iso) < 0) {
      candidate = makeCandidate(targetYear + 1);
    }
    var daysUntil = diffDays(today, candidate.iso);
    return {
      date: candidate.iso,
      daysUntil: daysUntil,
      isToday: daysUntil === 0,
      age: birthYear ? candidate.y - birthYear : null,
      year: candidate.y
    };
  }

  return {
    MS_DAY: MS_DAY,
    pad2: pad2,
    isValidISO: isValidISO,
    parseISO: parseISO,
    toUTC: toUTC,
    fromUTC: fromUTC,
    todayISO: todayISO,
    diffDays: diffDays,
    daysInclusive: daysInclusive,
    isLeapYear: isLeapYear,
    daysInMonth: daysInMonth,
    makeISO: makeISO,
    breakdown: breakdown,
    durationCN: durationCN,
    weekdayCN: weekdayCN,
    formatCN: formatCN,
    nextBirthday: nextBirthday
  };
});
