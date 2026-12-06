/* Photo viewer. */
(function (root) {
  "use strict";

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function dateLabel(value) {
    if (!value || !root.DateUtils) return value || "";
    try { return root.DateUtils.formatCN(value); } catch (e) { return value; }
  }

  function Gallery(options) {
    this.photos = options.photos || [];
    this.albums = options.albums || [{ id: "all", title: "全部" }];
    this.grid = options.grid;
    this.filters = options.filters;
    this.countEl = options.countEl;
    this.emptyEl = options.emptyEl;
    this.randomBtn = options.randomBtn;
    this.lightbox = options.lightbox;
    this.activeAlbum = "all";
    this.visible = [];
    this.current = -1;
    this.lastFocus = null;
    this.cards = [];
    this._boundKey = this._onKey.bind(this);
    this._init();
  }

  Gallery.prototype._init = function () {
    this._bindLightbox();
    if (this.grid) {
      this._renderFilters();
      this._renderCards();
      this._applyFilter("all");
    } else {
      this.visible = [];
    }
    if (this.randomBtn) {
      this.randomBtn.addEventListener("click", this._random.bind(this));
    }
  };

  Gallery.prototype._renderFilters = function () {
    if (!this.filters) return;
    this.filters.textContent = "";
    var self = this;
    this.albums.forEach(function (album) {
      var btn = el("button", "chip", album.title);
      btn.type = "button";
      btn.dataset.album = album.id;
      btn.setAttribute("aria-pressed", album.id === "all" ? "true" : "false");
      if (album.id === "all") btn.classList.add("is-active");
      btn.addEventListener("click", function () { self._applyFilter(album.id); });
      self.filters.appendChild(btn);
    });
  };

  Gallery.prototype._renderCards = function () {
    var self = this;
    this.grid.textContent = "";
    this.cards = [];
    this.photos.forEach(function (photo, index) {
      var card = el("button", "g-card");
      card.type = "button";
      card.dataset.index = String(index);
      card.setAttribute("aria-label", "查看照片：" + (photo.caption || photo.alt || "照片"));

      var media = el("span", "g-card__media");
      media.style.aspectRatio = (photo.width || 4) + " / " + (photo.height || 3);
      if (photo.lqip) media.style.backgroundImage = 'url("' + photo.lqip + '")';

      var img = document.createElement("img");
      img.alt = photo.alt || photo.caption || "我们的照片";
      img.loading = "lazy";
      img.decoding = "async";
      img.width = photo.width || 1200;
      img.height = photo.height || 900;
      img.addEventListener("load", function () { img.classList.add("is-loaded"); });
      img.addEventListener("error", function () {
        card.classList.add("is-missing");
        img.classList.add("is-loaded");
      });
      if (img.complete && img.currentSrc) img.classList.add("is-loaded");
      if (window.Vault) window.Vault.image(img, photo.thumb || photo.src);
      else img.src = photo.thumb || photo.src;

      var shade = el("span", "g-card__shade");
      var badgeText = photo.featured ? "精选" : (/样片/.test(photo.caption || "") ? "样片" : "");
      if (badgeText) {
        var badge = el("span", "g-card__badge", badgeText);
        media.appendChild(badge);
      }
      var caption = el("span", "g-card__caption");
      caption.appendChild(el("span", "g-card__caption-title", photo.caption || "一张想记住的照片"));
      var metaBits = [];
      if (photo.date) metaBits.push(dateLabel(photo.date));
      if (photo.location) metaBits.push(photo.location);
      if (metaBits.length) caption.appendChild(el("span", "g-card__caption-meta", metaBits.join(" · ")));
      media.appendChild(img);
      media.appendChild(shade);
      media.appendChild(caption);
      card.appendChild(media);
      card.addEventListener("click", function () { self.openByPhotoIndex(index); });
      self.grid.appendChild(card);
      self.cards.push(card);
    });
  };

  Gallery.prototype._applyFilter = function (albumId) {
    this.activeAlbum = albumId;
    var self = this;
    this.visible = [];
    this.cards.forEach(function (card) {
      var photo = self.photos[parseInt(card.dataset.index, 10)];
      var show = albumId === "all" || photo.album === albumId;
      card.hidden = !show;
      if (show) self.visible.push(parseInt(card.dataset.index, 10));
    });
    if (this.filters) {
      Array.prototype.forEach.call(this.filters.children, function (btn) {
        var on = btn.dataset.album === albumId;
        btn.classList.toggle("is-active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
    if (this.countEl) this.countEl.textContent = this.visible.length + " 张";
    if (this.emptyEl) this.emptyEl.hidden = this.visible.length !== 0;
    if (this.randomBtn) this.randomBtn.hidden = this.visible.length === 0;
  };

  Gallery.prototype._bindLightbox = function () {
    if (!this.lightbox) return;
    var self = this;
    var closeBtn = document.getElementById("lbClose");
    var prevBtn = document.getElementById("lbPrev");
    var nextBtn = document.getElementById("lbNext");
    var stage = this.lightbox.querySelector(".lightbox__stage");

    if (closeBtn) closeBtn.addEventListener("click", function () { self.close(); });
    if (prevBtn) prevBtn.addEventListener("click", function () { self.prev(); });
    if (nextBtn) nextBtn.addEventListener("click", function () { self.next(); });
    if (stage) {
      stage.addEventListener("click", function (event) {
        if (event.target === stage || event.target.id === "lbImage") {
          // Keep the photo open; only the backdrop/close closes it.
        }
      });
    }
    this.lightbox.addEventListener("click", function (event) {
      if (event.target === self.lightbox) self.close();
    });
    document.addEventListener("keydown", this._boundKey);

    var touchStartX = null;
    var touchStartY = null;
    this.lightbox.addEventListener("touchstart", function (event) {
      if (!event.touches || event.touches.length !== 1) return;
      touchStartX = event.touches[0].clientX;
      touchStartY = event.touches[0].clientY;
    }, { passive: true });
    this.lightbox.addEventListener("touchend", function (event) {
      if (touchStartX == null || !event.changedTouches) return;
      var dx = event.changedTouches[0].clientX - touchStartX;
      var dy = event.changedTouches[0].clientY - touchStartY;
      touchStartX = null;
      touchStartY = null;
      if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0) self.next(); else self.prev();
      }
    }, { passive: true });
  };

  Gallery.prototype._photoAt = function (position) {
    if (position < 0 || position >= this.visible.length) return null;
    var index = this.visible[position];
    return { photo: this.photos[index], index: index };
  };

  Gallery.prototype.openByPhotoIndex = function (photoIndex) {
    var position = this.visible.indexOf(photoIndex);
    if (position === -1) return;
    this.open(position);
  };

  /* Open a temporary set of photos (one story / one event).  The normal
     gallery state is saved and restored when the lightbox closes, so the
     story stacks can reuse the same accessible viewer. */
  Gallery.prototype.openSet = function (photoIndices, context, startAt) {
    if (!photoIndices || !photoIndices.length) return;
    this._savedVisible = this.visible.slice();
    this._eventContext = context || null;
    this.visible = photoIndices.slice();
    var start = Number(startAt);
    if (!isFinite(start)) start = 0;
    this.open(Math.max(0, Math.min(this.visible.length - 1, start)));
  };

  Gallery.prototype.open = function (position) {
    if (!this.lightbox || !this.visible.length) return;
    this.lastFocus = document.activeElement;
    this.current = position;
    this.lightbox.hidden = false;
    document.body.classList.add("is-lightbox");
    this._renderLightbox();
    var closeBtn = document.getElementById("lbClose");
    if (closeBtn) closeBtn.focus();
  };

  Gallery.prototype._renderLightbox = function () {
    var entry = this._photoAt(this.current);
    if (!entry) return;
    var photo = entry.photo;
    var img = document.getElementById("lbImage");
    var caption = document.getElementById("lightboxCaption");
    var eventTitle = document.getElementById("lbEvent");
    var date = document.getElementById("lbDate");
    var location = document.getElementById("lbLocation");
    var counter = document.getElementById("lbCounter");
    var prevBtn = document.getElementById("lbPrev");
    var nextBtn = document.getElementById("lbNext");

    img.classList.remove("is-loaded");
    img.alt = photo.alt || photo.caption || "我们的照片";
    img.onload = function () { img.classList.add("is-loaded"); };
    // Show the tiny inline preview immediately, then swap in the full image
    // when it has been decrypted.  The box no longer stays black while the
    // full photo is on its way.
    if (photo.lqip && /^data:image\//.test(photo.lqip)) {
      img.src = photo.lqip;
      img.classList.add("is-loaded");
    } else {
      img.removeAttribute("src");
    }
    if (window.Vault) window.Vault.image(img, photo.src, { immediate: true });
    else img.src = photo.src;
    if (eventTitle) {
      if (this._eventContext && this._eventContext.title) {
        eventTitle.textContent = this._eventContext.title;
        eventTitle.hidden = false;
      } else {
        eventTitle.textContent = "";
        eventTitle.hidden = true;
      }
    }
    var captionText = photo.caption || "";
    caption.textContent = captionText;
    caption.hidden = !captionText || !!(eventTitle && !eventTitle.hidden && captionText === eventTitle.textContent);
    date.textContent = dateLabel(photo.date || (this._eventContext && this._eventContext.date));
    location.textContent = photo.location || (this._eventContext && this._eventContext.location) || "";
    counter.textContent = (this.current + 1) + " / " + this.visible.length;
    if (prevBtn) prevBtn.disabled = this.visible.length < 2;
    if (nextBtn) nextBtn.disabled = this.visible.length < 2;

    this._preload(this.current - 1);
    this._preload(this.current + 1);
  };

  Gallery.prototype._preload = function (position) {
    var entry = this._photoAt(position);
    if (!entry) return;
    var img = new Image();
    if (window.Vault) window.Vault.image(img, entry.photo.src, { immediate: true });
    else img.src = entry.photo.src;
  };

  Gallery.prototype.close = function () {
    if (!this.lightbox || this.lightbox.hidden) return;
    this.lightbox.hidden = true;
    this.current = -1;
    document.body.classList.remove("is-lightbox");
    var img = document.getElementById("lbImage");
    if (img) img.removeAttribute("src");
    if (this._savedVisible) {
      this.visible = this._savedVisible;
      this._savedVisible = null;
      this._eventContext = null;
    }
    var eventTitle = document.getElementById("lbEvent");
    if (eventTitle) {
      eventTitle.textContent = "";
      eventTitle.hidden = true;
    }
    if (this.lastFocus && this.lastFocus.focus) this.lastFocus.focus();
  };

  Gallery.prototype.next = function () {
    if (this.visible.length < 2) return;
    this.current = (this.current + 1) % this.visible.length;
    this._renderLightbox();
  };

  Gallery.prototype.prev = function () {
    if (this.visible.length < 2) return;
    this.current = (this.current - 1 + this.visible.length) % this.visible.length;
    this._renderLightbox();
  };

  Gallery.prototype._onKey = function (event) {
    if (!this.lightbox || this.lightbox.hidden) return;
    if (event.key === "Escape") { event.preventDefault(); this.close(); return; }
    if (event.key === "ArrowLeft") { event.preventDefault(); this.prev(); return; }
    if (event.key === "ArrowRight") { event.preventDefault(); this.next(); return; }
    if (event.key === "Tab") {
      var focusable = this.lightbox.querySelectorAll("button:not([disabled])");
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    }
  };

  Gallery.prototype._random = function () {
    if (!this.visible.length) return;
    var position = Math.floor(Math.random() * this.visible.length);
    this.open(position);
  };

  root.Gallery = Gallery;
})(typeof globalThis !== "undefined" ? globalThis : this);
