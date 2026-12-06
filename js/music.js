/* Background music. */
(function (root) {
  "use strict";

  var NOTE = {
    C2: 36, D2: 38, E2: 40, F2: 41, G2: 43, A2: 45, B2: 47,
    C3: 48, D3: 50, E3: 52, F3: 53, G3: 55, A3: 57, B3: 59,
    C4: 60, D4: 62, E4: 64, F4: 65, G4: 67, A4: 69, B4: 71,
    C5: 72, D5: 74, E5: 76, F5: 77, G5: 79, A5: 81, B5: 83,
    C6: 84, D6: 86, E6: 88, F6: 89, G6: 91, A6: 93, B6: 95
  };

  // Eight bars: Cmaj7 / Am7 / Fmaj7 / G / Em7 / Am7 / Dm7 / G
  var CHORDS = [
    { pad: [NOTE.C3, NOTE.G3, NOTE.B3, NOTE.E4], notes: [NOTE.C5, NOTE.E5, NOTE.G5, NOTE.B5] },
    { pad: [NOTE.A2, NOTE.E3, NOTE.G3, NOTE.C4], notes: [NOTE.A4, NOTE.C5, NOTE.E5, NOTE.G5] },
    { pad: [NOTE.F2, NOTE.C3, NOTE.E3, NOTE.A3], notes: [NOTE.F4, NOTE.A4, NOTE.C5, NOTE.E5] },
    { pad: [NOTE.G2, NOTE.D3, NOTE.G3, NOTE.B3], notes: [NOTE.G4, NOTE.B4, NOTE.D5, NOTE.G5] },
    { pad: [NOTE.E2, NOTE.B2, NOTE.E3, NOTE.G3], notes: [NOTE.E4, NOTE.G4, NOTE.B4, NOTE.E5] },
    { pad: [NOTE.A2, NOTE.E3, NOTE.G3, NOTE.C4], notes: [NOTE.A4, NOTE.C5, NOTE.E5, NOTE.G5] },
    { pad: [NOTE.D2, NOTE.A2, NOTE.C3, NOTE.F3], notes: [NOTE.D4, NOTE.F4, NOTE.A4, NOTE.C5] },
    { pad: [NOTE.G2, NOTE.D3, NOTE.G3, NOTE.B3], notes: [NOTE.G4, NOTE.B4, NOTE.D5, NOTE.G5] }
  ];
  var PATTERN = [0, 2, 1, 3, 2, 1, 3, 2];

  function midiToHz(note) {
    return 440 * Math.pow(2, (note - 69) / 12);
  }

  function MusicBox(options) {
    options = options || {};
    this.tracks = (options.tracks || []).filter(function (track) {
      return track && track.src;
    });
    if (!this.tracks.length && options.src) {
      this.tracks = [{ src: options.src, title: options.title || "", artist: "" }];
    }
    this.trackIndex = 0;
    this.mode = options.mode === "file" && this.tracks.length ? "file" : "generated";
    this.src = this.tracks.length ? this.tracks[0].src : (options.src || "");
    this.volume = typeof options.volume === "number" ? options.volume : 0.5;
    this.duckFactor = typeof options.duckFactor === "number" ? options.duckFactor : 0.3;
    this.ducked = false;
    this.onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : function () {};
    this.onTrackChange = typeof options.onTrackChange === "function" ? options.onTrackChange : function () {};
    this.playing = false;
    this.ctx = null;
    this.master = null;
    this.dry = null;
    this.wet = null;
    this.reverb = null;
    this._timer = null;
    this._nextTime = 0;
    this._step = 0;
    this._bar = 0;
    this.audio = options.audio || null;
    this._providedCtx = options.context || null;
    this._duckCtx = null;
    this._gainNode = null;
    this._gainTried = false;
    this.keepFirst = !!options.keepFirst;
    if (this.audio && this.keepFirst) this.audio.__vaultPlainFirst = true;
    this._fileFailed = false;
    this._endedBound = false;
    this._loadingIndex = -1;
    this._switchToken = 0;
    this._wantPlay = false;
    this._prefetched = {};
    this._stallTimer = null;
  }

  /* The <audio> element is created on first use and its events are wired once;
     every track swap goes through it so nothing starts playing twice. */
  MusicBox.prototype._ensureAudio = function () {
    var self = this;
    if (!this.audio) this.audio = new Audio();
    if (!this.audio.__vaultBound) {
      this.audio.__vaultBound = true;
      this.audio.addEventListener("play", function () { self._applyVolume(); });
      this.audio.addEventListener("pause", function () { self._applyVolume(); });
      this.audio.addEventListener("error", function () {
        self._fileFailed = true;
        if (self.playing) {
          self.stop();
          self.start();
        }
      });
    }
    return this.audio;
  };

  /* Prefetch the track after the current one while the song is close to its
     end, so the automatic advance does not have to wait for a download. */
  MusicBox.prototype.prefetchNext = function () {
    if (this.tracks.length < 2) return;
    if (!root.Vault || !root.Vault.prefetchAudio) return;
    var next = this.tracks[(this.trackIndex + 1) % this.tracks.length];
    if (!next || !next.src || this.tracks[this.trackIndex] === next) return;
    if (this._prefetched[next.src]) return;
    this._prefetched[next.src] = true;
    root.Vault.prefetchAudio(next.src);
  };

  MusicBox.prototype.currentTrack = function () {
    return this.tracks[this.trackIndex] || null;
  };

  MusicBox.prototype._effectiveVolume = function () {
    return Math.max(0, Math.min(1, this.volume * (this.ducked ? this.duckFactor : 1)));
  };

  /* iOS ignores `<audio>.volume` (it is read-only there), so the only way to
     make the music quieter while a video plays is to route the element
     through a WebAudio gain node.  Everywhere else the element volume keeps
     working and nothing is routed. */
  function isIOS() {
    try {
      var nav = root.navigator || {};
      var ua = String(nav.userAgent || "");
      if (/iPad|iPhone|iPod/.test(ua)) return true;
      return nav.platform === "MacIntel" && Number(nav.maxTouchPoints) > 1;
    } catch (e) {
      return false;
    }
  }

  MusicBox.prototype._routeGain = function () {
    if (this._gainNode || this._gainTried) return this._gainNode;
    this._gainTried = true;
    if (!isIOS() || !this.audio) return null;
    var Ctx = root.AudioContext || root.webkitAudioContext;
    var ctx = this._providedCtx || (Ctx ? new Ctx() : null);
    if (!ctx) return null;
    // Only route the music if the context is really running: a suspended
    // context would silence the song completely, which is worse than music
    // that cannot be turned down.
    var self = this;
    var connect = function () {
      if (self._gainNode) return self._gainNode;
      try {
        var source = ctx.createMediaElementSource(self.audio);
        var gain = ctx.createGain();
        gain.gain.value = self._effectiveVolume();
        source.connect(gain);
        gain.connect(ctx.destination);
        self._duckCtx = ctx;
        self._gainNode = gain;
        self.audio.volume = 1;
        return gain;
      } catch (e) {
        self._duckCtx = null;
        self._gainNode = null;
        return null;
      }
    };
    if (ctx.state === "running") return connect();
    var resumed = ctx.resume ? ctx.resume() : null;
    if (resumed && resumed.then) {
      resumed.then(function () {
        if (ctx.state === "running" && self.playing) connect();
      }, function () { /* ignore */ });
    }
    return null;
  };

  MusicBox.prototype._applyVolume = function () {
    var v = this._effectiveVolume();
    if (this.audio) {
      if (this._gainNode && this._duckCtx) {
        try {
          this._gainNode.gain.setTargetAtTime(Math.max(0.0001, v), this._duckCtx.currentTime, 0.12);
        } catch (e) {
          this._gainNode.gain.value = v;
        }
        try {
          var node = this._gainNode;
          setTimeout(function () {
            try {
              root.document.body.setAttribute("data-music-gain-live", node.gain.value.toFixed(3));
            } catch (e) { /* ignore */ }
          }, 350);
        } catch (e) { /* ignore */ }
        if (this._duckCtx.state === "suspended" && this._duckCtx.resume && this.playing) {
          this._duckCtx.resume().catch(function () { /* ignore */ });
        }
      } else {
        this.audio.volume = v;
      }
      // Some mobile browsers pause a background <audio> when a <video>
      // starts.  Keep it alive: the video's play() is a user gesture, so
      // resuming here is allowed.  A finished song or one that is being
      // swapped must not be restarted from the top.
      if (this.playing && this.audio.paused && !this.audio.ended && this._loadingIndex < 0) {
        var resumed = this.audio.play();
        if (resumed && resumed.catch) resumed.catch(function () {});
      }
    }
    if (this.ctx && this.master && this.playing) {
      this.master.gain.setTargetAtTime(Math.max(0.0001, v * 0.22), this.ctx.currentTime, 0.2);
    }
    try {
      if (root.document && root.document.body) {
        root.document.body.setAttribute("data-music-volume", v.toFixed(2));
        root.document.body.setAttribute("data-music-ducked", this.ducked ? "1" : "0");
        root.document.body.setAttribute("data-music-paused", this.audio ? (this.audio.paused ? "1" : "0") : "1");
        root.document.body.setAttribute("data-music-gain", this._gainNode ? "1" : "0");
      }
    } catch (e) { /* ignore */ }
  };

  MusicBox.prototype._syncDuckClass = function () {
    try {
      if (root.document && root.document.body) {
        root.document.body.classList.toggle("is-music-ducked", this.ducked);
      }
    } catch (e) { /* ignore */ }
  };

  MusicBox.prototype.duck = function () {
    if (this.ducked) return;
    this.ducked = true;
    this._routeGain();
    this._applyVolume();
    this._syncDuckClass();
  };

  MusicBox.prototype.unduck = function () {
    if (!this.ducked) return;
    this.ducked = false;
    this._applyVolume();
    this._syncDuckClass();
  };

  MusicBox.prototype.pause = function () {
    this._wantPlay = false;
    if (!this.playing) return;
    this.playing = false;
    if (this.mode === "file" && this.audio) {
      this.audio.pause();
    } else if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    if (this.ctx && this.master) {
      var now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(Math.max(0.0001, this.master.gain.value), now);
      this.master.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    }
    this._state();
  };

  MusicBox.prototype.resume = function () {
    if (this.playing) return Promise.resolve(true);
    this._wantPlay = true;
    if (this.mode === "file" && this.audio) return this._startFile();
    return this.start();
  };

  /* Switching tracks is a download + decrypt: 5 MB of ciphertext can take a
     minute on a phone.  The old song now keeps playing until the new one is
     ready, instead of pausing first and leaving the page silent with no hint
     (that is what "切歌之后音乐加载不出来" looked like).  A newer switch
     cancels an older one. */
  MusicBox.prototype.selectTrack = function (index, autoplay) {
    var self = this;
    if (!this.tracks.length) return Promise.resolve(false);
    var len = this.tracks.length;
    index = ((index % len) + len) % len;
    var track = this.tracks[index];
    if (!track) return Promise.resolve(false);
    var wasPlaying = this.playing;
    var wantPlay = !!(autoplay || wasPlaying);
    var previous = this.trackIndex;
    var previousSrc = this.src;
    var token = this._switchToken + 1;
    var swapped = false;
    this._switchToken = token;
    this._loadingIndex = index;
    this._wantPlay = wantPlay;
    this._fileFailed = false;
    this._state();

    var src = track.src;
    // Already decrypted?  The vault cache answers immediately.
    var trackParts = self._trackParts(track);
    var firstSrc = trackParts[0] || src;
    // Only the first ~30 s part is fetched up front; the rest follow while the
    // song plays, so switching does not wait for the whole 4 MB.
    var ready = (root.Vault && root.Vault.audioURL)
      ? root.Vault.audioURL(firstSrc)
      : Promise.resolve(firstSrc);
    return ready.then(function (url) {
      if (self._switchToken !== token) return false;
      swapped = true;
      self._loadingIndex = -1;
      self.trackIndex = index;
      self.src = src;
      self._parts = trackParts;
      self._partIndex = 0;
      self._cancelSolid();
      self.onTrackChange(self.trackIndex, track);
      var audio = self._ensureAudio();
      audio.__vaultPlainFirst = false;
      if (audio.__vaultUrl !== url) {
        audio.pause();
        audio.__vaultUrl = url;
        audio.src = url;
        audio.load();
      }
      if (self._wantPlay) {
        self.playing = false;
        return self._startFile();
      }
      self.playing = false;
      self._state();
      return false;
    }).catch(function (error) {
      if (self._switchToken !== token) throw error;
      self._loadingIndex = -1;
      if (!swapped) {
        // Nothing was swapped in: the old song never stopped, just restore
        // the bookkeeping so the panel still shows the song that is audible.
        self.trackIndex = previous;
        self.src = previousSrc;
        self.playing = wasPlaying;
        self._state();
        if (self.tracks[self.trackIndex]) self.onTrackChange(self.trackIndex, self.tracks[self.trackIndex]);
      } else {
        self._state();
      }
      throw error;
    });
  };

  MusicBox.prototype.next = function (autoplay) {
    // While another switch is still downloading, advance from it so three
    // quick taps really move three tracks instead of selecting the same one.
    var from = this._loadingIndex >= 0 ? this._loadingIndex : this.trackIndex;
    return this.selectTrack(from + 1, autoplay);
  };

  MusicBox.prototype.supported = function () {
    return !!(root.AudioContext || root.webkitAudioContext);
  };

  MusicBox.prototype._state = function () {
    this.onStateChange(this.playing, this.mode, this._loadingIndex >= 0);
  };

  MusicBox.prototype._ensureContext = function () {
    var Ctx = root.AudioContext || root.webkitAudioContext;
    if (!Ctx) throw new Error("Web Audio is not supported");
    if (!this.ctx) {
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.dry = this.ctx.createGain();
      this.dry.gain.value = 0.9;
      this.wet = this.ctx.createGain();
      this.wet.gain.value = 0.3;

      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = this._impulse(2.4, 2.2);

      var comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.02;
      comp.release.value = 0.3;

      this.dry.connect(this.master);
      this.wet.connect(this.master);
      this.reverb.connect(this.wet);
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    }
    return this.ctx;
  };

  MusicBox.prototype._impulse = function (seconds, decay) {
    var rate = this.ctx.sampleRate;
    var length = Math.floor(rate * seconds);
    var buffer = this.ctx.createBuffer(2, length, rate);
    for (var ch = 0; ch < 2; ch++) {
      var data = buffer.getChannelData(ch);
      for (var i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return buffer;
  };

  MusicBox.prototype._tone = function (freq, time, duration, gainValue, type) {
    var ctx = this.ctx;
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    var filter = ctx.createBiquadFilter();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, time);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(3600, time);
    filter.Q.value = 0.4;

    var peak = Math.max(0.0001, gainValue);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(peak, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.dry);
    gain.connect(this.reverb);

    osc.start(time);
    osc.stop(time + duration + 0.05);
  };

  MusicBox.prototype._pad = function (notes, time, duration) {
    for (var i = 0; i < notes.length; i++) {
      var ctx = this.ctx;
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      var filter = ctx.createBiquadFilter();
      osc.type = i === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(midiToHz(notes[i]), time);
      osc.detune.setValueAtTime((i - 1.5) * 3, time);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(720, time);
      filter.Q.value = 0.5;
      var peak = i === 0 ? 0.020 : 0.012;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(peak, time + 0.9);
      gain.gain.setValueAtTime(peak, time + duration * 0.55);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.dry);
      gain.connect(this.reverb);
      osc.start(time);
      osc.stop(time + duration + 0.1);
    }
  };

  MusicBox.prototype._schedule = function () {
    if (!this.playing || !this.ctx) return;
    var lookahead = 0.7;
    var beat = 60 / 66;
    var eighth = beat / 2;

    while (this._nextTime < this.ctx.currentTime + lookahead) {
      var chord = CHORDS[this._bar % CHORDS.length];
      var t = this._nextTime;

      if (this._step === 0) {
        this._pad(chord.pad, t, beat * 4);
      }

      // A sparse music-box arpeggio.  Occasional rests keep it breathing.
      if (Math.random() > 0.12) {
        var note = chord.notes[PATTERN[this._step % PATTERN.length]];
        var octave = this._step % 16 === 0 ? 12 : 0;
        var base = midiToHz(note + octave);
        this._tone(base, t, 1.6, 0.036, "sine");
        this._tone(base * 2, t, 0.9, 0.010, "triangle");
        this._tone(base * 0.5, t, 2.2, 0.012, "sine");
      }

      this._nextTime += eighth;
      this._step += 1;
      if (this._step % 8 === 0) this._bar += 1;
    }
  };

  MusicBox.prototype._startTimer = function () {
    var self = this;
    this._nextTime = this.ctx.currentTime + 0.08;
    this._step = 0;
    this._bar = 0;
    this._schedule();
    this._timer = setInterval(function () { self._schedule(); }, 160);
  };

  MusicBox.prototype.start = function () {
    var self = this;
    if (this.playing) return Promise.resolve(true);
    this._wantPlay = true;

    if (this.mode === "file" && this.src && !this._fileFailed) {
      return this._startFile().catch(function (error) {
        if (error && error.name === "NotAllowedError") {
          self.playing = false;
          self._state();
          throw error;
        }
        self._fileFailed = true;
        self.mode = "generated";
        return self._startGenerated();
      });
    }
    return this._startGenerated();
  };

  /* Every song is cut into ~30 s parts, so starting (or switching to) a track
     only needs the first part (~450 KB) instead of the whole 4 MB file.  A
     track without `parts` (older content.json) plays as one file. */
  MusicBox.prototype._trackParts = function (track) {
    track = track || {};
    if (track.parts && track.parts.length) return track.parts;
    return track.src ? [track.src] : [];
  };

  MusicBox.prototype._prefetchParts = function () {
    var parts = this._parts || [];
    if (!root.Vault || !root.Vault.prefetchAudio) return;
    for (var i = this._partIndex + 1; i <= this._partIndex + 2 && i < parts.length; i++) {
      root.Vault.prefetchAudio(parts[i]);
    }
  };

  MusicBox.prototype._startFile = function () {
    var self = this;
    var token = (this._loadToken || 0) + 1;
    this._loadToken = token;

    function playAudio() {
      var audio = self._ensureAudio();
      if (!self._wantPlay) {
        // Paused (or another track was picked) while this one was loading.
        self.playing = false;
        self._state();
        return false;
      }
      audio.loop = false;
      audio.preload = "auto";
      self._routeGain();
      audio.volume = self._gainNode ? 1 : self._effectiveVolume();
      if (!self._endedBound) {
        self._endedBound = true;
        audio.addEventListener("ended", function () {
          if (!self.playing) return;
          var parts = self._parts || [];
          if (self._partIndex + 1 < parts.length) {
            // Next part of the same song; it was prefetched, so this is quick.
            self._partIndex += 1;
            self._startFile().catch(function () { /* keep the current one */ });
            return;
          }
          if (self.tracks.length > 1) {
            self.selectTrack(self.trackIndex + 1, true);
          } else {
            self._partIndex = 0;
            self._startFile().catch(function () { /* ignore */ });
          }
        });
        // Pull the next song in while this one is still playing, so the
        // automatic advance does not stall on a download.
        audio.addEventListener("timeupdate", function () {
          if (!self.playing || !audio.duration) return;
          if (audio.duration - audio.currentTime > 20) return;
          self.prefetchNext();
        });
      }
      var play = audio.play();
      if (play && play.then) {
        return play.then(function () {
          self.playing = true;
          try { root.document.body.setAttribute("data-music-file", "1"); } catch (e) { /* ignore */ }
          self._state();
          self._watchStall();
          self._solidify(audio.__vaultUrl || audio.getAttribute("src") || audio.src);
          if (!slowLink()) self.prefetchNext();
          self._prefetchParts();
          return true;
        });
      }
      self.playing = true;
      try { root.document.body.setAttribute("data-music-file", "1"); } catch (e) { /* ignore */ }
      self._state();
      self._watchStall();
      self._solidify(audio.__vaultUrl || audio.getAttribute("src") || audio.src);
      if (!slowLink()) self.prefetchNext();
      self._prefetchParts();
      return true;
    }

    // The gate already plays the first track from a public file.  Keep using
    // that same <audio> element and its currentTime, so unlocking does not
    // restart the song.
    if (this.keepFirst && this.trackIndex === 0 && this.audio && this.audio.__vaultPlainFirst) {
      this.audio.__vaultUrl = this.audio.getAttribute("src") || this.audio.src;
      return Promise.resolve().then(playAudio);
    }

    var track = this.tracks[this.trackIndex] || { src: this.src };
    var parts = this._trackParts(track);
    this._parts = parts;
    if (!(this._partIndex >= 0) || this._partIndex >= parts.length) this._partIndex = 0;
    var index = this._partIndex;
    var src = parts[index];
    if (!src) return Promise.resolve(false);
    if (index + 1 < parts.length && root.Vault && root.Vault.prefetchAudio) {
      root.Vault.prefetchAudio(parts[index + 1]);
    }
    var ready = (root.Vault && root.Vault.audioURL)
      ? root.Vault.audioURL(src)
      : Promise.resolve(src);
    return ready.then(function (url) {
      if (self._loadToken !== token) return false;
      var audio = self._ensureAudio();
      audio.__vaultPlainFirst = false;
      if (audio.__vaultUrl !== url) {
        audio.pause();
        audio.__vaultUrl = url;
        audio.src = url;
        audio.load();
      }
      return playAudio();
    });
  };

  /* A thin link cannot afford a second copy of the song: on a phone measured at
     45 KB/s the background "download the whole file" job ate most of the
     bandwidth the video stream needed.  Skip it when the browser says the
     connection is slow or metered. */
  function slowLink() {
    try {
      var nav = root.navigator || {};
      var conn = nav.connection || nav.mozConnection || nav.webkitConnection;
      if (!conn) return false;
      if (conn.saveData) return true;
      var type = String(conn.effectiveType || "");
      if (type === "slow-2g" || type === "2g") return true;
      var down = Number(conn.downlink);
      if (down > 0 && down < 1.2) return true;
      return false;
    } catch (e) {
      return false;
    }
  }

  /* The first track streams from a public file; a stalled stream never
     recovers by itself and the listener hears the song stop.  While it plays,
     pull the whole file in resumable pieces; once it is in memory, switch the
     element to that copy so the rest of the song cannot be interrupted by the
     network at all. */
  MusicBox.prototype._solidify = function (url) {
    var self = this;
    if (!url || /^blob:|^data:/.test(url)) return null;
    if (slowLink()) return null;
    if (this._solidUrl === url) return this._solidPromise;
    this._solidUrl = url;
    var parts = [];
    var received = 0;
    var total = null;
    var attempts = 0;
    var maxAttempts = 40;

    function finish() {
      if (self._solidUrl !== url) return null;
      if (!parts.length) return null;
      var blob = new Blob(parts, { type: "audio/mpeg" });
      var objectUrl = root.URL.createObjectURL(blob);
      self._solidPromise = null;
      try { root.document.body.setAttribute("data-music-solid", "1"); } catch (e) { /* ignore */ }
      self._adoptSolid(objectUrl);
      return objectUrl;
    }

    /* Only take a piece while the streaming element is comfortably ahead, so
       this background copy never eats the buffer that is currently playing.
       While a video plays the music is ducked; the link is being used for the
       video, so the copy waits. */
    function waitForRoom() {
      if (self._solidUrl !== url) return Promise.resolve(false);
      var a = self.audio;
      if (!a) return Promise.resolve(false);
      if (self.ducked) return sleep(2000).then(waitForRoom);
      if (a.paused) return Promise.resolve(true);
      var ranges = a.buffered;
      var ahead = ranges.length ? ranges.end(ranges.length - 1) - a.currentTime : 0;
      if (ahead >= 25) return Promise.resolve(true);
      return sleep(2000).then(waitForRoom);
    }

    var chunkSize = 512 * 1024;

    function piece() {
      if (self._solidUrl !== url) return Promise.resolve(null);
      attempts += 1;
      if (attempts > maxAttempts) return Promise.resolve(null);
      return waitForRoom().then(function (ready) {
        if (!ready) return null;
        var headers = {};
        if (received > 0) {
          headers.Range = "bytes=" + received + "-" + (received + chunkSize - 1);
        }
        var target = url + (url.indexOf("?") >= 0 ? "&" : "?") + "s=" + received;
        return fetch(target, { headers: headers, cache: "no-store", priority: "low" })
          .then(function (response) {
            if (!response.ok && response.status !== 206) throw new Error("solid " + response.status);
            if (response.status !== 206 && received > 0) {
              parts = [];
              received = 0;
            }
            var range = response.headers.get("Content-Range");
            var match = range ? /\/(\d+)\s*$/.exec(range) : null;
            if (match) {
              total = parseInt(match[1], 10);
            } else {
              var length = parseInt(response.headers.get("Content-Length") || "0", 10);
              if (length) total = received + length;
            }
            return response.arrayBuffer();
          })
          .then(function (buffer) {
            if (self._solidUrl !== url) return null;
            if (!buffer || !buffer.byteLength) return null;
            parts.push(buffer);
            received += buffer.byteLength;
            if (total && received >= total) return finish();
            if (!total) return finish();
            return piece();
          })
          .catch(function () {
            return sleep(600).then(piece);
          });
      });
    }

    this._solidPromise = piece();
    return this._solidPromise;
  };

  /* Drop a background "make a whole copy" job: its result belongs to a track
     that is no longer the one on the element, and adopting it later would
     replace the song the listener just picked. */
  MusicBox.prototype._cancelSolid = function () {
    this._solidUrl = null;
    this._solidPromise = null;
  };

  MusicBox.prototype._adoptSolid = function (blobUrl) {
    var a = this.audio;
    if (!a || this.mode !== "file" || !this.playing) return;
    var position = a.currentTime || 0;
    var wasPlaying = !a.paused;
    a.pause();
    a.src = blobUrl;
    a.__vaultUrl = "";
    a.load();
    var restored = false;
    var restore = function () {
      if (restored) return;
      restored = true;
      try { a.currentTime = position; } catch (e) { /* ignore */ }
      if (wasPlaying) {
        var played = a.play();
        if (played && played.catch) played.catch(function () { /* ignore */ });
      }
    };
    a.addEventListener("loadedmetadata", restore, { once: true });
    setTimeout(restore, 3000);
  };

  /* On a flaky connection a media stream can stop for good: the browser keeps
     the same stalled request and never resumes.  When the clock has not moved
     for ~9 s while "playing", re-open the same file with a cache-busting
     query, jump back to the same position and keep going. */
  MusicBox.prototype._watchStall = function () {
    var self = this;
    if (this._stallTimer) return;
    this._stallMarks = [];
    var last = -1;
    var stuck = 0;
    this._stallTimer = setInterval(function () {
      var a = self.audio;
      if (!self.playing || self.mode !== "file" || !a) return;
      if (a.paused || a.ended) { last = -1; stuck = 0; return; }
      if (a.currentTime > last + 0.05) { last = a.currentTime; stuck = 0; return; }
      last = a.currentTime;
      stuck += 1;
      if (stuck < 3) return;
      stuck = 0;
      var now = Date.now();
      self._stallMarks = (self._stallMarks || []).filter(function (stamp) { return now - stamp < 120000; });
      if (self._stallMarks.length >= 3) return;
      self._stallMarks.push(now);
      self._reseat();
    }, 3000);
  };

  MusicBox.prototype._reseat = function () {
    var a = this.audio;
    if (!a) return;
    var base = a.__vaultUrl || a.getAttribute("src") || a.src;
    if (!base || /^blob:|^data:/.test(base)) return;
    var position = a.currentTime || 0;
    var url = base + (base.indexOf("?") >= 0 ? "&" : "?") + "r=" + Date.now();
    a.__vaultUrl = base;
    a.src = url;
    a.load();
    var done = false;
    var restore = function () {
      if (done) return;
      done = true;
      try { a.currentTime = position; } catch (e) { /* ignore */ }
      var played = a.play();
      if (played && played.catch) played.catch(function () { /* ignore */ });
    };
    a.addEventListener("loadedmetadata", restore, { once: true });
    setTimeout(restore, 4000);
  };

  MusicBox.prototype._startGenerated = function () {
    var self = this;
    try {
      this._ensureContext();
    } catch (e) {
      this.playing = false;
      this._state();
      return Promise.resolve(false);
    }
    var resume = this.ctx.resume ? this.ctx.resume() : Promise.resolve();
    return resume.then(function () {
      if (self.playing) return true;
      self.playing = true;
      self.master.gain.cancelScheduledValues(self.ctx.currentTime);
      self.master.gain.setValueAtTime(0.0001, self.ctx.currentTime);
      self.master.gain.exponentialRampToValueAtTime(
        Math.max(0.0001, self._effectiveVolume() * 0.22),
        self.ctx.currentTime + 1.2
      );
      self._startTimer();
      try { root.document.body.setAttribute("data-music-file", "0"); } catch (e) { /* ignore */ }
      self._state();
      return true;
    }).catch(function () {
      self.playing = false;
      self._state();
      return false;
    });
  };

  MusicBox.prototype.stop = function () {
    this._wantPlay = false;
    this._cancelSolid();
    if (!this.playing) return;
    this.playing = false;
    if (this.mode === "file" && this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
    }
    if (this.ctx) {
      var now = this.ctx.currentTime;
      if (this.master) {
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setValueAtTime(Math.max(0.0001, this.master.gain.value), now);
        this.master.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
      }
      if (this._timer) {
        clearInterval(this._timer);
        this._timer = null;
      }
      var ctx = this.ctx;
      setTimeout(function () {
        if (!this.playing && ctx && ctx.state === "running") {
          try { ctx.suspend(); } catch (e) { /* ignore */ }
        }
      }.bind(this), 900);
    }
    this._state();
  };

  MusicBox.prototype.toggle = function () {
    return this.playing ? (this.pause(), Promise.resolve(false)) : this.resume();
  };

  MusicBox.prototype.setVolume = function (v) {
    this.volume = Math.max(0, Math.min(1, v));
    this._applyVolume();
  };

  root.MusicBox = MusicBox;
})(typeof globalThis !== "undefined" ? globalThis : this);
