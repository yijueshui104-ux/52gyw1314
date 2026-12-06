/* Vault: passphrase unlock + on-demand decryption of the private content.

   Published build contains only ciphertext:
     crypto.json          salt / iterations / canary / keyId / dataHash
     data.enc             encrypted window.SITE_DATA payload
     assets/e/<sha>.bin   encrypted media, sha256 of the original path

   Everything below runs in the browser after the passphrase is known. */
(function (root) {
  "use strict";

  var STORE_KEY = "weiwei-key-v2";
  var CFG = null;
  var KEY = null;
  var KEY_ID = "";
  var cache = Object.create(null);
  var shellText = null;
  var HASHES = null;
  var dataCipher = null;
  var dataCipherPromise = null;
  var dataPlainCipher = null;
  var dataPlainCipherPromise = null;
  var shellCipher = null;
  var shellCipherPromise = null;
  var bundleMap = null;
  var bundlePromise = null;
  var bundleEls = [];
  var queue = [];
  var active = 0;
  var MAX_PARALLEL = 8;
  var observer = null;

  /* Older builds stored the raw AES key in sessionStorage so a reload could
     reopen the vault.  That made any reused/shared browser tab a way in
     without the passphrase.  The key now lives in this page's memory only. */
  function purgeLegacyKey() {
    try { root.sessionStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
  }

  purgeLegacyKey();

  var MIME = {
    webp: "image/webp",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    svg: "image/svg+xml",
    avif: "image/avif",
    mp4: "video/mp4",
    m4v: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    aac: "audio/aac",
    wav: "audio/wav",
    ogg: "audio/ogg"
  };

  var encoder = new TextEncoder();
  var decoder = new TextDecoder();

  function utf8(text) {
    return encoder.encode(text);
  }

  function b64ToBytes(value) {
    var binary = atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function bytesToB64(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return btoa(out);
  }

  function normalizePassphrase(value) {
    var text = String(value == null ? "" : value);
    if (text.normalize) text = text.normalize("NFKC");
    return text.replace(/\s+/g, "");
  }

  function normalizePath(value) {
    var text = String(value == null ? "" : value).trim();
    if (!text) return "";
    try {
      if (text.indexOf(root.location.origin + "/") === 0) {
        text = text.slice(root.location.origin.length + 1);
      }
    } catch (e) { /* ignore */ }
    text = text.replace(/[?#].*$/, "");
    text = text.replace(/^\.?\//, "");
    return text;
  }

  function isAsset(path) {
    return /^assets\//.test(path);
  }

  function mimeOf(path) {
    var match = /\.([a-z0-9]+)$/i.exec(path);
    return (match && MIME[match[1].toLowerCase()]) || "application/octet-stream";
  }

  function supported() {
    return !!(root.crypto && root.crypto.subtle && root.isSecureContext !== false);
  }

  function sha256Hex(text) {
    return root.crypto.subtle.digest("SHA-256", utf8(text)).then(function (buffer) {
      var bytes = new Uint8Array(buffer);
      var out = "";
      for (var i = 0; i < bytes.length; i++) out += ("0" + bytes[i].toString(16)).slice(-2);
      return out;
    });
  }

  /* ── Concurrency-limited fetch + decrypt ───────────────── */
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  /* fetchRetry's timer stops when the headers arrive; a body that stalls
     halfway would otherwise leave a video in "loading" forever. */
  function readBody(response, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error("body-timeout"));
      }, timeoutMs || 60000);
      response.arrayBuffer().then(function (buffer) {
        clearTimeout(timer);
        resolve(buffer);
      }, function (error) {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function fetchRetry(url, options, attempts, timeoutMs) {
    attempts = attempts || 3;
    timeoutMs = timeoutMs || 60000;
    var controller = root.AbortController ? new root.AbortController() : null;
    var opts = options || {};
    if (controller) {
      opts = {};
      for (var key in options) {
        if (Object.prototype.hasOwnProperty.call(options, key)) opts[key] = options[key];
      }
      opts.signal = controller.signal;
    }
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, timeoutMs);
    return fetch(url, opts).then(function (response) {
      clearTimeout(timer);
      if (response.ok) return response;
      if (response.status >= 500 && attempts > 1) {
        return sleep(450).then(function () {
          return fetchRetry(url, options, attempts - 1, timeoutMs);
        });
      }
      throw new Error("HTTP " + response.status + " / " + url);
    }, function (error) {
      clearTimeout(timer);
      if (attempts > 1) {
        return sleep(800).then(function () {
          return fetchRetry(url, options, attempts - 1, timeoutMs);
        });
      }
      throw error;
    });
  }

  function pump() {
    while (active < MAX_PARALLEL && queue.length) {
      var job = queue.shift();
      active += 1;
      job();
    }
  }

  function release() {
    active = Math.max(0, active - 1);
    pump();
  }

  function withSlot(task, priority) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = null;
      function finish(fn, value) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        release();
        fn(value);
      }
      var run = function () {
        var running;
        try {
          running = task();
        } catch (err) {
          finish(reject, err);
          return;
        }
        // A stalled response body must not hold the whole queue forever.
        timer = setTimeout(function () {
          finish(reject, new Error("media-timeout"));
        }, 65000);
        running.then(function (value) {
          finish(resolve, value);
        }, function (err) {
          finish(reject, err);
        });
      };
      if (priority) queue.unshift(run);
      else queue.push(run);
      pump();
    });
  }

  /* One attempt = headers + body under a single deadline.  A stalled body used
     to hold a queue slot until the 65 s watchdog and then fail the photo; on a
     flaky link most of those stalls are one bad stream, and asking again (with
     a different query so it does not queue behind the same stuck response)
     usually lands on a fast connection. */
  function fetchBuffer(url, attempts, deadlineMs, options) {
    var attempt = 0;
    function once() {
      attempt += 1;
      var target = attempt > 1 ? url + (url.indexOf("?") >= 0 ? "&" : "?") + "r=" + attempt : url;
      return fetchRetry(target, options || {}, 1, deadlineMs).then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status + " / " + target);
        return readBody(response, deadlineMs);
      }).catch(function (error) {
        if (attempt >= attempts) throw error;
        return sleep(300).then(once);
      });
    }
    return once();
  }

  /* Read the body while it is arriving: keep waiting as long as bytes keep
     coming, and give up only after the stream has been silent for idleMs (a
     slow phone link can take a minute for the letter recording, but a dead
     stream should not hang for that long). */
  function joinChunks(chunks, size) {
    var out = new Uint8Array(size);
    var offset = 0;
    for (var i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return out.buffer;
  }

  function readBodyLazy(response, idleMs, totalMs) {
    if (!response.body || typeof response.body.getReader !== "function") {
      return readBody(response, totalMs || idleMs);
    }
    return new Promise(function (resolve, reject) {
      var reader = response.body.getReader();
      var chunks = [];
      var received = 0;
      var idleTimer = null;
      var totalTimer = null;
      var settled = false;

      function stop(error) {
        if (settled) return;
        settled = true;
        clearTimeout(idleTimer);
        clearTimeout(totalTimer);
        try { reader.cancel(); } catch (e) { /* ignore */ }
        if (error) reject(error);
        else resolve(joinChunks(chunks, received));
      }

      function bump() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(function () { stop(new Error("body-stalled")); }, idleMs);
      }

      totalTimer = setTimeout(function () { stop(new Error("body-timeout")); }, totalMs || (idleMs * 8));
      bump();

      function pump() {
        reader.read().then(function (result) {
          if (settled) return;
          if (result.done) { stop(null); return; }
          if (result.value && result.value.byteLength) {
            chunks.push(result.value);
            received += result.value.byteLength;
            bump();
          }
          pump();
        }, function (error) { stop(error); });
      }
      pump();
    });
  }

  /* One attempt = headers + body; a stall (not a slow-but-moving download)
     ends the attempt and the next one starts a fresh request. */
  function fetchBuffer(url, attempts, idleMs, options, totalMs) {
    var attempt = 0;
    function once() {
      attempt += 1;
      var target = attempt > 1 ? url + (url.indexOf("?") >= 0 ? "&" : "?") + "r=" + attempt : url;
      return fetchRetry(target, options || {}, 1, idleMs).then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status + " / " + target);
        return readBodyLazy(response, idleMs, totalMs || idleMs * 4);
      }).catch(function (error) {
        if (attempt >= attempts) throw error;
        return sleep(300).then(once);
      });
    }
    return once();
  }

  function fetchCipher(path, priority, direct) {
    var task = function () {
      var known = HASHES && HASHES[path];
      var hashPromise = known ? Promise.resolve(known) : sha256Hex(path);
      return hashPromise.then(function (hash) {
        var url = "assets/e/" + hash + ".bin?k=" + encodeURIComponent(KEY_ID);
        // The file name only depends on the path, so a rebuilt video would keep
        // its old URL and a phone could keep serving the previous ciphertext out
        // of its cache.  The build stamps every media URL with a version that
        // changes whenever any file does.
        if (CFG && CFG.mediaVersion) url += "&v=" + encodeURIComponent(CFG.mediaVersion);
        var fetchOpts = { credentials: "same-origin" };
        if (direct) fetchOpts.priority = "high";
        // A thumbnail gets two 20 s attempts.  Something the visitor asked for
        // (a video, the ~900 KB letter recording) may legitimately take a
        // minute on a slow link: it is allowed to keep going as long as bytes
        // arrive, and only a silent stream aborts the attempt.
        return direct
          ? fetchBuffer(url, 3, 20000, fetchOpts, 300000)
          : fetchBuffer(url, 2, 20000, fetchOpts, 60000);
      }).then(function (buffer) {
        var bytes = new Uint8Array(buffer);
        var iv = bytes.subarray(0, 12);
        var cipher = bytes.subarray(12);
        return root.crypto.subtle.decrypt({
          name: "AES-GCM",
          iv: iv,
          additionalData: utf8(path),
          tagLength: 128
        }, KEY, cipher);
      });
    };
    // User-initiated video/audio must not wait behind a queue full of
    // lazy image requests.
    return direct ? task() : withSlot(task, priority);
  }

  function mediaURL(path, priority, direct) {
    path = normalizePath(path);
    if (!path) return Promise.reject(new Error("empty path"));
    if (!isAsset(path)) return Promise.resolve(path);
    if (cache[path]) return cache[path];
    if (!KEY) return Promise.reject(new Error("locked"));

    var promise = fetchCipher(path, priority, direct).then(function (plain) {
      var url = root.URL.createObjectURL(new Blob([plain], { type: mimeOf(path) }));
      cache[path] = Promise.resolve(url);
      return url;
    }).catch(function (error) {
      if (cache[path] === promise) delete cache[path];
      console.warn("[vault] 解密失败：" + path, error);
      throw error;
    });
    cache[path] = promise;
    return promise;
  }

  function prefetch(path) {
    return mediaURL(path).catch(function () { return null; });
  }

  /* ── Lazily bind media elements ────────────────────────── */
  /* Cross-check for the browser's own lazy loading: the <img> may not report
     itself as intersecting until it is inside the viewport, so whenever the
     page scrolls we also start any pending loader that is already near the
     screen. */
  var scrollBound = false;

  function bindScrollLoader() {
    if (scrollBound || !root.document) return;
    scrollBound = true;
    var scheduled = false;
    function sweep() {
      scheduled = false;
      if (!observer || !observer.__vaultPending) return;
      var pending = observer.__vaultPending;
      var vh = root.innerHeight || 800;
      var vw = root.innerWidth || 1200;
      pending.forEach(function (el) {
        if (!el.isConnected || !el.__vaultLoader) {
          pending.delete(el);
          return;
        }
        var rect = el.getBoundingClientRect();
        var nearY = rect.bottom > -550 && rect.top < vh + 550;
        // A horizontal photo strip can contain dozens of images that are all
        // vertically on screen but far to the right.  Without this check the
        // sweep would decrypt the whole strip at once.
        var nearX = rect.right > -600 && rect.left < vw + 600;
        var visible = rect.width > 0 && rect.height > 0;
        if (nearY && nearX && visible) {
          var loader = el.__vaultLoader;
          el.__vaultLoader = null;
          pending.delete(el);
          loader();
        }
      });
    }
    root.addEventListener("scroll", function () {
      if (!scheduled) {
        scheduled = true;
        root.requestAnimationFrame ? root.requestAnimationFrame(sweep) : setTimeout(sweep, 100);
      }
    }, { passive: true });
  }

  function getObserver() {
    if (!observer) {
      observer = new root.IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var entry = entries[i];
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          if (observer.__vaultPending) observer.__vaultPending.delete(entry.target);
          var loader = entry.target.__vaultLoader;
          if (loader) {
            entry.target.__vaultLoader = null;
            loader();
          }
        }
      }, { rootMargin: "450px 300px" });
      observer.__vaultPending = new root.Set();
      bindScrollLoader();
    }
    return observer;
  }

  function applySource(el, path, token) {
    mediaURL(path, true).then(function (url) {
      if (el.__vaultToken === token) el.src = url;
    }).catch(function () {
      if (el.__vaultToken === token) el.classList.add("is-vault-missing");
    });
  }

  function applyPoster(el, path, token) {
    mediaURL(path, true).then(function (url) {
      if (el.__vaultToken === token) el.poster = url;
    }).catch(function () {
      if (el.__vaultToken === token) el.classList.add("is-vault-missing");
    });
  }

  function applyBundleEntry(entry, map) {
    var el = entry.el;
    if (el.__vaultToken !== entry.token) return;
    if (map && map[entry.path]) {
      if (entry.kind === "poster") el.poster = map[entry.path];
      else el.src = map[entry.path];
      return;
    }
    if (entry.kind === "poster") applyPoster(el, entry.path, entry.token);
    else applySource(el, entry.path, entry.token);
  }

  function loadBundle() {
    if (bundlePromise) return bundlePromise;
    if (!KEY) return Promise.resolve(null);
    var controller = root.AbortController ? new root.AbortController() : null;
    var opts = { cache: "no-store" };
    if (controller) opts.signal = controller.signal;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 60000);
    bundlePromise = fetch("polaroids.enc", opts).then(function (response) {
      clearTimeout(timer);
      if (!response.ok) throw new Error("polaroids.enc " + response.status);
      return response.arrayBuffer();
    }).then(function (buffer) {
      var bytes = new Uint8Array(buffer);
      return root.crypto.subtle.decrypt({
        name: "AES-GCM",
        iv: bytes.subarray(0, 12),
        additionalData: utf8("polaroid-bundle-v1"),
        tagLength: 128
      }, KEY, bytes.subarray(12));
    }).then(function (plainBuffer) {
      var plain = new Uint8Array(plainBuffer);
      var headerLen = new DataView(plain.buffer).getUint32(0);
      var header = JSON.parse(decoder.decode(plain.subarray(4, 4 + headerLen)));
      var body = plain.subarray(4 + headerLen);
      var map = Object.create(null);
      (header.items || []).forEach(function (item) {
        map[item.p] = root.URL.createObjectURL(
          new Blob([body.subarray(item.o, item.o + item.l)], { type: mimeOf(item.p) })
        );
      });
      bundleMap = map;
      var pending = bundleEls;
      bundleEls = [];
      pending.forEach(function (entry) { applyBundleEntry(entry, map); });
      return map;
    }).catch(function (error) {
      clearTimeout(timer);
      console.warn("[vault] 拍立得合集解密失败", error);
      bundleMap = Object.create(null);
      var pending = bundleEls;
      bundleEls = [];
      pending.forEach(function (entry) { applyBundleEntry(entry, null); });
      return bundleMap;
    });
    return bundlePromise;
  }

  function bindLazy(el, path, kind, immediate, options) {
    path = normalizePath(path);
    if (!path) return;
    if (!isAsset(path)) {
      if (kind === "poster") el.poster = path;
      else el.src = path;
      return;
    }
    var token = (el.__vaultToken || 0) + 1;
    el.__vaultToken = token;
    if (options && options.bundle) {
      var entry = { el: el, path: path, kind: kind, token: token };
      if (bundleMap) {
        applyBundleEntry(entry, bundleMap);
        return;
      }
      el.__vaultBundleEntry = entry;
      bundleEls.push(entry);
      // Wait for the polaroid section (or the first visible polaroid) before
      // pulling the ~1 MB bundle.  When it resolves, every queued polaroid
      // gets its blob URL at once.
      if (!("IntersectionObserver" in root)) {
        loadBundle();
        return;
      }
      el.__vaultLoader = function () { loadBundle(); };
      getObserver().__vaultPending.add(el);
      getObserver().observe(el);
      return;
    }
    var load = function () {
      if (kind === "poster") applyPoster(el, path, token);
      else applySource(el, path, token);
    };
    if (immediate || !("IntersectionObserver" in root)) {
      load();
      return;
    }
    el.__vaultLoader = load;
    getObserver().__vaultPending.add(el);
    getObserver().observe(el);
  }

  function image(el, path, options) {
    bindLazy(el, path, "src", !!(options && options.immediate), options);
  }

  function poster(el, path, options) {
    bindLazy(el, path, "poster", !!(options && options.immediate), options);
  }

  /* ── Streamed video (MediaSource) ──────────────────────── */
  /* A whole clip has to be decrypted before a plain blob source can play.  The
     build also cuts each clip into ~1 s pieces; feeding those to MediaSource
     lets playback start after a few pieces (~100 KB) instead of the whole file.
     Browsers without MediaSource (older iOS) keep the old path.

     The pieces are pulled several ahead of the playhead with a few requests in
     flight.  Asking for the next piece only after the previous one was
     appended meant it had to arrive within one second of playback; on a slow
     phone link that never happens, and the clip looked like "plays one second
     then freezes for good". */
  var STREAM_AHEAD = 14;       // pieces kept fetched ahead of the playhead
  var STREAM_PARALLEL = 4;     // piece requests allowed at the same time
  var STREAM_START_PIECES = 3; // init + 2 pieces (~2 s) before play() is called
  var STREAM_STALL_MS = 12000; // give up on the stream after this much silence

  function canStream(spec) {
    if (!spec || !spec.mime || !spec.init || !spec.segments || !spec.segments.length) return false;
    try {
      return !!(root.MediaSource && root.MediaSource.isTypeSupported &&
        root.MediaSource.isTypeSupported(spec.mime));
    } catch (e) {
      return false;
    }
  }

  function streamVideo(el, path, spec, onFallback, stallMs) {
    if (el.__vaultStreamPromise) return el.__vaultStreamPromise;
    stallMs = stallMs || STREAM_STALL_MS;
    // The standard stream may legitimately need a long time on a slow line; the
    // HD tier must prove itself quickly, otherwise the caller drops a tier.
    var startTimeout = stallMs >= STREAM_STALL_MS ? 60000 : stallMs;
    var mediaSource = new root.MediaSource();
    var objectUrl = root.URL.createObjectURL(mediaSource);
    var parts = [spec.init].concat(spec.segments);
    var pieces = new Array(parts.length);
    var inflight = new Array(parts.length);
    var next = 0;
    var buffer = null;
    var appending = false;
    var failed = false;
    var started = false;
    var watchdog = null;
    var quietSince = 0;
    var lastTime = 0;
    var beganAt = Date.now();

    el.classList.add("is-vault-loading");
    el.dataset.vaultStage = "streaming";

    function stopWatchdog() {
      if (watchdog) {
        clearInterval(watchdog);
        watchdog = null;
      }
    }

    function fail(error) {
      if (failed) return;
      failed = true;
      stopWatchdog();
      // Keep the place the visitor had reached, the whole-file copy resumes there.
      var position = el.currentTime || 0;
      console.warn("[vault] 视频分段播放失败，改用整段", error);
      el.dataset.vaultStage = "fallback";
      el.classList.remove("is-vault-loading", "is-vault-buffering");
      el.__vaultStreamFailed = true;
      pieces.length = 0;
      inflight.length = 0;
      try { root.URL.revokeObjectURL(objectUrl); } catch (e) { /* ignore */ }
      el.removeAttribute("src");
      try { el.load(); } catch (e) { /* ignore */ }
      if (onFallback) onFallback(position);
    }

    function bufferedAhead() {
      var ranges = el.buffered;
      if (!ranges || !ranges.length) return 0;
      var now = el.currentTime || 0;
      for (var i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= now + 0.2 && now <= ranges.end(i)) return ranges.end(i) - now;
      }
      return ranges.end(ranges.length - 1) - now;
    }

    function request(at) {
      if (inflight[at]) return inflight[at];
      inflight[at] = mediaBytes(parts[at], true, true).then(function (data) {
        if (failed) return null;
        inflight[at] = null;
        pieces[at] = data;
        feed();
        return data;
      }, function (error) {
        if (failed) return null;
        inflight[at] = null;
        fail(error);
        return null;
      });
      return inflight[at];
    }

    function fill() {
      if (failed || !parts) return;
      var last = Math.min(parts.length - 1, next + STREAM_AHEAD);
      var running = 0;
      for (var i = next; i <= last; i++) if (inflight[i]) running += 1;
      for (var j = next; j <= last && running < STREAM_PARALLEL; j++) {
        if (!pieces[j] && !inflight[j]) {
          request(j);
          running += 1;
        }
      }
    }

    function feed() {
      if (failed || !buffer || appending) return;
      if (next >= parts.length) {
        if (!buffer.updating) {
          try { mediaSource.endOfStream(); } catch (e) { /* ignore */ }
        }
        return;
      }
      var data = pieces[next];
      if (!data) { fill(); return; }
      pieces[next] = null;
      appending = true;
      try {
        buffer.appendBuffer(data);
      } catch (e) {
        appending = false;
        fail(e);
        return;
      }
      // Top the pipe up right away, otherwise the last four pieces drain
      // before the next request even starts.
      fill();
    }

    function onUpdateEnd() {
      appending = false;
      if (failed) return;
      next += 1;
      if (!started && (next >= STREAM_START_PIECES || bufferedAhead() >= 1.5)) {
        started = true;
        el.classList.remove("is-vault-loading");
        el.dataset.vaultStage = "streaming-play";
        var played = el.play();
        if (played && played.catch) played.catch(function () { /* the tap handler retries */ });
      }
      feed();
    }

    // A dead stream used to leave the clip frozen forever; if the clock stands
    // still for too long, fall back to the whole-file copy at the same spot.
    watchdog = setInterval(function () {
      if (failed) return;
      if (!started) {
        if (Date.now() - beganAt > startTimeout) fail(new Error("stream-never-started"));
        return;
      }
      if (el.paused || el.ended) {
        quietSince = 0;
        lastTime = el.currentTime;
        el.classList.remove("is-vault-buffering");
        return;
      }
      if (el.currentTime > lastTime + 0.2) {
        lastTime = el.currentTime;
        quietSince = 0;
        el.classList.remove("is-vault-buffering");
        return;
      }
      if (!quietSince) quietSince = Date.now();
      if (Date.now() - quietSince > 1500) el.classList.add("is-vault-buffering");
      if (Date.now() - quietSince > stallMs) fail(new Error("stream-stall"));
    }, 1000);

    el.addEventListener("ended", stopWatchdog, { once: true });

    el.src = objectUrl;
    el.__vaultStreamPromise = new Promise(function (resolve) {
      mediaSource.addEventListener("sourceopen", function () {
        if (failed) { resolve(null); return; }
        try {
          buffer = mediaSource.addSourceBuffer(spec.mime);
        } catch (e) {
          fail(e);
          resolve(null);
          return;
        }
        buffer.addEventListener("updateend", onUpdateEnd);
        buffer.addEventListener("error", function () { fail(new Error("sourcebuffer-error")); });
        fill();
        feed();
        resolve(objectUrl);
      });
      setTimeout(function () {
        if (!buffer && !failed) fail(new Error("mse-timeout"));
      }, 9000);
    });
    return el.__vaultStreamPromise;
  }

  function video(el, path, stream) {
    path = normalizePath(path);
    el.__vaultVideoPath = path;
    el.__vaultVideoStream = stream || null;
    if (el.preload == null || el.preload === "") el.preload = "none";
    if (!isAsset(path)) {
      el.src = path;
      return;
    }
    if (el.__vaultVideoBound) return;
    el.__vaultVideoBound = true;

    function ensureLoaded() {
      var existing = el.getAttribute("src");
      if (existing) return Promise.resolve(existing);
      if (el.__vaultVideoPromise) return el.__vaultVideoPromise;
      el.__vaultVideoBusy = true;
      el.classList.add("is-vault-loading");
      el.dataset.vaultStage = "loading";
      // Streamed playback when the build prepared pieces and the browser can
      // feed MediaSource; otherwise fall back to "download the whole clip".
      if (canStream(el.__vaultVideoStream) && !el.__vaultStreamFailed) {
        streamVideo(el, path, el.__vaultVideoStream, function (position) {
          // Resume the whole-file copy where the stream stopped.
          el.__vaultResumeAt = position > 0.5 ? position : 0;
          el.__vaultVideoPromise = null;
          ensureLoaded().catch(function () { /* ignore */ });
        });
        el.__vaultVideoPromise = Promise.resolve(null);
        return el.__vaultVideoPromise;
      }
      el.__vaultVideoPromise = mediaURL(path, true, true).then(function (url) {
        el.dataset.vaultStage = "decrypted";
        el.__vaultVideoBusy = false;
        el.classList.remove("is-vault-loading");
        if (el.getAttribute("src") !== url) {
          el.src = url;
          el.load();
        }
        if (el.__vaultResumeAt) {
          var resumeAt = el.__vaultResumeAt;
          el.__vaultResumeAt = 0;
          el.addEventListener("loadedmetadata", function () {
            try { el.currentTime = Math.min(resumeAt, Math.max(0, (el.duration || resumeAt) - 0.2)); } catch (e) { /* ignore */ }
          }, { once: true });
        }
        if (el.__vaultWantPlay) {
          var played = el.play();
          if (played && played.catch) played.catch(function () { /* ignore */ });
        }
        return url;
      }).catch(function (error) {
        el.dataset.vaultStage = "error:" + (error && error.message ? error.message : error);
        el.__vaultVideoBusy = false;
        el.classList.remove("is-vault-loading");
        el.__vaultVideoPromise = null;
        el.classList.add("is-vault-missing");
        throw error;
      });
      return el.__vaultVideoPromise;
    }

    // A <video> without a src has nothing to play, so a real click on the
    // native controls never fires "play".  A short tap starts the download and
    // the playback; a long press (save/share menu) or a swipe over the card
    // must not pull the clip.
    function start() {
      el.__vaultWantPlay = true;
      ensureLoaded().then(function () {
        var played = el.play();
        if (played && played.catch) played.catch(function () { /* ignore */ });
      }).catch(function () { /* ignore */ });
    }

    var press = null;
    el.addEventListener("pointerdown", function (event) {
      if (el.getAttribute("src")) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, t: Date.now() };
    });
    el.addEventListener("pointermove", function (event) {
      if (!press || event.pointerId !== press.id) return;
      if (Math.abs(event.clientX - press.x) > 12 || Math.abs(event.clientY - press.y) > 12) {
        press = null;
      }
    });
    el.addEventListener("pointerup", function (event) {
      if (!press || event.pointerId !== press.id) return;
      var quick = Date.now() - press.t < 450;
      press = null;
      if (!quick || el.getAttribute("src")) return;
      start();
    });
    el.addEventListener("pointercancel", function () { press = null; });
    el.addEventListener("click", function () {
      if (el.getAttribute("src")) return;
      start();
    });
    el.addEventListener("play", function () {
      if (el.getAttribute("src")) return;
      start();
    });
  }

  /* Decrypted bytes (used by the MediaSource video player, which cannot fetch
     a blob: URL under the page's CSP). */
  function mediaBytes(path, priority, direct) {
    path = normalizePath(path);
    if (!path) return Promise.reject(new Error("empty path"));
    if (!KEY) return Promise.reject(new Error("locked"));
    return fetchCipher(path, priority, direct);
  }

  function audioURL(path) {
    return mediaURL(path, true, true);
  }

  /* Background preparation (e.g. the letter recording): goes through the
     shared queue instead of jumping ahead of user-initiated media. */
  function prefetchAudio(path) {
    return mediaURL(path, true, false).catch(function () { return null; });
  }

  /* Same idea for any media that is about to be shown. */
  function prefetchQueued(path) {
    return mediaURL(path, true, false).catch(function () { return null; });
  }

  function audio(el, path) {
    audioURL(path).then(function (url) {
      if (el) el.src = url;
    }).catch(function () { /* ignore */ });
  }

  function link(el, path) {
    path = normalizePath(path);
    if (!isAsset(path)) {
      el.href = path;
      return;
    }
    el.__vaultLinkPath = path;
    mediaURL(path, true).then(function (url) {
      if (el.__vaultLinkPath === path) el.href = url;
    }).catch(function () { /* keep the placeholder */ });
  }

  /* ── Unlock / restore ──────────────────────────────────── */
  function loadConfig() {
    if (CFG) return Promise.resolve(CFG);
    return fetchRetry("crypto.json", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("crypto.json " + response.status);
      return response.json();
    }).then(function (config) {
      CFG = config;
      return config;
    });
  }

  function importPassphrase(passphrase) {
    return root.crypto.subtle.importKey(
      "raw", utf8(passphrase), "PBKDF2", false, ["deriveKey"]
    );
  }

  function derive(importedKey) {
    return root.crypto.subtle.deriveKey({
      name: "PBKDF2",
      salt: b64ToBytes(CFG.salt),
      iterations: CFG.iter,
      hash: "SHA-256"
    }, importedKey, { name: "AES-GCM", length: 256 }, false, ["decrypt", "encrypt"]);
  }

  /* Small encrypted blobs (the visited-city list).  The same passphrase key
     is used, with a different AAD, and the fresh IV is prefixed. */
  function encryptText(text, aad) {
    if (!KEY) return Promise.reject(new Error("locked"));
    var iv = new Uint8Array(12);
    root.crypto.getRandomValues(iv);
    return root.crypto.subtle.encrypt({
      name: "AES-GCM",
      iv: iv,
      additionalData: utf8(aad || "vault-blob-v1"),
      tagLength: 128
    }, KEY, utf8(String(text))).then(function (cipher) {
      var out = new Uint8Array(12 + cipher.byteLength);
      out.set(iv, 0);
      out.set(new Uint8Array(cipher), 12);
      return out.buffer;
    });
  }

  function decryptText(buffer, aad) {
    if (!KEY) return Promise.reject(new Error("locked"));
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    return root.crypto.subtle.decrypt({
      name: "AES-GCM",
      iv: bytes.subarray(0, 12),
      additionalData: utf8(aad || "vault-blob-v1"),
      tagLength: 128
    }, KEY, bytes.subarray(12)).then(function (plain) {
      return decoder.decode(plain);
    });
  }

  function verifyKey(candidate) {
    var blob = b64ToBytes(CFG.canary);
    return root.crypto.subtle.decrypt({
      name: "AES-GCM",
      iv: blob.subarray(0, 12),
      additionalData: utf8("canary-v1"),
      tagLength: 128
    }, candidate, blob.subarray(12)).then(function () {
      return true;
    }, function () {
      return false;
    });
  }

  function clearCache() {
    Object.keys(cache).forEach(function (path) {
      var entry = cache[path];
      if (entry && entry.then) {
        entry.then(function (url) {
          try { root.URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        }, function () { /* ignore */ });
      }
    });
    cache = Object.create(null);
  }

  function forgetKey() {
    KEY = null;
    KEY_ID = "";
    clearCache();
    shellText = null;
    purgeLegacyKey();
  }

  /* The payload is gzipped inside the ciphertext (it is six times smaller
     than the JSON and ciphertext cannot be compressed by the server).  Very
     old browsers get the plain copy instead. */
  function canInflate() {
    return typeof root.DecompressionStream === "function" &&
      typeof root.Response === "function" &&
      typeof root.Blob === "function" &&
      !!(root.Blob.prototype && root.Blob.prototype.stream);
  }

  function inflateGzip(plain) {
    var stream = new root.Blob([plain]).stream().pipeThrough(new root.DecompressionStream("gzip"));
    return new root.Response(stream).arrayBuffer();
  }

  function decryptData(buffer, aad) {
    var bytes = new Uint8Array(buffer);
    return root.crypto.subtle.decrypt({
      name: "AES-GCM",
      iv: bytes.subarray(0, 12),
      additionalData: utf8(aad),
      tagLength: 128
    }, KEY, bytes.subarray(12));
  }

  function loadData() {
    var packed = canInflate() && (!CFG || CFG.dataGzip !== false) && !!CFG && !!CFG.dataHash;
    return fetchDataCipher(packed)
      .then(function (buffer) {
        return decryptData(buffer, packed ? "site-data-gz-v1" : "site-data-v1")
          .then(function (plain) { return packed ? inflateGzip(plain) : plain; });
      })
      .catch(function (error) {
        if (!packed || !CFG || !CFG.dataPlainHash) throw error;
        console.warn("[vault] 压缩内容打不开，改用未压缩内容", error);
        return fetchDataPlainCipher().then(function (buffer) {
          return decryptData(buffer, "site-data-v1");
        });
      })
      .then(function (plain) {
        var data = JSON.parse(decoder.decode(plain));
        HASHES = data._hashes || null;
        return data;
      });
  }

  /* Start pulling data.enc while the visitor is still typing the passphrase.
     It is ciphertext, so this changes nothing about the privacy model; it only
     removes the download wait from the unlock spinner. */
  function fetchDataCipher(packed) {
    if (packed === false) return fetchDataPlainCipher();
    if (dataCipher) return Promise.resolve(dataCipher);
    if (dataCipherPromise) return dataCipherPromise;
    dataCipherPromise = loadConfig().then(function (config) {
      return fetchBuffer("data.enc?h=" + encodeURIComponent(config.dataHash || ""), 3, 20000, { cache: "no-store" });
    }).then(function (buffer) {
      dataCipher = buffer;
      return buffer;
    }).catch(function (error) {
      dataCipherPromise = null;
      throw error;
    });
    return dataCipherPromise;
  }

  function fetchDataPlainCipher() {
    if (dataPlainCipher) return Promise.resolve(dataPlainCipher);
    if (dataPlainCipherPromise) return dataPlainCipherPromise;
    dataPlainCipherPromise = loadConfig().then(function (config) {
      return fetchBuffer("data-plain.enc?h=" + encodeURIComponent(config.dataPlainHash || ""), 3, 20000, { cache: "no-store" });
    }).then(function (buffer) {
      dataPlainCipher = buffer;
      return buffer;
    }).catch(function (error) {
      dataPlainCipherPromise = null;
      throw error;
    });
    return dataPlainCipherPromise;
  }

  function prefetchData() {
    return fetchDataCipher(canInflate());
  }

  function shell() {
    if (shellText) return Promise.resolve(shellText);
    return fetchShellCipher().then(function (buffer) {
      var bytes = new Uint8Array(buffer);
      return root.crypto.subtle.decrypt({
        name: "AES-GCM",
        iv: bytes.subarray(0, 12),
        additionalData: utf8("site-shell-v1"),
        tagLength: 128
      }, KEY, bytes.subarray(12));
    }).then(function (plain) {
      shellText = decoder.decode(plain);
      return shellText;
    });
  }

  /* The shell is only 11 KB of ciphertext; fetching it while the visitor is
     still typing (or while data.enc downloads) removes one round trip from
     the unlock. */
  function fetchShellCipher() {
    if (shellCipher) return Promise.resolve(shellCipher);
    if (shellCipherPromise) return shellCipherPromise;
    shellCipherPromise = loadConfig().then(function (config) {
      return fetchBuffer("shell.enc?h=" + encodeURIComponent(config.shellHash || ""), 3, 15000, { cache: "no-store" });
    }).then(function (buffer) {
      shellCipher = buffer;
      return buffer;
    }).catch(function (error) {
      shellCipherPromise = null;
      throw error;
    });
    return shellCipherPromise;
  }

  function prefetchShell() {
    return fetchShellCipher();
  }

  function unlock(passphrase) {
    var value = normalizePassphrase(passphrase);
    if (!value) return Promise.reject(new Error("empty-passphrase"));
    if (!supported()) return Promise.reject(new Error("unsupported"));
    return loadConfig().then(function () {
      return importPassphrase(value);
    }).then(derive).then(function (candidate) {
      return verifyKey(candidate).then(function (ok) {
        if (!ok) throw new Error("bad-passphrase");
        KEY = candidate;
        KEY_ID = CFG.keyId;
        purgeLegacyKey();
      });
    }).then(function () {
      return loadData();
    });
  }

  /* Kept for compatibility with older callers.  Nothing is persisted, so a
     reload or another tab always has to enter the passphrase again. */
  function restore() {
    purgeLegacyKey();
    return Promise.resolve(null);
  }

  function config() {
    return loadConfig();
  }

  root.Vault = {
    supported: supported,
    config: config,
    shell: shell,
    prefetchShell: prefetchShell,
    unlock: unlock,
    restore: restore,
    forget: forgetKey,
    lock: forgetKey,
    purgeLegacyKey: purgeLegacyKey,
    image: image,
    poster: poster,
    video: video,
    videoStream: streamVideo,
    mediaBytes: mediaBytes,
    audio: audio,
    audioURL: audioURL,
    prefetchAudio: prefetchAudio,
    prefetchQueued: prefetchQueued,
    link: link,
    prefetch: prefetch,
    prefetchData: prefetchData,
    encryptText: encryptText,
    decryptText: decryptText,
    mediaURL: mediaURL,
    loadBundle: loadBundle,
    debugQueue: function () { return { active: active, queued: queue.length, cached: Object.keys(cache).length }; }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
