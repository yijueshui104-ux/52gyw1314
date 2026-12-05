/* Main application. */
(function () {
  "use strict";

  var DATA = null;
  var DU = window.DateUtils;
  var $ = function (id) { return document.getElementById(id); };
  var reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var state = {
    today: null,
    unlocked: false,
    booted: false,
    shellReady: false,
    attempts: 0,
    musicGestureArmed: false,
    music: null,
    unlockAudio: null,
    unlockCtx: null,
    gateMusicStarted: false,
    gallery: null,
    stories: null,
    albums: null,
    numberEls: {},
    numbersRendered: false,
    revealReady: false,
    confettiRaf: 0,
    blown: false
  };

  function getToday() {
    if (window.__SITE_TODAY__) return window.__SITE_TODAY__;
    return DU.todayISO();
  }

  function formatCN(value) {
    try { return DU.formatCN(value); } catch (e) { return value || ""; }
  }

  function safeStorage(kind) {
    try { return window[kind]; } catch (e) { return null; }
  }

  function normalizePassphrase(value) {
    var text = String(value == null ? "" : value);
    if (text.normalize) text = text.normalize("NFKC");
    return text.replace(/\s+/g, "");
  }

  /* ── SHA-256 (small, dependency-free, works offline) ───── */
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function utf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str);
    var escaped = unescape(encodeURIComponent(str));
    var bytes = new Uint8Array(escaped.length);
    for (var i = 0; i < escaped.length; i++) bytes[i] = escaped.charCodeAt(i);
    return bytes;
  }

  function sha256Hex(str) {
    var bytes = utf8Bytes(str);
    var bitLen = bytes.length * 8;
    var size = ((bytes.length + 9 + 63) >> 6) << 6;
    var padded = new Uint8Array(size);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    var view = new DataView(padded.buffer);
    view.setUint32(size - 8, Math.floor(bitLen / 0x100000000));
    view.setUint32(size - 4, bitLen >>> 0);

    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Uint32Array(64);

    for (var off = 0; off < size; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var t1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
      h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
      h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    return h.map(function (n) { return ("00000000" + n.toString(16)).slice(-8); }).join("");
  }

  /* ── Static copy ──────────────────────────────────────── */
  function hydrate() {
    var meta = DATA.meta || {};
    var opening = DATA.opening || {};
    var hero = DATA.hero || {};
    var distance = DATA.distance || {};
    var letter = DATA.letter || {};
    var closing = DATA.closing || {};

    document.title = meta.title || "维维，20 岁生日快乐";

    var gateTitle = $("gateTitle");
    if (gateTitle) {
      gateTitle.textContent = (meta.herName || "维维") + "的";
      var ageSpan = document.createElement("span");
      ageSpan.textContent = "20 岁";
      gateTitle.appendChild(ageSpan);
    }
    var gateSub = document.querySelector(".ticket__sub");
    if (gateSub && opening.subtitle) gateSub.textContent = opening.subtitle;
    var gateLabel = document.querySelector('label[for="passphrase"]');
    if (gateLabel && opening.note) gateLabel.textContent = opening.note;
    var gateEyebrow = document.querySelector(".ticket__top .eyebrow");
    if (gateEyebrow) gateEyebrow.textContent = "PRIVATE SCREENING";

    if ($("heroKicker") && hero.kicker) $("heroKicker").textContent = hero.kicker;
    if ($("heroName")) $("heroName").textContent = meta.herName || "维维";
    if ($("heroAge")) $("heroAge").textContent = String(Number(String(meta.launchDate || "2027").slice(0, 4)) - Number(String(meta.birthday || "2007").slice(0, 4)));
    if ($("heroLine") && hero.line) $("heroLine").textContent = hero.line;
    if ($("heroDate") && meta.launchDate) $("heroDate").textContent = formatCN(meta.launchDate);

    if ($("cityHim")) $("cityHim").textContent = (meta.cities && meta.cities.him) || "";
    if ($("cityHer")) $("cityHer").textContent = (meta.cities && meta.cities.her) || "";
    if ($("distanceKm")) $("distanceKm").textContent = String((meta.cities && meta.cities.km) || 0);
    if ($("distanceKmLabel")) $("distanceKmLabel").textContent = String((meta.cities && meta.cities.km) || 0);
    if ($("distanceQuote") && distance.quote) $("distanceQuote").textContent = distance.quote;
    if ($("distanceNote") && distance.note) $("distanceNote").textContent = distance.note;

    var scan = $("letterScan");
    var scanImg = $("letterScanImg");
    var scanLink = $("letterScanLink");
    var hand = letter.handwriting || null;
    if (scan && scanImg && hand) {
      scanImg.removeAttribute("src");
      scanImg.dataset.src = hand.image;
      scanImg.alt = hand.alt || "手写的信";
      if (window.Vault) window.Vault.image(scanImg, hand.image);
      if (scanLink) scanLink.dataset.vaultPath = hand.preview || hand.image;
      scan.hidden = true;
      if ($("letterView")) $("letterView").hidden = false;
    } else {
      if (scan) scan.hidden = true;
      if ($("letterView")) $("letterView").hidden = true;
    }
    if ($("letterText")) $("letterText").hidden = false;
    if ($("letterSalutation")) {
      $("letterSalutation").hidden = false;
      $("letterSalutation").textContent = letter.salutation || "";
    }
    if ($("letterBody")) {
      $("letterBody").hidden = false;
      $("letterBody").textContent = "";
      (letter.paragraphs || []).forEach(function (text) {
        var p = document.createElement("p");
        p.textContent = text;
        $("letterBody").appendChild(p);
      });
    }
    if ($("letterSign")) {
      $("letterSign").hidden = false;
      $("letterSign").textContent = [letter.signature, letter.date].filter(Boolean).join("\n");
    }
    if ($("letterDraft")) $("letterDraft").hidden = !letter.draft;

    if ($("cakeWishText") && closing.line) $("cakeWishText").textContent = closing.line;
    if ($("cakeAfter") && closing.after) $("cakeAfter").textContent = closing.after;
    if ($("closingTiny")) $("closingTiny").textContent = "只属于" + (meta.herName || "维维") + "和" + (meta.yourName || "我") + " · " + String(meta.launchDate || "2027").slice(0, 4);
    var footer = document.querySelector(".footer");
    if (footer) {
      footer.textContent = "";
      var made = document.createElement("span");
      made.textContent = "MADE WITH ♥ BY " + (meta.yourName || "ME");
      var dot = document.createElement("span");
      dot.className = "footer__dot";
      dot.setAttribute("aria-hidden", "true");
      dot.textContent = "·";
      var year = document.createElement("span");
      year.textContent = String(meta.launchDate || "2027").slice(0, 4);
      footer.appendChild(made);
      footer.appendChild(dot);
      footer.appendChild(year);
    }
  }

  /* ── Numbers ──────────────────────────────────────────── */
  function buildNumberCard(key, label, sub, background) {
    var card = document.createElement("article");
    card.className = "num-card";
    card.dataset.key = key;
    if (background) {
      card.classList.add("has-bg");
      var bg = document.createElement("div");
      bg.className = "num-card__bg";
      bg.setAttribute("aria-hidden", "true");
      var bgImg = document.createElement("img");
      if (window.Vault) window.Vault.image(bgImg, background);
      else bgImg.src = background;
      bgImg.alt = "";
      bgImg.loading = "lazy";
      bgImg.decoding = "async";
      bgImg.draggable = false;
      bg.appendChild(bgImg);
      card.appendChild(bg);
    }
    var value = document.createElement("p");
    value.className = "num-card__value";
    var strong = document.createElement("span");
    strong.className = "num-card__num";
    strong.textContent = "0";
    value.appendChild(strong);
    var unit = document.createElement("small");
    unit.className = "num-card__unit";
    unit.textContent = key === "km" ? "km" : key === "photos" ? "张" : "天";
    value.appendChild(unit);
    var labelEl = document.createElement("p");
    labelEl.className = "num-card__label";
    labelEl.textContent = label;
    var subEl = document.createElement("p");
    subEl.className = "num-card__sub";
    subEl.textContent = sub;
    var spark = document.createElement("span");
    spark.className = "num-card__spark";
    spark.setAttribute("aria-hidden", "true");
    card.appendChild(value);
    card.appendChild(labelEl);
    card.appendChild(subEl);
    card.appendChild(spark);
    state.numberEls[key] = strong;
    return card;
  }

  function renderNumbers() {
    var grid = $("numbersGrid");
    if (!grid || state.numbersRendered) return;
    var meta = DATA.meta || {};
    var numberBg = DATA.numbers || {};
    var him = (meta.cities && meta.cities.him) || "";
    var her = (meta.cities && meta.cities.her) || "";
    grid.appendChild(buildNumberCard("together", "在一起", "从 " + formatCN(meta.togetherDate) + " 开始", numberBg.together));
    grid.appendChild(buildNumberCard("apart", "异地", "从 " + formatCN(meta.longDistanceDate) + " 开始", numberBg.apart));
    grid.appendChild(buildNumberCard("km", "相距", him + " ⇄ " + her, numberBg.km));
    grid.appendChild(buildNumberCard("photos", "照片", "每一张都算数", numberBg.photos));
    state.numbersRendered = true;
  }

  function animateNumber(el, to) {
    if (!el) return;
    var from = parseInt(el.dataset.value || "0", 10) || 0;
    to = Math.max(0, to);
    el.dataset.value = String(to);
    if (reducedMotion || from === to) {
      el.textContent = String(to);
      return;
    }
    var started = 0;
    var duration = 1100;
    function frame(ts) {
      if (!started) started = ts;
      var p = Math.min(1, (ts - started) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(from + (to - from) * eased));
      if (p < 1) requestAnimationFrame(frame);
      else el.textContent = String(to);
    }
    requestAnimationFrame(frame);
  }

  function stats(today) {
    var meta = DATA.meta || {};
    var together = Math.max(0, DU.daysInclusive(meta.togetherDate, today));
    var apart = Math.max(0, DU.daysInclusive(meta.longDistanceDate, today));
    var launch = meta.launchDate || today;
    var untilLaunch = DU.diffDays(today, launch);
    return {
      today: today,
      together: together,
      apart: apart,
      untilLaunch: untilLaunch,
      togetherText: DU.durationCN(meta.togetherDate, today),
      apartText: DU.durationCN(meta.longDistanceDate, today)
    };
  }

  function updateNumbers() {
    renderNumbers();
    var today = getToday();
    var s = stats(today);
    var meta = DATA.meta || {};
    animateNumber(state.numberEls.together, s.together);
    animateNumber(state.numberEls.apart, s.apart);
    animateNumber(state.numberEls.km, (meta.cities && meta.cities.km) || 0);
    animateNumber(state.numberEls.photos, (DATA.photos || []).length);

    var togetherSub = document.querySelector('.num-card[data-key="together"] .num-card__sub');
    if (togetherSub) togetherSub.textContent = s.togetherText;
    var apartSub = document.querySelector('.num-card[data-key="apart"] .num-card__sub');
    if (apartSub) apartSub.textContent = s.apartText;
    var kmSub = document.querySelector('.num-card[data-key="km"] .num-card__sub');
    if (kmSub) kmSub.textContent = ((meta.cities && meta.cities.him) || "") + " ⇄ " + ((meta.cities && meta.cities.her) || "");

    if ($("heroDays")) $("heroDays").textContent = "我们的第 " + s.together + " 天";
    if ($("distanceDays")) $("distanceDays").textContent = String(s.apart);
    if ($("distanceCount")) $("distanceCount").textContent = String((DATA.photos || []).length);
    if ($("distanceMeet")) $("distanceMeet").textContent = String(Math.max(0, s.untilLaunch));

    var note = $("numbersNote");
    if (!note) {
      note = document.querySelector(".numbers__note");
      if (note) note.id = "numbersNote";
    }
    if (note) {
      var launch = meta.launchDate;
      if (today === launch) {
        note.textContent = "今天就是" + (meta.herName || "维维") + "的 20 岁生日 · 数字还在继续";
      } else if (today < launch) {
        note.textContent = "按“含今天”计算 · 距离" + (meta.herName || "维维") + "的 20 岁生日还有 " + Math.max(0, s.untilLaunch) + " 天";
      } else {
        note.textContent = "按“含今天”计算 · 20 岁生日已经过啦，但每天都可以庆祝";
      }
    }
  }

  function scheduleClock() {
    if (state.clockStarted) return;
    state.clockStarted = true;
    var last = getToday();
    setInterval(function () {
      var now = getToday();
      if (now !== last) {
        last = now;
        updateNumbers();
      }
    }, 60000);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) {
        last = getToday();
        updateNumbers();
      }
    });
  }

  /* ── Places ───────────────────────────────────────────── */
  function renderPlaces() {
    var list = $("placesList");
    if (!list) return;
    var raw = DATA.places;
    var config = raw && !Array.isArray(raw) ? raw : {};
    var cities = Array.isArray(raw) ? raw : (config.cities || []);
    var baseLit = Array.isArray(config.visited) ? config.visited : [];
    var title = $("placesTitle");
    if (title && config.title) title.textContent = config.title;

    var sync = DATA.placesSync || {};
    var canSync = !!(sync.repo && sync.branch && sync.token &&
      window.Vault && window.Vault.encryptText && window.Vault.decryptText);
    var apiBase = canSync ? "https://api.github.com/repos/" + sync.repo : "";
    var apiHeaders = canSync ? {
      Authorization: "Bearer " + sync.token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    } : {};
    var placesPath = "/contents/" + encodeURIComponent("places.enc");
    var AAD = "places-v1";

    var store = safeStorage("localStorage");
    var STORE_KEY = "weiwei-lit-cities-v1";
    var local = readLocal();
    var hasLocal = local.has;
    var lit = new Set(local.has ? local.visited : baseLit);
    var localUpdated = local.updated || 0;
    var buttons = [];
    var saveTimer = null;
    var saving = false;
    var queued = false;
    var cloudReady = !canSync;
    var pendingOps = [];

    function readLocal() {
      try {
        var rawValue = store ? store.getItem(STORE_KEY) : null;
        if (rawValue == null) return { has: false, visited: [], updated: 0 };
        var parsed = JSON.parse(rawValue);
        if (Array.isArray(parsed)) return { has: true, visited: parsed, updated: 0 };
        return {
          has: true,
          visited: Array.isArray(parsed.visited) ? parsed.visited : [],
          updated: Number(parsed.updated) || 0
        };
      } catch (e) {
        return { has: false, visited: [], updated: 0 };
      }
    }

    function writeLocal(updated) {
      try {
        if (store) {
          store.setItem(STORE_KEY, JSON.stringify({
            visited: Array.from(lit),
            updated: updated || 0
          }));
        }
      } catch (e) { /* ignore */ }
    }

    function updateCount() {
      var count = $("litCount");
      var total = $("cityTotal");
      if (count) count.textContent = String(lit.size);
      if (total) total.textContent = String(cities.length);
    }

    function paint() {
      buttons.forEach(function (entry) {
        var on = lit.has(entry.name);
        entry.button.classList.toggle("is-lit", on);
        entry.button.setAttribute("aria-pressed", on ? "true" : "false");
        entry.button.setAttribute("aria-label", (on ? "取消点亮 " : "点亮 ") + entry.name);
      });
      updateCount();
    }

    function setStatus(text, kind) {
      var el = $("placesSync");
      if (!el) return;
      if (!canSync) { el.hidden = true; return; }
      el.hidden = !text;
      el.textContent = text || "";
      el.classList.toggle("is-busy", kind === "busy");
      el.classList.toggle("is-error", kind === "error");
    }

    function b64ToBytes(value) {
      var binary = atob(String(value || "").replace(/\s+/g, ""));
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }

    function bytesToB64(bytes) {
      var out = "";
      for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
      return btoa(out);
    }

    function ghFetch(path, options) {
      var opts = options || {};
      var headers = {};
      for (var key in apiHeaders) headers[key] = apiHeaders[key];
      if (opts.headers) {
        for (var extra in opts.headers) headers[extra] = opts.headers[extra];
      }
      opts.headers = headers;
      opts.cache = "no-store";
      /* Keep the tiny sync request ahead of the photo preload and never let a
         dead connection leave the status stuck on "同步中". */
      opts.priority = "high";
      if (window.AbortController && !opts.signal) {
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, 20000);
        opts.signal = controller.signal;
        return fetch(apiBase + path, opts).then(function (response) {
          clearTimeout(timer);
          return response;
        }, function (error) {
          clearTimeout(timer);
          throw error;
        });
      }
      return fetch(apiBase + path, opts);
    }

    function syncErrorText(error) {
      var name = String((error && error.name) || "");
      var message = String((error && error.message) || error || "");
      if (name === "AbortError") return "GitHub 响应超时，先显示本机记录";
      if (name === "TypeError" || /failed to fetch|load failed|network/i.test(message)) {
        return "网络连不上 GitHub，先显示本机记录";
      }
      if (name === "OperationError" || name === "InvalidTag" || /decrypt|aes|tag/i.test(message)) {
        return "云端记录是旧暗号，点城市重新同步";
      }
      if (/read (401|403)|write (401|403)/.test(message)) {
        return "城市 token 失效，先显示本机记录";
      }
      return "云端同步失败，先显示本机记录";
    }

    var branchPromise = null;
    function ensureBranch() {
      if (branchPromise) return branchPromise;
      branchPromise = ghFetch("/git/ref/heads/" + encodeURIComponent(sync.branch)).then(function (response) {
        if (response.ok) return true;
        if (response.status !== 404) throw new Error("branch " + response.status);
        return ghFetch("/git/ref/heads/main").then(function (main) {
          if (!main.ok) throw new Error("main " + main.status);
          return main.json();
        }).then(function (data) {
          return ghFetch("/git/refs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ref: "refs/heads/" + sync.branch, sha: data.object.sha })
          });
        }).then(function (response) {
          if (!response.ok && response.status !== 422) throw new Error("create-branch " + response.status);
          return true;
        });
      });
      return branchPromise;
    }

    function saveCloud(snapshot, updated) {
      if (!canSync) return;
      if (saving) { queued = true; return; }
      saving = true;
      setStatus("同步中…", "busy");
      ensureBranch().then(function () {
        return ghFetch(placesPath + "?ref=" + encodeURIComponent(sync.branch) + "&t=" + Date.now());
      }).then(function (response) {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error("read " + response.status);
        return response.json();
      }).then(function (file) {
        return window.Vault.encryptText(JSON.stringify({
          visited: snapshot,
          updated: updated
        }), AAD).then(function (buffer) {
          var body = {
            message: "update places",
            content: bytesToB64(new Uint8Array(buffer)),
            branch: sync.branch
          };
          if (file && file.sha) body.sha = file.sha;
          return ghFetch(placesPath, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          });
        });
      }).then(function (response) {
        if (!response.ok) throw new Error("write " + response.status);
        setStatus("已同步");
      }).catch(function (error) {
        console.warn("[places] cloud write failed", error);
        var text = syncErrorText(error);
        if (text === "云端同步失败，先显示本机记录") text = "已保存到本机，云端同步失败";
        else text = "已保存到本机，" + text.replace("，先显示本机记录", "");
        setStatus(text, "error");
      }).then(function () {
        saving = false;
        if (queued) {
          queued = false;
          saveCloud(Array.from(lit), localUpdated);
        }
      });
    }

    function scheduleSave() {
      if (!canSync || !cloudReady) return;
      setStatus("正在同步…", "busy");
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        saveTimer = null;
        saveCloud(Array.from(lit), localUpdated);
      }, 650);
    }

    function readCloud() {
      if (!canSync) return;
      setStatus("同步中…", "busy");
      ghFetch(placesPath + "?ref=" + encodeURIComponent(sync.branch) + "&t=" + Date.now()).then(function (response) {
        if (response.status === 404) {
          cloudReady = true;
          if (pendingOps.length || (hasLocal && localUpdated > 0)) {
            pendingOps = [];
            scheduleSave();
          }
          setStatus("云端还没有记录");
          return null;
        }
        if (!response.ok) throw new Error("read " + response.status);
        return response.json();
      }).then(function (file) {
        if (!file || !file.sha) return;
        return ghFetch("/git/blobs/" + encodeURIComponent(file.sha)).then(function (response) {
          if (!response.ok) throw new Error("blob " + response.status);
          return response.json();
        }).then(function (blob) {
          var b64 = String(blob.content || "").replace(/\s+/g, "");
          var bytes = b64ToBytes(b64);
          return window.Vault.decryptText(bytes, AAD).then(function (text) {
            var obj = JSON.parse(text);
            var visited = Array.isArray(obj.visited) ? obj.visited : [];
            var updated = Number(obj.updated) || 0;
            var hadOps = pendingOps.length > 0;
            if (!hadOps && hasLocal && localUpdated > updated) {
              cloudReady = true;
              setStatus("本机记录较新，正在同步…", "busy");
              scheduleSave();
              return;
            }
            lit = new Set(visited);
            pendingOps.forEach(function (op) {
              if (op.on) lit.add(op.name); else lit.delete(op.name);
            });
            pendingOps = [];
            cloudReady = true;
            localUpdated = hadOps ? Date.now() : updated;
            hasLocal = true;
            writeLocal(localUpdated);
            paint();
            if (hadOps) {
              setStatus("正在同步…", "busy");
              scheduleSave();
            } else {
              setStatus("已同步");
            }
          });
        });
      }).catch(function (error) {
        console.warn("[places] cloud read failed", error && error.name, error && error.message);
        var name = String((error && error.name) || "");
        var message = String((error && error.message) || "");
        var decryptFailed = name === "OperationError" || name === "InvalidTag" ||
          /decrypt|aes|tag/i.test(message);
        if (decryptFailed) {
          /* The cloud copy cannot be decrypted with the current passphrase.
             Let a normal city click overwrite it with the local record encrypted
             by the current key instead of staying stuck in read-only mode. */
          cloudReady = true;
        }
        setStatus(syncErrorText(error), "error");
      });
    }

    list.textContent = "";
    cities.forEach(function (city) {
      var name = city.name || "";
      if (!name) return;
      var button = document.createElement("button");
      button.type = "button";
      button.className = "city";
      button.dataset.city = name;
      button.setAttribute("aria-pressed", lit.has(name) ? "true" : "false");
      button.setAttribute("aria-label", (lit.has(name) ? "取消点亮 " : "点亮 ") + name);
      if (lit.has(name)) button.classList.add("is-lit");

      var dot = document.createElement("span");
      dot.className = "city__dot";
      dot.setAttribute("aria-hidden", "true");
      var label = document.createElement("span");
      label.className = "city__name";
      label.textContent = name;
      var en = document.createElement("span");
      en.className = "city__en";
      en.textContent = city.en || "";
      button.appendChild(dot);
      button.appendChild(label);
      button.appendChild(en);

      button.addEventListener("click", function () {
        var on = !lit.has(name);
        if (on) lit.add(name); else lit.delete(name);
        if (!cloudReady) pendingOps.push({ name: name, on: on });
        localUpdated = Date.now();
        hasLocal = true;
        writeLocal(localUpdated);
        paint();
        button.classList.remove("is-new");
        if (on) {
          void button.offsetWidth;
          button.classList.add("is-new");
          setTimeout(function () { button.classList.remove("is-new"); }, 700);
        }
        scheduleSave();
      });

      list.appendChild(button);
      buttons.push({ name: name, button: button });
    });
    paint();
    readCloud();
  }

  /* ── Stories + lightbox ───────────────────────────────── */
  function initLightbox() {
    if (!window.Gallery) return;
    state.gallery = new window.Gallery({
      photos: DATA.photos || [],
      lightbox: $("lightbox")
    });
  }

  /* The timeline plus the photo sections are ~20 000 px of DOM.  Building all
     of it before the gate lifts kept the unlock screen frozen for a second or
     two on a phone, so it is built right after the site is on screen: one story
     per task, then the polaroid globe, booth and answer cards. */
  function buildStories(done) {
    if (state.stories || !window.Stories || !$("storyList")) {
      if (done) done();
      return;
    }
    state.stories = new window.Stories({
      stories: DATA.stories || [],
      photos: DATA.photos || [],
      videos: DATA.videos || [],
      list: $("storyList"),
      gallery: state.gallery,
      defer: true
    });
    state.stories.buildAll(function () {
      setupReveal();
      if (state.stories) state.stories.refreshLayout();
      if (done) done();
    });
  }

  function buildAlbums() {
    if (state.albums || !window.Albums) return;
    state.albums = new window.Albums({
      photos: DATA.photos || [],
      polaroids: DATA.polaroids || [],
      photobooth: DATA.photobooth || [],
      answers: DATA.answers || { items: [] },
      wall: $("polaroidWall"),
      booth: $("boothGrid"),
      answerGrid: $("answerGrid"),
      revealAll: $("revealAllAnswers"),
      gallery: state.gallery
    });
    if (state.albums.refresh) state.albums.refresh();
    setupReveal();
    warmPolaroids();
    try { document.body.setAttribute("data-sections-ready", "1"); } catch (e) { /* ignore */ }
  }

  var heavyScheduled = false;

  function scheduleHeavySections() {
    if (heavyScheduled) return;
    heavyScheduled = true;
    var run = function () {
      buildStories(function () { buildAlbums(); });
    };
    // Prepare the letter recording right after the site appears: it is small
    // now (~330 KB) and the visitor usually opens the envelope a few seconds
    // later, so the tap can play immediately.
    setTimeout(function () {
      if (state.letterWarm) state.letterWarm();
    }, 1200);
    // Two frames: the first one paints the hero and starts the gate fade, the
    // second one begins filling in the timeline behind it.
    if (window.requestAnimationFrame) {
      window.requestAnimationFrame(function () { setTimeout(run, 0); });
    } else {
      setTimeout(run, 40);
    }
  }

  /* The polaroid wall is far below the fold.  Pull its encrypted bundle only
     when that section is within about one screen of the viewport, instead of
     competing with the first photos and the gate song at page open. */
  function warmPolaroids() {
    if (!window.Vault || !window.Vault.loadBundle) return;
    var section = document.getElementById("polaroid");
    if (!section || !("IntersectionObserver" in window)) {
      window.Vault.loadBundle();
      return;
    }
    var observer = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          observer.disconnect();
          window.Vault.loadBundle();
          return;
        }
      }
    }, { rootMargin: "1200px 0px" });
    observer.observe(section);
  }

  /* ── Reveal ───────────────────────────────────────────── */
  /* Can be called again after the timeline and the photo sections are built:
     every element is only ever observed once. */
  var revealObserver = null;

  function setupReveal(scope) {
    var root = scope && scope.querySelectorAll ? scope : document;
    var items = root.querySelectorAll(".reveal");
    if (!items.length) return;
    if (reducedMotion || !("IntersectionObserver" in window)) {
      Array.prototype.forEach.call(items, function (item) { item.classList.add("is-visible"); });
      return;
    }
    /* One timeline entry can be far taller than the viewport (the 18-group
       "异地开始" story is ~7900px on a phone).  With a 12% threshold such an
       element can never become 12% visible at once, so it stayed invisible
       forever and the whole stretch showed neither photos nor text.  Any
       intersection is enough: the -7% bottom inset still keeps short blocks
       from animating in until they are properly on screen. */
    if (!revealObserver) {
      revealObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            revealObserver.unobserve(entry.target);
          }
        });
      }, { threshold: 0, rootMargin: "0px 0px -7% 0px" });
    }
    Array.prototype.forEach.call(items, function (item) {
      if (item.__revealWatched) return;
      item.__revealWatched = true;
      revealObserver.observe(item);
    });
    state.revealReady = true;
  }

  /* ── Clock ───────────────────────────────────────────── */
  function initClock() {
    var hourHand = $("clockHour");
    var minuteHand = $("clockMinute");
    var secondHand = $("clockSecond");
    var digital = $("heroClockDigital");
    if (!hourHand || !minuteHand || !secondHand || !digital) return;

    function tick() {
      var now = new Date();
      var h, m, s;
      try {
        var parts = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Shanghai",
          hour: "2-digit", minute: "2-digit", second: "2-digit",
          hourCycle: "h23"
        }).formatToParts(now);
        var map = {};
        for (var i = 0; i < parts.length; i++) map[parts[i].type] = parts[i].value;
        h = parseInt(map.hour, 10) % 24;
        m = parseInt(map.minute, 10);
        s = parseInt(map.second, 10);
      } catch (e) {
        h = now.getHours(); m = now.getMinutes(); s = now.getSeconds();
      }
      var secondAngle = s * 6;
      var minuteAngle = (m + s / 60) * 6;
      var hourAngle = ((h % 12) + m / 60 + s / 3600) * 30;
      hourHand.style.transform = "translateX(-50%) rotate(" + hourAngle.toFixed(2) + "deg)";
      minuteHand.style.transform = "translateX(-50%) rotate(" + minuteAngle.toFixed(2) + "deg)";
      secondHand.style.transform = "translateX(-50%) rotate(" + secondAngle.toFixed(2) + "deg)";
      digital.textContent = (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
    }

    tick();
    setInterval(tick, 1000);
  }

  /* ── Music ────────────────────────────────────────────── */
  function initMusic() {
    if (!window.MusicBox) return;
    var config = DATA.music || {};
    var tracks = (config.tracks || []).filter(function (track) { return track && track.src; });
    var panel = $("musicPanel");
    var panelList = $("musicPanelList");
    var panelNow = $("musicPanelNow");
    var listBtn = $("musicListBtn");
    var nextBtn = $("musicNext");
    var dock = $("musicDock");
    var pauseBtn = $("musicPause");
    var pauseLabel = $("musicPauseLabel");
    var volumeInput = $("musicVolume");
    var volumeValue = $("musicVolumeValue");
    var gateAudio = $("gateMusic");

    function updatePauseButton(playing, loading) {
      if (!pauseBtn) return;
      pauseBtn.classList.toggle("is-playing", !!playing && !loading);
      pauseBtn.setAttribute("aria-busy", loading ? "true" : "false");
      pauseBtn.setAttribute("aria-label", loading ? "正在加载这首歌" : (playing ? "暂停音乐" : "播放音乐"));
      if (pauseLabel) pauseLabel.textContent = loading ? "加载中…" : (playing ? "暂停" : "播放");
    }

    function updatePanelTrack(index, track) {
      if (panelNow) {
        panelNow.textContent = track ? (track.title || "背景音乐") + (track.artist ? " · " + track.artist : "") : "";
      }
      if (panelList) {
        Array.prototype.forEach.call(panelList.children, function (row, i) {
          row.classList.toggle("is-active", i === index);
        });
      }
    }

    state.music = new window.MusicBox({
      mode: config.mode,
      src: config.src,
      tracks: tracks,
      audio: gateAudio || state.unlockAudio,
      context: state.unlockCtx,
      keepFirst: !!gateAudio,
      volume: typeof config.volume === "number" ? config.volume : 0.5,
      duckFactor: typeof config.duckFactor === "number" ? config.duckFactor : 0.3,
      onTrackChange: function (index, track) {
        updatePanelTrack(index, track);
      },
      onStateChange: function (playing, mode, loading) {
        updatePauseButton(playing, loading);
        if (panelNow) {
          if (loading) panelNow.textContent = "正在加载下一首…";
        }
        try {
          document.body.setAttribute("data-music-loading", loading ? "1" : "0");
        } catch (e) { /* ignore */ }
        var btn = $("musicToggle");
        if (!btn) return;
        btn.classList.toggle("is-playing", playing);
        btn.setAttribute("aria-pressed", playing ? "true" : "false");
        btn.setAttribute("aria-label", playing ? "关闭音乐" : "开启音乐");
        var label = btn.querySelector(".music-toggle__text");
        if (label) label.textContent = playing ? "音乐开" : "音乐";
        var heroBtn = $("heroMusic");
        if (heroBtn) heroBtn.textContent = playing ? "音乐已开" : "先放点音乐";
      }
    });

    var savedVolume = null;
    try {
      var volumeStore = safeStorage("localStorage");
      savedVolume = volumeStore ? parseFloat(volumeStore.getItem("weiwei-music-volume")) : null;
    } catch (e) { savedVolume = null; }
    if (!isFinite(savedVolume) || savedVolume < 0 || savedVolume > 1) savedVolume = null;
    var initialVolume = savedVolume == null ? state.music.volume : savedVolume;
    state.music.setVolume(initialVolume);
    if (volumeInput) volumeInput.value = String(Math.round(initialVolume * 100));
    if (volumeValue) volumeValue.textContent = String(Math.round(initialVolume * 100));
    if (volumeInput) {
      volumeInput.addEventListener("input", function () {
        var v = Math.max(0, Math.min(1, Number(volumeInput.value) / 100));
        state.music.setVolume(v);
        if (volumeValue) volumeValue.textContent = String(Math.round(v * 100));
      });
      volumeInput.addEventListener("change", function () {
        try {
          var store = safeStorage("localStorage");
          if (store) store.setItem("weiwei-music-volume", String(state.music.volume));
        } catch (e) { /* ignore */ }
      });
    }

    if (panelList) {
      panelList.textContent = "";
      tracks.forEach(function (track, i) {
        var row = document.createElement("button");
        row.type = "button";
        row.className = "music-track";
        row.dataset.index = String(i);
        var no = document.createElement("span");
        no.className = "music-track__no";
        no.textContent = ("0" + (i + 1)).slice(-2);
        var body = document.createElement("span");
        body.className = "music-track__body";
        var title = document.createElement("span");
        title.className = "music-track__title";
        title.textContent = track.title || "未命名";
        var artist = document.createElement("span");
        artist.className = "music-track__artist";
        artist.textContent = track.artist || "";
        body.appendChild(title);
        body.appendChild(artist);
        row.appendChild(no);
        row.appendChild(body);
        row.addEventListener("click", function () {
          state.music.selectTrack(i, true).catch(function () { /* ignore */ });
          setPanel(false);
        });
        panelList.appendChild(row);
      });
    }
    updatePanelTrack(0, tracks[0] || state.music.currentTrack());

    function setPanel(open) {
      if (!panel || !listBtn) return;
      panel.hidden = !open;
      listBtn.setAttribute("aria-expanded", open ? "true" : "false");
      // Browsing the list is the moment a switch becomes likely: pull the next
      // song in the background so picking it does not wait for 5 MB.
      if (open && state.music && state.music.prefetchNext) state.music.prefetchNext();
    }

    var toggle = $("musicToggle");
    var resumeArmed = true;
    if (toggle) {
      toggle.addEventListener("click", function () {
        if (!state.music.supported()) return;
        resumeArmed = false;
        state.music.toggle();
      });
    }
    if (pauseBtn) {
      pauseBtn.addEventListener("click", function () {
        if (!state.music.supported()) return;
        resumeArmed = false;
        state.music.toggle();
      });
    }
    if (listBtn) {
      listBtn.addEventListener("click", function () {
        setPanel(panel ? panel.hidden : false);
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", function () {
        if (!state.music.supported()) return;
        resumeArmed = false;
        setPanel(false);
        state.music.next(true).catch(function () { /* ignore */ });
      });
    }
    var heroBtn = $("heroMusic");
    if (heroBtn) {
      heroBtn.addEventListener("click", function () {
        if (!state.music.supported()) return;
        resumeArmed = false;
        state.music.start();
      });
    }
    document.addEventListener("click", function (event) {
      if (!panel || panel.hidden) return;
      if (event.target.closest && event.target.closest(".music-dock")) return;
      setPanel(false);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") setPanel(false);
    });

    if (!state.music.supported()) {
      if (dock) dock.hidden = true;
      if (heroBtn) heroBtn.hidden = true;
    }

    // If the browser blocks playback on the submit gesture, the next tap
    // anywhere (except the music controls) quietly resumes it.
    document.addEventListener("pointerdown", function (event) {
      if (!resumeArmed || !state.unlocked || !state.music || musicMuted()) return;
      var target = event.target;
      if (target && target.closest && target.closest(".music-dock, #heroMusic")) return;
      if (state.music.playing) { resumeArmed = false; return; }
      resumeArmed = false;
      state.music.start().catch(function () { /* ignore */ });
    }, { passive: true });

    document.addEventListener("site-video-play", function () {
      resumeArmed = false;
      if (state.music) state.music.duck();
    });

    document.addEventListener("site-video-pause", function () {
      setTimeout(function () {
        var active = Array.prototype.some.call(document.querySelectorAll("video"), function (video) {
          return !video.paused && !video.ended;
        });
        if (!active && state.music) state.music.unduck();
      }, 100);
    });
  }

  function musicMuted() {
    var store = safeStorage("localStorage");
    try { return store && store.getItem("weiwei-muted") === "1"; } catch (e) { return false; }
  }

  /* ── Gate ─────────────────────────────────────────────── */
  var SILENT_WAV_B64 = "UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  function silentWavURL() {
    try {
      var binary = atob(SILENT_WAV_B64);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    } catch (e) {
      return null;
    }
  }

  function startGateMusic() {
    var audio = $("gateMusic");
    if (!audio || state.unlocked || state.gateMusicStarted) return;
    state.gateMusicStarted = true;
    audio.volume = 0.4;
    var played = audio.play();
    if (played && played.catch) {
      played.catch(function () { state.gateMusicStarted = false; });
    }
  }

  function stopGateMusic() {
    var audio = $("gateMusic");
    if (audio) audio.pause();
    state.gateMusicStarted = false;
  }

  function needsAudioContext() {
    // iOS is the only place where the music has to be routed through WebAudio
    // (its <audio>.volume is read-only, so ducking would do nothing there).
    try {
      var nav = window.navigator || {};
      if (/iPad|iPhone|iPod/.test(String(nav.userAgent || ""))) return true;
      return nav.platform === "MacIntel" && Number(nav.maxTouchPoints) > 1;
    } catch (e) {
      return false;
    }
  }

  function primeAudio() {    // Called from a real keystroke/tap on the gate.  It unlocks media
    // playback while the gesture is still active, so the encrypted track can
    // start as soon as the passphrase is verified.
    // The WebAudio context is created here, inside the gesture: iOS will not
    // start one later, and the music is routed through it so its volume can be
    // lowered while a video plays.  The silent file is only needed when the
    // gate song is not already playing.
    try {
      if (needsAudioContext()) {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) {
          if (!state.unlockCtx) state.unlockCtx = new Ctx();
          if (state.unlockCtx.state === "suspended") state.unlockCtx.resume();
        }
      }
    } catch (e) { /* ignore */ }
    var gate = $("gateMusic");
    if (gate && !gate.paused) return;
    try {
      if (!state.unlockAudio) {
        var url = silentWavURL();
        if (url) {
          state.unlockAudio = new Audio(url);
          state.unlockAudio.preload = "auto";
          state.unlockAudio.volume = 0.001;
        }
      }
      if (state.unlockAudio) {
        var played = state.unlockAudio.play();
        if (played && played.catch) played.catch(function () { /* ignore */ });
      }
    } catch (e) { /* ignore */ }
  }

  function bindGate() {
    var form = $("gateForm");
    if (!form) return;
    var input = $("passphrase");
    var error = $("gateError");
    var submitBtn = form.querySelector('button[type="submit"]');
    var idleLabel = submitBtn ? submitBtn.textContent : "";
    // The button starts disabled so that a native form submit cannot happen
    // before this handler exists (with deferred scripts the gate can already
    // be painted while the JS is still downloading; an unhandled Enter would
    // reload the page with the passphrase in the URL).
    if (submitBtn) submitBtn.disabled = false;
    var busy = false;
    var messages = [
      "暗号不对，再试一次。",
      "还是不对，慢慢想。",
      "再试一次？"
    ];

    function setBusy(value) {
      busy = !!value;
      form.setAttribute("aria-busy", busy ? "true" : "false");
      if (submitBtn) {
        submitBtn.disabled = busy;
        submitBtn.textContent = busy ? "正在打开…" : idleLabel;
      }
    }

    function fail(message) {
      if (error) error.textContent = message;
      form.classList.remove("is-shaking");
      void form.offsetWidth;
      form.classList.add("is-shaking");
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (busy) return;
      var value = normalizePassphrase(input ? input.value : "");
      if (!value) {
        if (error) error.textContent = "先输入暗号再进场。";
        return;
      }
      if (!window.Vault || !window.Vault.supported()) {
        if (error) error.textContent = "这个浏览器打不开，请换手机自带浏览器或 Chrome / Safari。";
        return;
      }
      if (error) error.textContent = "";
      startGateMusic();
      primeAudio();
      setBusy(true);
      window.Vault.unlock(value).then(function (data) {
        return openSite(data, true);
      }).then(function () {
        setBusy(false);
        if (input) input.value = "";
      }).catch(function (err) {
        setBusy(false);
        if (err && err.message === "bad-passphrase") {
          state.attempts += 1;
          fail(messages[Math.min(state.attempts - 1, messages.length - 1)]);
          if (input) input.select();
        } else {
          fail("网络不太好，再试一次。");
        }
      });
    });

    if (input) {
      input.addEventListener("input", primeAudio, { once: true });
      setTimeout(function () { input.focus(); }, 600);
    }

    var gate = $("gate");
    if (gate) {
      gate.addEventListener("pointerdown", startGateMusic, true);
      gate.addEventListener("keydown", startGateMusic, true);
    }
  }

  function unlock(withGesture) {
    if (state.unlocked) return;
    state.unlocked = true;
    var gate = $("gate");
    var site = $("site");
    document.documentElement.classList.remove("no-js");
    document.body.classList.remove("is-locked");
    document.body.classList.add("is-unlocked");
    if (gate) gate.setAttribute("aria-hidden", "true");
    if (site) site.hidden = false;
    if (state.albums) state.albums.refresh();
    if (state.stories) state.stories.refreshLayout();
    window.scrollTo(0, 0);
    updateNumbers();
    scheduleClock();
    setupReveal();
    setTimeout(function () {
      if (gate) gate.hidden = true;
      var main = $("main");
      if (main) {
        main.setAttribute("tabindex", "-1");
        main.focus({ preventScroll: true });
      }
    }, reducedMotion ? 40 : 1200);
  }

  function armMusicGesture() {
    if (state.musicGestureArmed) return;
    state.musicGestureArmed = true;
    var retry = function () {
      document.removeEventListener("pointerdown", retry, true);
      document.removeEventListener("keydown", retry, true);
      state.musicGestureArmed = false;
      if (state.music && !state.music.playing && !musicMuted()) {
        state.music.start().catch(function () { /* ignore */ });
      }
    };
    document.addEventListener("pointerdown", retry, true);
    document.addEventListener("keydown", retry, true);
  }

  /* ── Letter / cake / ending ───────────────────────────── */
  function initLetterAudio() {
    var audio = $("letterAudio");
    var wrap = $("letterAudioWrap");
    var btn = $("letterAudioBtn");
    var label = $("letterAudioLabel");
    var time = $("letterAudioTime");
    var bar = $("letterAudioBar");
    var conf = (DATA.letter && DATA.letter.audio) || null;
    var parts = [];
    if (conf && conf.segments && conf.segments.length) parts = conf.segments.slice();
    else if (conf && conf.src) parts = [conf.src];
    if (!audio || !wrap || !btn || !label || !time || !bar || !parts.length) {
      if (wrap) wrap.hidden = true;
      return;
    }
    var offsets = [];
    var total = 0;
    for (var p = 0; p < parts.length; p++) {
      offsets.push(total);
      total += (conf.segmentDurations && conf.segmentDurations[p]) || 0;
    }
    if (!total) total = conf.duration || 0;

    var partIndex = 0;
    var advancing = false;
    var loading = false;
    var idleLabel = label.textContent;
    audio.preload = "none";
    wrap.hidden = false;

    function fmt(seconds) {
      if (!isFinite(seconds) || seconds < 0) seconds = 0;
      var m = Math.floor(seconds / 60);
      var s = Math.floor(seconds % 60);
      return m + ":" + (s < 10 ? "0" : "") + s;
    }
    function update() {
      var current = (offsets[partIndex] || 0) + (audio.currentTime || 0);
      var pct = total ? Math.min(100, current / total * 100) : 0;
      bar.style.width = pct + "%";
      time.textContent = fmt(current) + " / " + fmt(total);
    }

    /* The recording is split into small parts (5 s + ~12 s each, 48 kbit/s
       mono).  The first part is ~30 KB, so playback can start almost at once;
       the next part is fetched while the current one plays. */
    function warm() {
      if (audio.getAttribute("src") || loading) return;
      if (!window.Vault) return;
      var prep = window.Vault.prefetchAudio || window.Vault.audioURL;
      if (!prep) return;
      prep(parts[0]).catch(function () { /* the click tries again */ });
      if (parts[1]) prep(parts[1]).catch(function () { /* tried again later */ });
    }

    function start() {
      document.dispatchEvent(new CustomEvent("site-video-play"));
      var played = audio.play();
      if (played && played.catch) {
        played.catch(function () { label.textContent = "再点一下播放"; });
      }
    }

    function loadPart(index) {
      partIndex = index;
      var ready = window.Vault && window.Vault.audioURL
        ? window.Vault.audioURL(parts[index])
        : Promise.resolve(parts[index]);
      return ready.then(function (url) {
        loading = false;
        btn.removeAttribute("aria-busy");
        audio.src = url;
        audio.load();
        if (index + 1 < parts.length && window.Vault && window.Vault.prefetchAudio) {
          window.Vault.prefetchAudio(parts[index + 1]).catch(function () { /* next try on demand */ });
        }
        return index;
      });
    }

    btn.addEventListener("click", function () {
      if (loading) return;
      if (!audio.paused) {
        audio.pause();
        return;
      }
      if (audio.getAttribute("src")) {
        start();
        return;
      }
      loading = true;
      btn.setAttribute("aria-busy", "true");
      label.textContent = "正在准备…";
      loadPart(0).then(function () { start(); }).catch(function () {
        loading = false;
        btn.removeAttribute("aria-busy");
        label.textContent = "网络慢，再点一次";
        setTimeout(function () {
          if (audio.paused && label.textContent === "网络慢，再点一次") label.textContent = idleLabel;
        }, 4000);
      });
    });

    state.letterWarm = warm;
    audio.addEventListener("play", function () {
      btn.classList.add("is-playing");
      btn.setAttribute("aria-pressed", "true");
      label.textContent = "暂停";
    });
    audio.addEventListener("pause", function () {
      if (advancing) return;
      btn.classList.remove("is-playing");
      btn.setAttribute("aria-pressed", "false");
      label.textContent = audio.ended ? "再听一遍" : (audio.currentTime > 0 ? "继续听" : idleLabel);
      document.dispatchEvent(new CustomEvent("site-video-pause"));
    });
    audio.addEventListener("ended", function () {
      if (partIndex + 1 < parts.length) {
        advancing = true;
        loadPart(partIndex + 1).then(function () {
          advancing = false;
          start();
        }).catch(function () {
          advancing = false;
          label.textContent = "网络慢，再点一次";
          btn.classList.remove("is-playing");
          btn.setAttribute("aria-pressed", "false");
          document.dispatchEvent(new CustomEvent("site-video-pause"));
        });
        return;
      }
      btn.classList.remove("is-playing");
      btn.setAttribute("aria-pressed", "false");
      label.textContent = "再听一遍";
      bar.style.width = "100%";
      document.dispatchEvent(new CustomEvent("site-video-pause"));
    });
    audio.addEventListener("timeupdate", update);
    audio.addEventListener("loadedmetadata", update);
    update();
  }

  function initLetterView() {
    var view = $("letterView");
    var text = $("letterText");
    var scan = $("letterScan");
    var scanImg = $("letterScanImg");
    var scanLink = $("letterScanLink");
    var textBtn = $("letterViewText");
    var handBtn = $("letterViewHand");
    if (!view || !text || !scan || !textBtn || !handBtn || view.hidden) return;

    function setMode(hand) {
      scan.hidden = !hand;
      text.hidden = hand;
      textBtn.classList.toggle("is-active", !hand);
      handBtn.classList.toggle("is-active", hand);
      textBtn.setAttribute("aria-pressed", hand ? "false" : "true");
      handBtn.setAttribute("aria-pressed", hand ? "true" : "false");
      // Show the handwriting immediately on request instead of waiting for the
      // lazy observer to notice the now-visible image.
      if (hand && scanImg && !scanImg.getAttribute("src") && scanImg.dataset.src && window.Vault) {
        window.Vault.image(scanImg, scanImg.dataset.src, { immediate: true });
      }
    }

    // Warm the page scan while the letter is being read, so switching to 手写
    // does not start the download from zero.
    var handPath = scanImg ? scanImg.dataset.src : "";
    state.letterImageWarm = function () {
      if (!handPath || !window.Vault) return;
      var prep = window.Vault.prefetchQueued || window.Vault.prefetch;
      if (prep) prep(handPath).catch(function () { /* the tap tries again */ });
      if (scanLink && scanLink.dataset.vaultPath && window.Vault.link) {
        window.Vault.link(scanLink, scanLink.dataset.vaultPath);
      }
    };

    textBtn.addEventListener("click", function () { setMode(false); });
    handBtn.addEventListener("click", function () { setMode(true); });
  }

  function bindLetter() {
    var btn = $("openLetter");
    var paper = $("letterPaper");
    if (!btn || !paper) return;
    btn.addEventListener("click", function () {
      var rect = btn.getBoundingClientRect();
      btn.hidden = true;
      paper.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      paper.setAttribute("tabindex", "-1");
      if (state.letterWarm) state.letterWarm();
      if (state.letterImageWarm) state.letterImageWarm();
      setTimeout(function () {
        burstConfetti({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height * 0.42,
          count: 220,
          power: 1.15,
          spread: 1.3
        });
      }, 120);
      setTimeout(function () {
        paper.focus({ preventScroll: true });
        paper.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
      }, 30);
    });
  }

  function bindCake() {
    var btn = $("blowBtn");
    if (!btn) return;
    btn.addEventListener("click", function () {
      if (state.blown) return;
      state.blown = true;
      btn.classList.add("is-blown");
      btn.setAttribute("aria-label", "蜡烛已吹灭");
      var wish = $("cakeWish");
      var after = $("cakeAfter");
      if (wish) wish.hidden = false;
      if (after) after.hidden = false;
      burstConfetti();
    });
  }

  function bindEnding() {
    var replay = $("replay");
    if (replay) {
      replay.addEventListener("click", function () {
        window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
        var hero = document.querySelector(".hero");
        if (hero) {
          hero.setAttribute("tabindex", "-1");
          setTimeout(function () { hero.focus({ preventScroll: true }); }, reducedMotion ? 0 : 550);
        }
      });
    }

    var copy = $("copyLink");
    if (copy) {
      copy.addEventListener("click", function () {
        var url = (DATA.meta && DATA.meta.siteUrl) || location.href.split("#")[0];
        copyText(url).then(function (ok) {
          var old = copy.textContent;
          copy.textContent = ok ? "已复制" : "复制失败";
          setTimeout(function () { copy.textContent = old; }, 1600);
        });
      });
    }
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    try {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch (e) {
      return false;
    }
  }

  /* ── Confetti ─────────────────────────────────────────── */
  function burstConfetti(options) {
    if (reducedMotion) return;
    options = options || {};
    var canvas = $("confetti");
    if (!canvas) return;
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    canvas.hidden = false;

    var colors = ["#f3e7d3", "#c9837a", "#e6c48f", "#c7a15c", "#e3a79c", "#f7eddd", "#f6d7ae", "#d8a39e"];
    var count = options.count || 140;
    var originX = typeof options.x === "number" ? options.x : window.innerWidth * 0.5;
    var originY = typeof options.y === "number" ? options.y : window.innerHeight * 0.42;
    var power = options.power || 1;
    var spread = options.spread || 1;
    var pieces = [];
    for (var i = 0; i < count; i++) {
      var size = 4 + Math.random() * 6;
      pieces.push({
        x: originX + (Math.random() - 0.5) * 150 * spread,
        y: originY + (Math.random() - 0.5) * 70,
        vx: (Math.random() - 0.5) * 9 * power,
        vy: (-Math.random() * 10 - 4) * power,
        w: size * (0.65 + Math.random() * 1.0),
        h: size * (0.45 + Math.random() * 0.35),
        color: colors[Math.floor(Math.random() * colors.length)],
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.26,
        life: 1
      });
    }

    cancelAnimationFrame(state.confettiRaf);
    function frame() {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      var alive = 0;
      for (var i = 0; i < pieces.length; i++) {
        var p = pieces[i];
        if (p.life <= 0) continue;
        alive++;
        p.vy += 0.16;
        p.vx *= 0.995;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.life -= 0.006;
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (alive > 0) {
        state.confettiRaf = requestAnimationFrame(frame);
      } else {
        canvas.hidden = true;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    }
    state.confettiRaf = requestAnimationFrame(frame);
  }

  /* ── Init ─────────────────────────────────────────────── */
  function openSite(data, withGesture) {
    var site = $("site");
    if (!site) return Promise.reject(new Error("missing-site"));
    var ready = state.shellReady ? Promise.resolve() : window.Vault.shell().then(function (html) {
      site.innerHTML = html;
      state.shellReady = true;
    });
    return ready.then(function () {
      boot(data, !!withGesture);
      unlock(!!withGesture);
      scheduleHeavySections();
    });
  }

  function boot(data, withGesture) {
    if (state.booted) return;
    state.booted = true;
    DATA = data || {};
    try {
      state.today = getToday();
      initMusic();
      // Start right after the music UI exists, before the heavy gallery
      // build, so the submit gesture is still fresh.
      if (withGesture && state.music && !musicMuted()) {
        state.music.start().catch(function () { armMusicGesture(); });
      }
      hydrate();
      renderNumbers();
      renderPlaces();
      initLightbox();
      initLetterAudio();
      initLetterView();
      bindLetter();
      bindCake();
      bindEnding();
      initClock();
      document.documentElement.classList.remove("no-js");
      prefetchMusic();
    } catch (error) {
      console.error(error);
      document.documentElement.classList.remove("no-js");
    }
  }

  function prefetchMusic() {
    if (!window.Vault || !DATA) return;
    // Nothing to warm up here: the first track streams from the public gate
    // file and is adopted at the same playback position, later tracks are
    // fetched when they are selected, and the letter recording (~900 KB) is
    // only fetched when she presses play on it.  Pulling it now used to take
    // bandwidth away from the timeline photos right after unlocking.
  }

  function init() {
    try {
      state.today = getToday();
      bindGate();
      startGateMusic();
      if (window.Vault && window.Vault.prefetchShell) {
        window.Vault.prefetchShell().catch(function () { /* unlock retries */ });
      }
      scheduleDataPrefetch();
      prefetchLetterFile();
      document.documentElement.classList.remove("no-js");
      if (!window.Vault || !window.Vault.supported()) {
        var error = $("gateError");
        if (error) error.textContent = "这个浏览器打不开，请换手机自带浏览器或 Chrome / Safari。";
      }
    } catch (error) {
      console.error(error);
      document.documentElement.classList.remove("no-js");
    }
  }

  /* The build writes the letter recording's ciphertext URL into a meta tag so
     the gate can pull it while the visitor reads the ticket.  Once it is in the
     HTTP cache, the unlock-time fetch is a cache hit and "听这封信" plays at
     once even on a slow link. */
  function prefetchLetterFile() {
    var metas = document.querySelectorAll('meta[name="letter-audio"]');
    if (!metas.length || !window.fetch) return;
    var urls = [];
    Array.prototype.forEach.call(metas, function (meta) {
      var url = meta.getAttribute("content");
      if (url) urls.push(url);
    });
    if (!urls.length) return;
    setTimeout(function () {
      urls.forEach(function (url) {
        fetch(url, { priority: "low" }).then(function (response) {
          if (!response.ok) return null;
          return response.arrayBuffer();
        }).catch(function () { /* the click will try again */ });
      });
    }, 600);
  }

  /* The content payload is only ~80 KB of ciphertext, but it used to compete
     with the gate song's first buffer, which is what made the music stutter.
     Now: if the song is not playing yet (the normal case right after load)
     the payload is taken straight away, so the unlock spinner has nothing to
     download; if the song is already playing, the payload waits until the song
     is a comfortable way ahead. */
  function scheduleDataPrefetch() {
    if (!window.Vault || !window.Vault.prefetchData) return;
    var audio = $("gateMusic");
    var started = false;
    var ahead = 12;
    var fallback = null;

    function go() {
      if (started) return;
      started = true;
      if (fallback) clearTimeout(fallback);
      window.Vault.prefetchData().catch(function () { /* unlock will retry */ });
    }

    if (!audio) {
      go();
      return;
    }

    function playing() {
      return !audio.paused && audio.currentTime > 0;
    }

    function check() {
      if (started || !playing()) return;
      var ranges = audio.buffered;
      if (!ranges.length) return;
      if (ranges.end(ranges.length - 1) - audio.currentTime >= ahead) {
        audio.removeEventListener("progress", check);
        audio.removeEventListener("timeupdate", check);
        go();
      }
    }

    if (!playing()) {
      // Nothing is streaming yet, so there is no buffer to protect.
      go();
      return;
    }
    audio.addEventListener("progress", check);
    audio.addEventListener("timeupdate", check);
    check();
    fallback = setTimeout(go, 20000);
  }

  /* The key is memory-only.  Clear it when leaving, and never re-show a
     bfcache snapshot of the unlocked page. */
  window.addEventListener("pagehide", function () {
    if (window.Vault) window.Vault.forget();
  });
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) window.location.reload();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
