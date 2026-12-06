/* Photo albums. */
(function (root) {
  "use strict";

  var DU = root.DateUtils;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function dateCN(value) {
    if (!value) return "";
    try { return DU.formatCN(value); } catch (e) { return value; }
  }

  // 3x3 row-major matrices.  Rotations are applied on the left, i.e. in
  // camera space, so horizontal drags always turn around the screen's
  // vertical axis and vertical drags around its horizontal axis.
  function matMul(a, b) {
    var out = new Array(9);
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 3; c++) {
        out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
      }
    }
    return out;
  }

  function rotX(angle) {
    var c = Math.cos(angle), s = Math.sin(angle);
    return [1, 0, 0, 0, c, -s, 0, s, c];
  }

  function rotY(angle) {
    var c = Math.cos(angle), s = Math.sin(angle);
    return [c, 0, s, 0, 1, 0, -s, 0, c];
  }

  function Albums(options) {
    this.photos = options.photos || [];
    this.polaroids = options.polaroids || [];
    this.photobooth = options.photobooth || [];
    this.answers = options.answers || { items: [] };
    this.gallery = options.gallery;
    this.wall = options.wall;
    this.booth = options.booth;
    this.answerGrid = options.answerGrid;
    this.revealAll = options.revealAll;
    this.photoIndex = {};
    this.photos.forEach(function (photo, index) {
      if (photo && photo.id) this.photoIndex[photo.id] = index;
    }, this);
    this.answerCards = [];
    this._render();
  }

  Albums.prototype._photo = function (id) {
    var index = this.photoIndex[id];
    return index == null ? null : { photo: this.photos[index], index: index };
  };

  Albums.prototype._render = function () {
    this._renderPolaroids();
    this._renderBooth();
    this._renderAnswers();
  };

  Albums.prototype._renderPolaroids = function () {
    if (!this.wall) return;
    var self = this;
    this.wall.textContent = "";
    this.wall.classList.add("cosmos__field--planet");
    this._yaw = -0.55;
    this._pitch = 0.12;
    this._rot = matMul(rotX(0.12), rotY(-0.55));

    this.polaroidItems = [];
    this.polaroids.forEach(function (item, i) {
      var entry = self._photo(item.photoId);
      if (!entry) return;

      var btn = el("button", "cosmos-photo");
      btn.type = "button";
      btn.dataset.photoIndex = String(entry.index);
      btn.setAttribute("aria-label", "放大照片：" + (item.caption || entry.photo.caption || "拍立得"));
      btn.style.opacity = "0";
      if (entry.photo.lqip) btn.style.backgroundImage = 'url("' + entry.photo.lqip + '")';

      var img = document.createElement("img");
      img.loading = "eager";
      img.decoding = "async";
      img.draggable = false;
      img.width = entry.photo.width || 1000;
      img.height = entry.photo.height || 1500;
      if (window.Vault) window.Vault.image(img, entry.photo.thumb || entry.photo.src, { immediate: true, bundle: true });
      else img.src = entry.photo.thumb || entry.photo.src;
      img.alt = entry.photo.alt || item.caption || "拍立得照片";
      btn.appendChild(img);

      var cap = el("span", "cosmos-photo__caption", item.caption || entry.photo.caption || "拍立得");
      if (item.date || entry.photo.date) cap.appendChild(el("small", null, dateCN(item.date || entry.photo.date)));
      btn.appendChild(cap);

      btn.addEventListener("click", function () {
        if (performance.now() < self._suppressClickUntil) return;
        self._openCosmic(entry, item.caption || entry.photo.caption, item.date || entry.photo.date, btn);
      });
      btn.addEventListener("focus", function () { self._hoverPaused = true; });
      btn.addEventListener("blur", function () {
        if (!self.wall || !self.wall.contains(document.activeElement)) self._hoverPaused = false;
      });
      btn.addEventListener("pointerenter", function () {
        self._hoverPaused = true;
        self._hoverItem = btn;
      });
      btn.addEventListener("pointerleave", function () {
        if (self._hoverItem === btn) self._hoverItem = null;
      });

      self.wall.appendChild(btn);
      self.polaroidItems.push({
        el: btn,
        photo: entry.photo,
        entry: entry,
        caption: item.caption || entry.photo.caption || "拍立得",
        date: item.date || entry.photo.date || "",
        x: 0, y: 0, vx: 0, vy: 0,
        baseX: 0, baseY: 0,
        w: 120, h: 160,
        rot: 0, scale: 1,
        sx: 0, sy: 0, sz: 0,
        spin: 0,
        phase: i * 1.37,
        row: 0
      });
    });

    // Fibonacci sphere: every photo gets its own point on the globe, so the
    // front and back faces stay evenly covered while it turns.
    var n = this.polaroidItems.length;
    var golden = Math.PI * (3 - Math.sqrt(5));
    this.polaroidItems.forEach(function (item, i) {
      var y = n > 1 ? 1 - (i / (n - 1)) * 2 : 0;
      y *= 0.9;
      var r = Math.sqrt(Math.max(0, 1 - y * y));
      var a = i * golden;
      item.sx = Math.cos(a) * r;
      item.sy = y;
      item.sz = Math.sin(a) * r;
      item.spin = (self._rand(i, 11) - 0.5) * 11;
    });

    if (!this.polaroidItems.length) {
      this.wall.appendChild(el("p", "cosmos__empty", "拍立得宇宙还空着，等你的第一张照片。"));
    }
  };

  Albums.prototype._rand = function (i, salt) {
    var x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  Albums.prototype.refresh = function () {
    if (!this.polaroidItems || !this.polaroidItems.length) return;
    // _startCosmos already lays the sphere out the first time; calling
    // _layoutCosmos here too forced a second full-page relayout (the most
    // expensive step of opening the site).
    if (this._cosmosStarted) {
      this._layoutCosmos();
      return;
    }
    this._startCosmos();
  };

  Albums.prototype._seeded = function (seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  Albums.prototype._poissonPoints = function (W, H, minDist, count, rng) {
    var cell = minDist / Math.SQRT2;
    var cols = Math.ceil(W / cell);
    var rows = Math.ceil(H / cell);
    var grid = new Array(cols * rows);
    var points = [];
    var active = [];
    var pad = Math.max(8, minDist * 0.45);

    function gridAt(x, y) {
      return Math.floor(y / cell) * cols + Math.floor(x / cell);
    }

    function fits(x, y) {
      if (x < pad || x > W - pad || y < pad || y > H - pad) return false;
      var gx = Math.floor(x / cell);
      var gy = Math.floor(y / cell);
      for (var yy = Math.max(0, gy - 2); yy <= Math.min(rows - 1, gy + 2); yy++) {
        for (var xx = Math.max(0, gx - 2); xx <= Math.min(cols - 1, gx + 2); xx++) {
          var other = grid[yy * cols + xx];
          if (!other) continue;
          var dx = other[0] - x;
          var dy = other[1] - y;
          if (dx * dx + dy * dy < minDist * minDist) return false;
        }
      }
      return true;
    }

    function add(x, y) {
      var p = [x, y];
      points.push(p);
      active.push(p);
      grid[gridAt(x, y)] = p;
    }

    add(W * 0.5, H * 0.5);
    while (active.length && points.length < count) {
      var ai = Math.floor(rng() * active.length);
      var origin = active[ai];
      var placed = false;
      for (var k = 0; k < 30; k++) {
        var angle = rng() * Math.PI * 2;
        var radius = minDist * (1 + rng());
        var x = origin[0] + Math.cos(angle) * radius;
        var y = origin[1] + Math.sin(angle) * radius;
        if (fits(x, y)) { add(x, y); placed = true; break; }
      }
      if (!placed) active.splice(ai, 1);
    }
    return points;
  };

  Albums.prototype._layoutCosmos = function () {
    if (!this.wall || !this.polaroidItems.length) return;
    var W = this.wall.clientWidth;
    var H = this.wall.clientHeight;
    if (!W || !H) return;
    var size = Math.min(W, H);
    var narrow = W < 620;
    this._w = W;
    this._h = H;
    this._radius = size * (narrow ? 0.32 : 0.36);
    var rawBase = narrow
      ? Math.max(42, Math.min(64, size * 0.13))
      : Math.max(60, Math.min(96, size * 0.112));
    // The client asked for the photos themselves to be 1.8x bigger.
    var baseW = rawBase * 1.8;
    var self = this;
    this.polaroidItems.forEach(function (item, i) {
      var ratio = item.photo.height && item.photo.width ? item.photo.height / item.photo.width : 1.4;
      var w = baseW * (0.9 + self._rand(i, 3) * 0.18);
      item.w = w;
      item.h = w * ratio;
      item.el.style.width = w.toFixed(2) + "px";
      item.x = 0;
      item.y = 0;
    });
    this._paintAll();
  };

  Albums.prototype._paintCosmos = function (item, W, H) {
    if (!this.wall) return;
    if (!W || !H) {
      W = this.wall.clientWidth;
      H = this.wall.clientHeight;
      if (!W || !H) return;
    }
    var R = this._radius || Math.min(W, H) * 0.36;
    var cx = W / 2;
    var cy = H / 2;
    var m = this._rot || [1, 0, 0, 0, 1, 0, 0, 0, 1];

    var x1 = m[0] * item.sx + m[1] * item.sy + m[2] * item.sz;
    var y2 = m[3] * item.sx + m[4] * item.sy + m[5] * item.sz;
    var z2 = m[6] * item.sx + m[7] * item.sy + m[8] * item.sz;

    var persp = 2.15 / (2.15 - z2 * 0.62);
    var front = (z2 + 1) / 2;
    var scale = (0.58 + front * 0.46) * (this._hoverItem === item.el ? 1.05 : 1);
    var px = cx + x1 * R * persp;
    var py = cy + y2 * R * persp;
    var rot = item.spin + (1 - front) * 4;

    item.el.style.transform = "translate3d(" + (px - item.w / 2).toFixed(2) + "px," +
      (py - item.h / 2).toFixed(2) + "px,0) rotate(" + rot.toFixed(2) + "deg) scale(" + scale.toFixed(3) + ")";
    item.el.style.opacity = (0.18 + front * 0.82).toFixed(3);
    // Depth shading changes slowly; rewriting filter/z-index on every frame
    // forces a repaint of every photo on the sphere.  Only touch them when the
    // rounded depth actually moves.
    var bucket = Math.round(front * 40);
    if (item._depth !== bucket) {
      item._depth = bucket;
      var depth = bucket / 40;
      item.el.style.zIndex = String(20 + Math.round(depth * 500));
      item.el.style.filter = "brightness(" + (0.6 + depth * 0.4).toFixed(3) +
        ") saturate(" + (0.62 + depth * 0.38).toFixed(3) + ")";
      item.el.style.pointerEvents = depth > 0.06 ? "auto" : "none";
    }
  };

  Albums.prototype._paintAll = function () {
    if (!this.wall) return;
    var W = this._w;
    var H = this._h;
    if (!W || !H) {
      // One measurement for the whole wall: reading clientWidth inside the
      // per-photo loop forced a full layout for each of the 38 photos.
      W = this.wall.clientWidth;
      H = this.wall.clientHeight;
      if (!W || !H) return;
      this._w = W;
      this._h = H;
    }
    var self = this;
    (this.polaroidItems || []).forEach(function (item) { self._paintCosmos(item, W, H); });
    this.wall.dataset.yaw = (this._yaw || 0).toFixed(3);
    this.wall.dataset.pitch = (this._pitch || 0).toFixed(3);
  };

  Albums.prototype._startCosmos = function () {
    if (this._cosmosStarted || !this.wall) return;
    var self = this;
    var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this._cosmosStarted = true;
    this._dragging = false;
    this._pointerId = null;
    this._last = null;
    this._dragDistance = 0;
    this._suppressClickUntil = 0;
    this._hoverPaused = false;
    this._hoverItem = null;
    this._yawVel = 0;
    this._pitchVel = 0;
    this._active = true;
    this._idleYaw = 0.0007;
    this._idlePitch = 0;
    this._captured = false;
    this._lastFrame = 0;
    this._layoutCosmos();

    function clamp(value, low, high) {
      return Math.max(low, Math.min(high, value));
    }

    function wrapAngle(value) {
      var two = Math.PI * 2;
      return value - two * Math.floor((value + Math.PI) / two);
    }

    function onDown(event) {
      if (event.button != null && event.button !== 0) return;
      if (event.isPrimary === false) return;
      self._dragging = true;
      self._dragDistance = 0;
      self._pointerId = event.pointerId;
      self._last = { x: event.clientX, y: event.clientY, t: performance.now() };
      self._yawVel = 0;
      self._pitchVel = 0;
      self.wall.classList.add("is-dragging");
    }

    function onMove(event) {
      if (!self._dragging || event.pointerId !== self._pointerId) return;
      var dx = event.clientX - self._last.x;
      var dy = event.clientY - self._last.y;
      var yawStep = dx * 0.0072;
      var pitchStep = -dy * 0.0055;
      self._dragDistance += Math.abs(dx) + Math.abs(dy);
      self._yaw += yawStep;
      self._pitch = wrapAngle(self._pitch + pitchStep);
      self._rot = matMul(rotY(yawStep), self._rot);
      self._rot = matMul(rotX(pitchStep), self._rot);
      var now = performance.now();
      var dt = Math.max(8, now - self._last.t);
      self._yawVel = clamp(yawStep * (16.7 / dt), -0.2, 0.2);
      self._pitchVel = clamp(pitchStep * (16.7 / dt), -0.12, 0.12);
      self._last = { x: event.clientX, y: event.clientY, t: now };
      if (!self._captured && self._dragDistance > 5) {
        try {
          self.wall.setPointerCapture(event.pointerId);
          self._captured = true;
        } catch (e) { /* ignore */ }
      }
      self._paintAll();
      if (event.cancelable) event.preventDefault();
    }

    function onUp() {
      if (!self._dragging) return;
      var pointerId = self._pointerId;
      self._dragging = false;
      self._pointerId = null;
      self.wall.classList.remove("is-dragging");
      if (self._captured) {
        try { self.wall.releasePointerCapture(pointerId); } catch (e) { /* ignore */ }
        self._captured = false;
      }
      if (self._dragDistance > 6) self._suppressClickUntil = performance.now() + 360;
      self._hoverPaused = false;
      self._hoverItem = null;
      // Keep drifting in the direction of the last flick, forever, but
      // slowly: the big inertia dies down to this gentle idle spin.
      if (Math.abs(self._yawVel) > 0.00002) {
        self._idleYaw = (self._yawVel > 0 ? 1 : -1) * 0.0007;
      }
      if (Math.abs(self._pitchVel) > 0.00002) {
        self._idlePitch = (self._pitchVel > 0 ? 1 : -1) * 0.00025;
      }
    }

    this.wall.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    this.wall.addEventListener("pointerenter", function () { self._hoverPaused = true; });
    this.wall.addEventListener("pointerleave", function () {
      self._hoverPaused = false;
      self._hoverItem = null;
    });
    this.wall.addEventListener("focusin", function () { self._hoverPaused = true; });
    this.wall.addEventListener("focusout", function () {
      if (!self.wall.contains(document.activeElement)) self._hoverPaused = false;
    });

    // A drag must never turn into a click on the photo underneath.
    this.wall.addEventListener("click", function (event) {
      if (performance.now() < self._suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);

    window.addEventListener("resize", function () {
      clearTimeout(self._resizeTimer);
      self._resizeTimer = setTimeout(function () { self._layoutCosmos(); }, 140);
    });

    if ("IntersectionObserver" in window) {
      this._cosmosObserver = new IntersectionObserver(function (entries) {
        self._active = !!(entries[0] && entries[0].isIntersecting);
      }, { rootMargin: "160px 0px" });
      this._cosmosObserver.observe(this.wall);
    }

    if (reduced) {
      this._paintAll();
      return;
    }

    function tick(ts) {
      var dt = Math.min(42, ts - (self._lastFrame || ts));
      self._lastFrame = ts;
      if (self._active) {
        if (!self._dragging) {
          var yawStep = 0;
          var pitchStep = 0;
          if (Math.abs(self._yawVel) > 0.0003) {
            yawStep = self._yawVel * (dt / 16.7);
            self._yawVel *= 0.965;
          } else {
            self._yawVel = 0;
            yawStep = self._idleYaw * (dt / 16.7);
          }
          if (Math.abs(self._pitchVel) > 0.0003) {
            pitchStep = self._pitchVel * (dt / 16.7);
            self._pitchVel *= 0.96;
          } else {
            self._pitchVel = 0;
            pitchStep = self._idlePitch * (dt / 16.7);
          }
          self._yaw += yawStep;
          self._pitch = wrapAngle(self._pitch + pitchStep);
          self._rot = matMul(rotY(yawStep), self._rot);
          self._rot = matMul(rotX(pitchStep), self._rot);
        }
        self._paintAll();
      }
      self._cosmosRaf = requestAnimationFrame(tick);
    }
    this._cosmosRaf = requestAnimationFrame(tick);
  };

  Albums.prototype._openCosmic = function (entry, caption, date, el) {
    var self = this;
    if (this._flying) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this._open(entry, caption, date);
      return;
    }
    this._flying = true;
    var rect = el.getBoundingClientRect();
    var ghost = document.createElement("img");
    if (window.Vault) window.Vault.image(ghost, entry.photo.thumb || entry.photo.src, { immediate: true });
    else ghost.src = entry.photo.thumb || entry.photo.src;
    ghost.alt = "";
    ghost.className = "cosmos-flyer";
    ghost.style.left = rect.left + "px";
    ghost.style.top = rect.top + "px";
    ghost.style.width = rect.width + "px";
    ghost.style.height = rect.height + "px";
    document.body.appendChild(ghost);

    var ratio = rect.height / rect.width || 1.4;
    var tw = Math.min(window.innerWidth * 0.56, 560);
    var th = tw * ratio;
    if (th > window.innerHeight * 0.68) {
      th = window.innerHeight * 0.68;
      tw = th / ratio;
    }
    var left = (window.innerWidth - tw) / 2;
    var top = (window.innerHeight - th) / 2;
    el.classList.add("is-picking");

    var anim = ghost.animate([
      { left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px", opacity: 1, borderRadius: "2px" },
      { left: left + "px", top: top + "px", width: tw + "px", height: th + "px", opacity: 0.9, borderRadius: "0px" }
    ], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });

    var finish = function () {
      ghost.remove();
      el.classList.remove("is-picking");
      self._flying = false;
      self._open(entry, caption, date);
    };
    if (anim && anim.finished) anim.finished.then(finish).catch(finish);
    else setTimeout(finish, 420);
  };

  Albums.prototype._renderBooth = function () {
    if (!this.booth) return;
    var self = this;
    this.booth.textContent = "";
    var items = (this.photobooth || []).slice().sort(function (a, b) {
      return String(a.date || "").localeCompare(String(b.date || "")) ||
        String(a.time || "").localeCompare(String(b.time || ""));
    });
    var flow = el("div", "booth-flow");
    items.forEach(function (item, i) {
      var entry = self._photo(item.photoId);
      if (!entry) return;
      var card = el("article", "booth-shot");
      card.style.setProperty("--tilt", (i % 2 ? "1.4deg" : "-1.4deg"));
      var frame = el("div", "booth-shot__frame");
      var top = el("div", "booth-shot__top");
      top.appendChild(el("span", "booth-shot__label", item.label || "PHOTO BOOTH"));
      top.appendChild(el("span", "booth-shot__date", dateCN(item.date || entry.photo.date)));
      frame.appendChild(top);

      var btn = el("button", "booth-shot__photo");
      btn.type = "button";
      btn.setAttribute("aria-label", "放大照片：" + (item.caption || entry.photo.caption || "大头贴"));
      var img = document.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      if (window.Vault) window.Vault.image(img, entry.photo.thumb || entry.photo.src);
      else img.src = entry.photo.thumb || entry.photo.src;
      img.alt = entry.photo.alt || item.caption || "大头贴照片";
      if (entry.photo.lqip) btn.style.backgroundImage = 'url("' + entry.photo.lqip + '")';
      btn.appendChild(img);
      btn.addEventListener("click", function () {
        self._open(entry, item.caption || entry.photo.caption, item.date || entry.photo.date);
      });
      frame.appendChild(btn);

      var bottom = el("div", "booth-shot__bottom");
      bottom.appendChild(el("span", "booth-shot__caption", item.caption || entry.photo.caption || ""));
      bottom.appendChild(el("span", "booth-shot__time", item.time || ""));
      frame.appendChild(bottom);
      card.appendChild(frame);
      flow.appendChild(card);
    });
    this.booth.appendChild(flow);
    if (!flow.children.length) {
      this.booth.appendChild(el("p", "booth__empty", "大头贴还没拍，等我们见面。"));
    }
  };

  Albums.prototype._renderAnswers = function () {
    var self = this;
    var answers = this.answers || {};
    if ($id("answersEyebrow") && answers.eyebrow) $id("answersEyebrow").textContent = answers.eyebrow;
    if ($id("answersTitle") && answers.title) $id("answersTitle").textContent = answers.title;
    if ($id("answersLead") && answers.lead) $id("answersLead").textContent = answers.lead;
    if ($id("answersNote") && answers.note) $id("answersNote").textContent = answers.note;
    if (!this.answerGrid) return;
    this.answerGrid.textContent = "";
    this.answerCards = [];
    (answers.items || []).forEach(function (item, i) {
      var entry = self._photo(item.photoId);
      if (!entry) return;
      var card = el("button", "answer-card reveal");
      card.type = "button";
      card.setAttribute("aria-expanded", "false");
      card.setAttribute("aria-label", "揭晓：" + (item.question || "答案"));
      card.style.setProperty("--delay", (i * 60) + "ms");

      var front = el("span", "answer-card__face answer-card__front");
      front.appendChild(el("span", "answer-card__tag", item.tag || "Q" + (i + 1)));
      front.appendChild(el("span", "answer-card__q", item.question || "一个问题"));
      front.appendChild(el("span", "answer-card__seal", "?"));

      var back = el("span", "answer-card__face answer-card__back");
      back.setAttribute("aria-hidden", "true");
      var photoWrap = el("span", "answer-card__photo");
      var img = document.createElement("img");
      if (window.Vault) window.Vault.image(img, entry.photo.thumb || entry.photo.src);
      else img.src = entry.photo.thumb || entry.photo.src;
      img.alt = entry.photo.alt || item.question || "答案照片";
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      if (entry.photo.lqip) photoWrap.style.backgroundImage = 'url("' + entry.photo.lqip + '")';
      photoWrap.style.cursor = "zoom-in";
      photoWrap.setAttribute("title", "点开大图");
      photoWrap.addEventListener("click", function (event) {
        event.stopPropagation();
        self._open(entry, item.question || "", entry.photo.date);
      });
      photoWrap.appendChild(img);
      back.appendChild(photoWrap);
      back.appendChild(el("span", "answer-card__caption", item.caption || entry.photo.caption || ""));
      if (/样片/.test(entry.photo.caption || "")) {
        back.appendChild(el("span", "answer-card__sample", "样片 · 待替换"));
      }

      card.appendChild(front);
      card.appendChild(back);
      card.addEventListener("click", function () {
        var open = !card.classList.contains("is-open");
        card.classList.toggle("is-open", open);
        card.setAttribute("aria-expanded", open ? "true" : "false");
        card.setAttribute("aria-label", (open ? "收起：" : "揭晓：") + (item.question || "答案"));
        back.setAttribute("aria-hidden", open ? "false" : "true");
        front.setAttribute("aria-hidden", open ? "true" : "false");
      });
      self.answerGrid.appendChild(card);
      self.answerCards.push(card);
    });
    if (!this.answerGrid.children.length) {
      this.answerGrid.appendChild(el("p", "answer__empty", "答卷还没写完。"));
    }
    if (this.revealAll) {
      this.revealAll.addEventListener("click", function () {
        var anyClosed = self.answerCards.some(function (card) { return !card.classList.contains("is-open"); });
        self.answerCards.forEach(function (card, i) {
          card.classList.toggle("is-open", anyClosed);
          card.setAttribute("aria-expanded", anyClosed ? "true" : "false");
          card.style.transitionDelay = (i * 60) + "ms";
          var back = card.querySelector(".answer-card__back");
          var front = card.querySelector(".answer-card__front");
          if (back) back.setAttribute("aria-hidden", anyClosed ? "false" : "true");
          if (front) front.setAttribute("aria-hidden", anyClosed ? "true" : "false");
        });
        self.revealAll.textContent = anyClosed ? "全部收起" : "全部揭晓";
      });
    }
  };

  Albums.prototype._open = function (entry, caption, date) {
    if (!this.gallery) return;
    this.gallery.openSet([entry.index], {
      title: caption || "",
      date: date || entry.photo.date || "",
      location: entry.photo.location || ""
    });
  };

  function $id(id) { return document.getElementById(id); }

  root.Albums = Albums;
})(typeof globalThis !== "undefined" ? globalThis : this);
