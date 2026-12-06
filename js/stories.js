/* Timeline of stories. */
(function (root) {
  "use strict";

  var DU = root.DateUtils;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function formatDate(value) {
    if (!value) return "";
    try { return DU.formatCN(value); } catch (e) { return value; }
  }

  function imageFor(photo) {
    var img = document.createElement("img");
    img.alt = photo.alt || photo.caption || "";
    img.loading = "lazy";
    img.decoding = "async";
    if (window.Vault) window.Vault.image(img, photo.thumb || photo.src);
    else img.src = photo.thumb || photo.src;
    return img;
  }

  function Stories(options) {
    this.stories = options.stories || [];
    this.photos = options.photos || [];
    this.videos = options.videos || [];
    this.list = options.list;
    this.gallery = options.gallery;
    this.photoIndex = {};
    this.videoIndex = {};
    this.walls = [];
    this.photos.forEach(function (photo, index) {
      if (photo && photo.id) this.photoIndex[photo.id] = index;
    }, this);
    this.videos.forEach(function (video) {
      if (video && video.id) this.videoIndex[video.id] = video;
    }, this);
    if (options.defer) this._prepare();
    else this._render();
    var self = this;
    this._onResize = function () { self._schedulePhotoGrids(); };
    window.addEventListener("resize", this._onResize);
  }

  Stories.prototype._resolve = function (story) {
    var self = this;
    var ids = story.photoIds || [];
    return ids.map(function (id) {
      var index = self.photoIndex[id];
      if (index == null) return null;
      return { photo: self.photos[index], index: index };
    }).filter(Boolean);
  };

  Stories.prototype._prepare = function () {
    if (!this.list) return null;
    this.list.textContent = "";
    if (!this.stories.length) {
      var empty = el("li", "story story--empty");
      empty.appendChild(el("p", null, "还没有故事。等你的第一张照片。"));
      this.list.appendChild(empty);
      this._ordered = [];
      return this._ordered;
    }
    this._ordered = this.stories.slice().sort(function (a, b) {
      return String(a.date || "9999-99-99").localeCompare(String(b.date || "9999-99-99"));
    });
    return this._ordered;
  };

  Stories.prototype._render = function () {
    var self = this;
    var ordered = this._prepare();
    if (!ordered) return;
    ordered.forEach(function (story, i) {
      var resolved = self._resolve(story);
      self.list.appendChild(self._buildStory(story, resolved, i));
    });
    this._schedulePhotoGrids();
  };

  /* Chunked build, one story per task.  The timeline is ~20 000 px of DOM and
     building it in one go froze the unlock screen; called right after the site
     is on screen it fills the section in behind the gate fade. */
  Stories.prototype.buildAll = function (done) {
    var self = this;
    var ordered = this._ordered || [];
    var run = function () {
      if (self._builtIndex == null) self._builtIndex = 0;
      if (self._builtIndex >= ordered.length) {
        self._schedulePhotoGrids();
        if (done) done();
        return;
      }
      var index = self._builtIndex++;
      self.list.appendChild(self._buildStory(ordered[index], self._resolve(ordered[index]), index));
      // Lay this story out now instead of leaving all seven to be laid out in
      // one go when the next section asks for its size.
      void self.list.offsetHeight;
      setTimeout(run, 0);
    };
    run();
  };

  Stories.prototype._buildStory = function (story, resolved, index) {
    var self = this;
    if (story && (story.layout === "wall" || story.layout === "photo-wall")) {
      return this._buildWall(story, resolved, index);
    }
    var li = el("li", "story reveal");
    li.dataset.story = story.id || String(index);

    var rail = el("div", "story__rail");
    rail.appendChild(el("span", "story__dot"));
    li.appendChild(rail);

    var card = el("article", "story__card");
    var copy = el("div", "story__copy");
    var coverResolved = resolved;
    if (!coverResolved.length && story.coverId && this.photoIndex[story.coverId] != null) {
      var coverIndex = this.photoIndex[story.coverId];
      coverResolved = [{ photo: this.photos[coverIndex], index: coverIndex }];
    }
    var date = el("time", "story__date", formatDate(story.date));
    if (story.date) date.dateTime = story.date;
    copy.appendChild(date);
    if (story.tag) copy.appendChild(el("p", "story__tag", story.tag));
    copy.appendChild(el("h3", "story__title", story.title || "一段回忆"));
    var text = el("p", "story__text", story.text || "");
    if (/\[待补充|待补充/.test(story.text || "")) text.classList.add("is-todo");
    if (story.text) copy.appendChild(text);

    var metaBits = [];
    if (story.location) metaBits.push(story.location);
    var groupCount = (story.photoGroups || []).reduce(function (n, group) {
      return n + (group.photoIds ? group.photoIds.length : 0);
    }, 0);
    metaBits.push((resolved.length + groupCount) + " 张照片");
    copy.appendChild(el("p", "story__meta", metaBits.join(" · ")));

    var expandBtn = null;
    var panel = this._buildPanel(story, resolved);
    var expanded = false;
    function toggle(force) {
      var next = typeof force === "boolean" ? force : !expanded;
      expanded = next;
      panel.hidden = !next;
      li.classList.toggle("is-expanded", next);
      openBtn.textContent = next ? "收起" : "展开两列";
      openBtn.setAttribute("aria-expanded", next ? "true" : "false");
      if (expandBtn) {
        expandBtn.textContent = next ? "收起" : "展开两列";
        expandBtn.setAttribute("aria-expanded", next ? "true" : "false");
      }
      if (next && panel.dataset.built !== "1") self._fillPanel(panel, story, resolved);
      if (next) {
        setTimeout(function () {
          if (expanded) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 40);
      }
    }

    var openBtn = el("button", "story__open", "展开两列");
    openBtn.type = "button";
    openBtn.setAttribute("aria-expanded", "false");
    openBtn.setAttribute("aria-controls", panel.id);
    openBtn.addEventListener("click", function () { toggle(); });
    if (!resolved.length) openBtn.hidden = true;
    copy.appendChild(openBtn);
    card.appendChild(copy);
    var stackWrap = this._buildStack(story, coverResolved, toggle);
    expandBtn = stackWrap.querySelector(".stack__expand");
    if (!resolved.length) {
      var coverStack = stackWrap.querySelector(".stack");
      if (coverStack) {
        coverStack.disabled = true;
        coverStack.classList.add("stack--cover");
        coverStack.querySelectorAll("img").forEach(function (img) { img.loading = "lazy"; });
      }
      var coverCount = stackWrap.querySelector(".stack__count");
      if (coverCount) coverCount.hidden = true;
      var coverControls = stackWrap.querySelector(".stack__controls");
      if (coverControls) coverControls.hidden = true;
    }
    card.appendChild(stackWrap);
    li.appendChild(card);
    var photoGroups = this._buildPhotoGroups(story);
    if (photoGroups) li.appendChild(photoGroups);
    var videoAlbum = this._buildVideoAlbum(story);
    if (videoAlbum) li.appendChild(videoAlbum);
    if (resolved.length) li.appendChild(panel);
    return li;
  };

  Stories.prototype._layoutPhotoGrids = function () {
    if (!this.list) return;
    var grids = this.list.querySelectorAll(".photo-album__grid");
    grids.forEach(function (grid) {
      var n = grid.children.length;
      if (!n) { grid.classList.remove("is-two-row"); return; }
      var cs = getComputedStyle(grid);
      var gap = parseFloat(cs.columnGap) || parseFloat(cs.gap) || 8;
      var item = grid.querySelector(".photo-album__thumb");
      var itemWidth = item ? item.getBoundingClientRect().width : 0;
      var available = grid.clientWidth;
      if (!itemWidth || !available) return;
      var needed = n * itemWidth + (n - 1) * gap;
      grid.classList.toggle("is-two-row", needed > available + 1);
    });
  };

  Stories.prototype._schedulePhotoGrids = function () {
    var self = this;
    if (this._gridRaf) cancelAnimationFrame(this._gridRaf);
    this._gridRaf = requestAnimationFrame(function () {
      self._gridRaf = 0;
      self._layoutPhotoGrids();
      self._layoutWalls();
    });
  };

  Stories.prototype.refreshLayout = function () {
    this._schedulePhotoGrids();
  };

  /* A full-width photo wall for the few dates that deserve a spread of
     their own (anniversary / birthday).  No cover card, no click-to-expand:
     the title, date and every photo are visible at once. */
  Stories.prototype._buildWall = function (story, resolved, index) {
    var self = this;
    var li = el("li", "story story--wall reveal");
    li.dataset.story = story.id || String(index);

    var section = el("section", "story-wall");
    section.setAttribute("aria-label", story.title || "一段回忆");

    var head = el("header", "story-wall__head");
    head.appendChild(el("h3", "story-wall__title", story.title || "一段回忆"));
    var metaBits = [resolved.length + " 张"];
    if (story.date) metaBits.push(formatDate(story.date));
    head.appendChild(el("span", "story-wall__meta", metaBits.join(" · ")));
    section.appendChild(head);
    if (story.text) section.appendChild(el("p", "story-wall__text", story.text));

    var grid = el("div", "story-wall__grid");
    resolved.forEach(function (entry, i) {
      var photo = entry.photo;
      var ratio = (photo.width || 4) / (photo.height || 3);
      if (!isFinite(ratio) || ratio <= 0) ratio = 4 / 3;
      var button = el("button", "story-wall__item");
      button.type = "button";
      button.dataset.ratio = String(ratio);
      button.setAttribute("aria-label", "查看 " + (story.title || "照片") + " 第 " + (i + 1) + " 张");
      if (photo.lqip) button.style.backgroundImage = 'url("' + photo.lqip + '")';
      var img = document.createElement("img");
      img.alt = photo.alt || photo.caption || "";
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      img.width = photo.width || 1200;
      img.height = photo.height || 900;
      if (window.Vault) window.Vault.image(img, photo.thumb || photo.src);
      else img.src = photo.thumb || photo.src;
      img.addEventListener("load", function () { button.classList.add("is-loaded"); });
      button.appendChild(img);
      if (img.complete && img.naturalWidth) button.classList.add("is-loaded");
      button.addEventListener("click", function () {
        self._openAt(story, resolved, i);
      });
      grid.appendChild(button);
    });
    section.appendChild(grid);
    li.appendChild(section);
    this.walls.push({ grid: grid, story: story });
    return li;
  };

  /* Justify each row of the wall to the container width so the photos sit
     edge to edge like a contact sheet, keeping their real aspect ratio.
     Rows are balanced so the last row is never a lonely leftover. */
  Stories.prototype._layoutWalls = function () {
    if (!this.walls.length) return;
    var narrow = window.innerWidth < 720;
    var target = narrow ? 152 : 238;
    var self = this;
    this.walls.forEach(function (wall) {
      var grid = wall.grid;
      var avail = grid.clientWidth;
      if (!avail) return;
      var gap = parseFloat(getComputedStyle(grid).columnGap) || 6;
      var items = Array.prototype.slice.call(grid.children);
      var n = items.length;
      if (!n) return;
      var ratios = items.map(function (item) {
        return parseFloat(item.dataset.ratio) || 4 / 3;
      });
      var total = ratios.reduce(function (a, b) { return a + b; }, 0);
      var rowsCount = Math.max(1, Math.min(5, Math.round((total * target + (n - 1) * gap) / avail)));
      var rows = self._partitionWallRows(ratios, rowsCount, avail, gap, target);
      if (!rows) {
        rows = [];
        var row = [];
        var sum = 0;
        items.forEach(function (item, i) {
          row.push(i);
          sum += ratios[i];
          if (sum * target + (row.length - 1) * gap >= avail) {
            rows.push(row);
            row = [];
            sum = 0;
          }
        });
        if (row.length) rows.push(row);
      }
      rows.forEach(function (indices, rowIndex) {
        var sum = 0;
        indices.forEach(function (i) { sum += ratios[i]; });
        var last = rowIndex === rows.length - 1;
        var height = target;
        var lastFull = sum * target + (indices.length - 1) * gap >= avail * 0.72;
        if (!last || lastFull) height = (avail - (indices.length - 1) * gap) / sum;
        height = Math.max(92, Math.min(height, narrow ? 250 : 330));
        indices.forEach(function (i) {
          var item = items[i];
          item.style.width = (ratios[i] * height) + "px";
          item.style.height = height + "px";
        });
      });
    });
  };

  /* Pick contiguous row breaks that keep every row close to the full width. */
  Stories.prototype._partitionWallRows = function (ratios, k, avail, gap, target) {
    var n = ratios.length;
    k = Math.max(1, Math.min(k, n));
    var prefix = [0];
    for (var i = 0; i < n; i++) prefix.push(prefix[i] + ratios[i]);
    var INF = Infinity;
    var dp = [];
    var from = [];
    for (var a = 0; a <= k; a++) {
      dp.push(new Array(n + 1).fill(INF));
      from.push(new Array(n + 1).fill(-1));
    }
    dp[0][0] = 0;
    for (a = 1; a <= k; a++) {
      for (i = a; i <= n; i++) {
        for (var j = a - 1; j < i; j++) {
          if (!isFinite(dp[a - 1][j])) continue;
          var sum = prefix[i] - prefix[j];
          var count = i - j;
          var height = (avail - (count - 1) * gap) / sum;
          if (height < 90 || height > 380) continue;
          var width = sum * target + (count - 1) * gap;
          var cost = dp[a - 1][j] + (width - avail) * (width - avail);
          if (cost < dp[a][i]) {
            dp[a][i] = cost;
            from[a][i] = j;
          }
        }
      }
    }
    if (!isFinite(dp[k][n])) return null;
    var rows = [];
    var end = n;
    for (a = k; a >= 1; a--) {
      var start = from[a][end];
      var indices = [];
      for (i = start; i < end; i++) indices.push(i);
      rows.unshift(indices);
      end = start;
    }
    return rows;
  };

  Stories.prototype._buildPhotoGroups = function (story) {    var self = this;
    var groups = story && story.photoGroups;
    if (!groups || !groups.length) return null;
    var fragment = document.createDocumentFragment();
    var any = false;
    groups.forEach(function (group) {
      if (!group || !group.photoIds || !group.photoIds.length) return;
      // A "wall" group is a full-width contact sheet instead of a thumbnail
      // grid (anniversary / birthday spreads).  It lives in the same flow as
      // the other groups, so it can sit between two dates.
      if (group.layout === "wall") {
        var wallSection = self._buildInlineWall(story, group);
        if (!wallSection) return;
        any = true;
        fragment.appendChild(wallSection);
        return;
      }
      var resolved = self._resolveGroup(group);
      if (!resolved.length) return;
      any = true;
      var section = el("section", "photo-album");
      var head = el("div", "photo-album__head");
      head.appendChild(el("h3", null, group.title || "照片"));
      var bits = [resolved.length + " 张"];
      if (group.date) bits.push(formatDate(group.date));
      head.appendChild(el("span", "photo-album__meta", bits.join(" · ")));
      section.appendChild(head);
      if (group.text) section.appendChild(el("p", "photo-album__text", group.text));
      var grid = el("div", "photo-album__grid");
      resolved.forEach(function (entry, i) {
        var button = el("button", "photo-album__thumb");
        button.type = "button";
        button.setAttribute("aria-label", "查看 " + (group.title || "照片") + " 第 " + (i + 1) + " 张");
        var img = document.createElement("img");
        img.alt = entry.photo.alt || entry.photo.caption || "";
        img.loading = "lazy";
        img.decoding = "async";
        img.draggable = false;
        if (window.Vault) window.Vault.image(img, entry.photo.thumb || entry.photo.src);
        else img.src = entry.photo.thumb || entry.photo.src;
        if (entry.photo.lqip) button.style.backgroundImage = 'url("' + entry.photo.lqip + '")';
        button.appendChild(img);
        button.addEventListener("click", function () {
          self._openGroup(story, group, i);
        });
        grid.appendChild(button);
      });
      section.appendChild(grid);
      fragment.appendChild(section);
    });
    return any ? fragment : null;
  };

  Stories.prototype._resolveGroup = function (group) {
    var self = this;
    return (group.photoIds || []).map(function (id) {
      var index = self.photoIndex[id];
      if (index == null) return null;
      return { photo: self.photos[index], index: index };
    }).filter(Boolean);
  };

  /* Full-width spread used inside a story's photo-group flow. */
  Stories.prototype._buildInlineWall = function (story, group) {
    var self = this;
    var resolved = this._resolveGroup(group);
    if (!resolved.length) return null;
    var section = el("section", "story-wall story-wall--inline");
    section.setAttribute("aria-label", group.title || story.title || "照片墙");

    var head = el("header", "story-wall__head");
    head.appendChild(el("h3", "story-wall__title", group.title || "照片"));
    var bits = [resolved.length + " 张"];
    if (group.date) bits.push(formatDate(group.date));
    head.appendChild(el("span", "story-wall__meta", bits.join(" · ")));
    section.appendChild(head);
    if (group.text) section.appendChild(el("p", "story-wall__text", group.text));

    var grid = el("div", "story-wall__grid");
    resolved.forEach(function (entry, i) {
      var photo = entry.photo;
      var ratio = (photo.width || 4) / (photo.height || 3);
      if (!isFinite(ratio) || ratio <= 0) ratio = 4 / 3;
      var button = el("button", "story-wall__item");
      button.type = "button";
      button.dataset.ratio = String(ratio);
      button.setAttribute("aria-label", "查看 " + (group.title || "照片") + " 第 " + (i + 1) + " 张");
      if (photo.lqip) button.style.backgroundImage = 'url("' + photo.lqip + '")';
      var img = document.createElement("img");
      img.alt = photo.alt || photo.caption || "";
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      img.width = photo.width || 1200;
      img.height = photo.height || 900;
      if (window.Vault) window.Vault.image(img, photo.thumb || photo.src);
      else img.src = photo.thumb || photo.src;
      img.addEventListener("load", function () { button.classList.add("is-loaded"); });
      button.appendChild(img);
      if (img.complete && img.naturalWidth) button.classList.add("is-loaded");
      button.addEventListener("click", function () { self._openGroup(story, group, i); });
      grid.appendChild(button);
    });
    section.appendChild(grid);
    this.walls.push({ grid: grid, story: story });
    return section;
  };

  Stories.prototype._openGroup = function (story, group, position) {
    var resolved = this._resolveGroup(group);
    if (!resolved.length || !this.gallery) return;
    var indices = resolved.map(function (entry) { return entry.index; });
    this.gallery.openSet(indices, {
      title: group.title || story.title || "",
      date: group.date || story.date || "",
      location: story.location || ""
    }, position);
  };

  Stories.prototype._buildVideoAlbum = function (story) {
    var self = this;
    var albums = story && story.videoAlbums;
    if (!albums || !albums.length) albums = story && story.videoAlbum ? [story.videoAlbum] : [];
    var fragment = document.createDocumentFragment();
    var any = false;
    albums.forEach(function (album) {
      if (!album || !album.videoIds || !album.videoIds.length) return;
      var videos = album.videoIds.map(function (id) { return self.videoIndex[id]; }).filter(Boolean);
      if (!videos.length) return;
      any = true;
      var section = el("section", "video-album");
      var head = el("div", "video-album__head");
      head.appendChild(el("h3", null, album.title || "校园视频"));
      head.appendChild(el("span", "video-album__count", videos.length + " 段"));
      section.appendChild(head);
      var strip = el("div", "video-strip");
      videos.forEach(function (video) {
        var card = el("figure", "video-card");
        var media = document.createElement("video");
        if (window.Vault) window.Vault.video(media, video.src, video.stream);
        else media.src = video.src;
        media.poster = "";
        media.dataset.poster = video.poster || "";
        media.controls = true;
        media.preload = "none";
        media.playsInline = true;
        media.setAttribute("playsinline", "");
        media.setAttribute("webkit-playsinline", "");
        media.setAttribute("aria-label", (album.title || "校园视频") + " " + (video.label || ""));
        media.addEventListener("play", function () {
          document.dispatchEvent(new CustomEvent("site-video-play"));
        });
        media.addEventListener("pause", function () {
          document.dispatchEvent(new CustomEvent("site-video-pause"));
        });
        media.addEventListener("ended", function () {
          document.dispatchEvent(new CustomEvent("site-video-pause"));
        });
        card.appendChild(media);
        if (video.poster) {
          if ("IntersectionObserver" in window) {
            var posterObserver = new IntersectionObserver(function (entries) {
              entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                  if (window.Vault) window.Vault.poster(media, video.poster, { immediate: true });
                  else media.poster = video.poster;
                  posterObserver.disconnect();
                }
              });
            }, { rootMargin: "400px 0px" });
            posterObserver.observe(card);
          } else {
            if (window.Vault) window.Vault.poster(media, video.poster, { immediate: true });
            else media.poster = video.poster;
          }
        }
        var caption = el("figcaption", "video-card__label");
        caption.appendChild(el("strong", null, video.label || ""));
        if (video.duration) caption.appendChild(el("span", "video-card__time", Math.round(video.duration) + "s"));
        card.appendChild(caption);
        strip.appendChild(card);
      });
      section.appendChild(strip);
      fragment.appendChild(section);
    });
    return any ? fragment : null;
  };

  Stories.prototype._buildPanel = function (story) {
    var panel = el("div", "story__gallery");
    panel.id = "story-gallery-" + (story.id || String(Math.random()).slice(2));
    panel.hidden = true;
    panel.dataset.built = "0";
    panel.setAttribute("aria-label", (story.title || "一段回忆") + "的全部照片");
    return panel;
  };

  Stories.prototype._fillPanel = function (panel, story, resolved) {
    var self = this;
    panel.dataset.built = "1";
    var inner = el("div", "story__gallery-inner");
    resolved.forEach(function (entry, i) {
      var button = el("button", "story__thumb");
      button.type = "button";
      button.setAttribute("aria-label", "查看第 " + (i + 1) + " 张照片");
      var img = document.createElement("img");
      img.alt = entry.photo.alt || entry.photo.caption || "";
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      if (window.Vault) window.Vault.image(img, entry.photo.thumb || entry.photo.src);
      else img.src = entry.photo.thumb || entry.photo.src;
      if (entry.photo.lqip) button.style.backgroundImage = 'url("' + entry.photo.lqip + '")';
      button.appendChild(img);
      button.addEventListener("click", function () {
        self._openAt(story, resolved, i);
      });
      inner.appendChild(button);
    });
    panel.appendChild(inner);
  };

  Stories.prototype._buildStack = function (story, resolved, toggle) {
    var self = this;
    var wrap = el("div", "stack-wrap");
    var stack = el("button", "stack");
    stack.type = "button";
    stack.dataset.top = "0";
    stack.style.setProperty("--stack-count", String(Math.max(resolved.length, 1)));
    stack.setAttribute("aria-label", this._stackLabel(story, resolved, 0));

    if (!resolved.length) {
      var empty = el("span", "stack__empty", "照片待补");
      stack.appendChild(empty);
      stack.disabled = true;
      wrap.appendChild(stack);
      return wrap;
    }

    var layerNames = ["back", "mid", "top"];
    layerNames.forEach(function (name) {
      var layer = el("span", "stack__layer stack__layer--" + name);
      var img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.draggable = false;
      layer.appendChild(img);
      stack.appendChild(layer);
    });

    var count = el("span", "stack__count", resolved.length + " 张");
    stack.appendChild(count);

    var controls = el("div", "stack__controls");
    var prev = el("button", "stack__arrow", "‹");
    prev.type = "button";
    prev.setAttribute("aria-label", "上一张照片");
    var next = el("button", "stack__arrow", "›");
    next.type = "button";
    next.setAttribute("aria-label", "下一张照片");
    var progress = el("span", "stack__progress");
    var expand = el("button", "stack__expand", "展开两列");
    expand.type = "button";
    expand.setAttribute("aria-label", "展开两列查看全部照片");
    expand.setAttribute("aria-expanded", "false");

    controls.appendChild(prev);
    controls.appendChild(progress);
    controls.appendChild(next);
    controls.appendChild(expand);

    if (resolved.length < 2) {
      prev.hidden = true;
      next.hidden = true;
    }

    prev.addEventListener("click", function () { self._cycle(stack, -1, story, resolved); });
    next.addEventListener("click", function () { self._cycle(stack, 1, story, resolved); });
    expand.addEventListener("click", function () { toggle(); });

    var pointer = { id: null, x: 0, y: 0, moved: false };
    stack.addEventListener("pointerdown", function (event) {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointer.id = event.pointerId;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.moved = false;
      try { stack.setPointerCapture(event.pointerId); } catch (e) { /* ignore */ }
    });
    stack.addEventListener("pointermove", function (event) {
      if (pointer.id !== event.pointerId) return;
      var dx = event.clientX - pointer.x;
      var dy = event.clientY - pointer.y;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        pointer.moved = true;
        stack.style.transform = "translateX(" + Math.max(-26, Math.min(26, dx * 0.22)) + "px)";
      }
    });
    stack.addEventListener("pointerup", function (event) {
      if (pointer.id !== event.pointerId) return;
      var dx = event.clientX - pointer.x;
      var wasMoved = pointer.moved && Math.abs(dx) > 34;
      pointer.id = null;
      stack.style.transform = "";
      try { stack.releasePointerCapture(event.pointerId); } catch (e) { /* ignore */ }
      if (wasMoved) {
        stack.dataset.swiped = "1";
        self._cycle(stack, dx < 0 ? 1 : -1, story, resolved);
        setTimeout(function () { stack.dataset.swiped = ""; }, 450);
      }
    });
    stack.addEventListener("pointercancel", function () {
      pointer.id = null;
      stack.style.transform = "";
    });
    stack.addEventListener("click", function (event) {
      if (stack.dataset.swiped) {
        event.preventDefault();
        return;
      }
      toggle();
    });
    stack.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        self._cycle(stack, -1, story, resolved);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        self._cycle(stack, 1, story, resolved);
      }
    });

    wrap.appendChild(stack);
    wrap.appendChild(controls);
    var topIndex = parseInt(stack.dataset.top, 10) || 0;
    var self2 = this;
    var paint = function (loadImages) {
      self2._paint(stack, resolved, topIndex, story, loadImages);
    };
    paint(false);
    if ("IntersectionObserver" in window) {
      var coverObserver = new IntersectionObserver(function (entries) {
        if (entries.some(function (entry) { return entry.isIntersecting; })) {
          coverObserver.disconnect();
          paint(true);
        }
      }, { rootMargin: "600px 0px" });
      coverObserver.observe(wrap);
    } else {
      paint(true);
    }
    return wrap;
  };

  Stories.prototype._stackLabel = function (story, resolved, top) {
    var n = resolved.length;
    if (!n) return (story.title || "一段回忆") + "，照片待补";
    return (story.title || "一段回忆") + "，" + n + " 张照片，当前第 " + (top + 1) + " 张。左右滑动切换，点开展开两列。";
  };

  Stories.prototype._paint = function (stack, resolved, topIndex, story, loadImages) {
    var n = resolved.length;
    if (!n) return;
    var top = resolved[topIndex % n];
    var mid = resolved[(topIndex + 1) % n];
    var back = resolved[(topIndex + 2) % n];
    var layers = stack.querySelectorAll(".stack__layer img");
    var layerEls = stack.querySelectorAll(".stack__layer");
    if (layers[0] && back) {
      if (loadImages !== false) {
        if (window.Vault) window.Vault.image(layers[0], back.photo.thumb || back.photo.src, { immediate: true });
        else layers[0].src = back.photo.thumb || back.photo.src;
      }
      if (layerEls[0] && back.photo.lqip) layerEls[0].style.backgroundImage = 'url("' + back.photo.lqip + '")';
    }
    if (layers[1] && mid) {
      if (loadImages !== false) {
        if (window.Vault) window.Vault.image(layers[1], mid.photo.thumb || mid.photo.src, { immediate: true });
        else layers[1].src = mid.photo.thumb || mid.photo.src;
      }
      if (layerEls[1] && mid.photo.lqip) layerEls[1].style.backgroundImage = 'url("' + mid.photo.lqip + '")';
    }
    if (layers[2] && top) {
      if (loadImages !== false) {
        if (window.Vault) window.Vault.image(layers[2], top.photo.thumb || top.photo.src, { immediate: true });
        else layers[2].src = top.photo.thumb || top.photo.src;
      }
      layers[2].alt = top.photo.alt || top.photo.caption || "";
      if (layerEls[2] && top.photo.lqip) layerEls[2].style.backgroundImage = 'url("' + top.photo.lqip + '")';
    }
    var topLayer = stack.querySelector(".stack__layer--top");
    if (topLayer) topLayer.classList.toggle("is-single", n === 1);
    var backLayer = stack.querySelector(".stack__layer--back");
    var midLayer = stack.querySelector(".stack__layer--mid");
    if (backLayer) backLayer.hidden = n < 3;
    if (midLayer) midLayer.hidden = n < 2;
    var progress = stack.parentNode.querySelector(".stack__progress");
    if (progress) progress.textContent = (topIndex % n + 1) + " / " + n;
    stack.dataset.top = String(topIndex % n);
    stack.setAttribute("aria-label", this._stackLabel(story, resolved, topIndex % n));
    var count = stack.querySelector(".stack__count");
    if (count) count.textContent = n + " 张";
  };

  Stories.prototype._cycle = function (stack, delta, story, resolved) {
    var n = resolved.length;
    if (n < 2) return;
    var current = parseInt(stack.dataset.top, 10) || 0;
    var next = (current + delta + n) % n;
    stack.classList.remove("is-cycling");
    void stack.offsetWidth;
    stack.classList.add("is-cycling");
    this._paint(stack, resolved, next, story);
    setTimeout(function () { stack.classList.remove("is-cycling"); }, 380);
  };

  Stories.prototype._open = function (story, resolved) {
    if (!resolved.length || !this.gallery) return;
    var indices = resolved.map(function (entry) { return entry.index; });
    this.gallery.openSet(indices, {
      title: story.title || "",
      date: story.date || "",
      location: story.location || ""
    });
  };

  Stories.prototype._openAt = function (story, resolved, position) {
    if (!resolved.length || !this.gallery) return;
    var indices = resolved.map(function (entry) { return entry.index; });
    this.gallery.openSet(indices, {
      title: story.title || "",
      date: story.date || "",
      location: story.location || ""
    }, position);
  };

  root.Stories = Stories;
})(typeof globalThis !== "undefined" ? globalThis : this);
