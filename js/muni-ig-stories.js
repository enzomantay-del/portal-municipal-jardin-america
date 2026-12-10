(function () {
  "use strict";

  var SLOT_ID = "muni-ig-stories";
  var SEEN_KEY = "muni-ig-seen-v1";
  var STORY_MS = 8000;
  var groups = [];
  var areaIndex = 0;
  var storyIndex = 0;
  var timer = null;
  var startedAt = 0;
  var remaining = STORY_MS;
  var viewerOpen = false;
  var countedViews = {};

  function escapeHtml(value) {
    if (window.MuniPortal && window.MuniPortal.escapeHtml) {
      return window.MuniPortal.escapeHtml(value);
    }
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function readSeen() {
    try {
      return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}") || {};
    } catch (_e) {
      return {};
    }
  }

  function markSeen(id) {
    if (!id) return;
    var seen = readSeen();
    seen[id] = Date.now();
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    } catch (_e) {}
  }

  function viewerFingerprint() {
    var key = "muni_engagement_fp";
    try {
      var fp = localStorage.getItem(key);
      if (fp && fp.length >= 8) return fp;
      fp =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : "fp_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(key, fp);
      return fp;
    } catch (_e) {
      return "";
    }
  }

  function countView(id) {
    if (!id || countedViews[id]) return;
    countedViews[id] = true;
    var fingerprint = viewerFingerprint();
    if (!fingerprint) return;
    fetch("/.netlify/functions/historia-vista", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ id: id, fingerprint: fingerprint }),
    }).catch(function () {});
  }

  function areaName(slug) {
    if (window.MuniPortal && window.MuniPortal.getArea) {
      var area = window.MuniPortal.getArea(slug);
      if (area && area.nombre) return area.nombre;
    }
    return slug || "Municipalidad";
  }

  function groupFlyers(items) {
    var byArea = {};
    (items || []).forEach(function (item) {
      if (!byArea[item.areaSlug]) byArea[item.areaSlug] = [];
      byArea[item.areaSlug].push(item);
    });
    var seen = readSeen();
    var list = Object.keys(byArea).map(function (slug) {
      var stories = byArea[slug].slice().sort(function (a, b) {
        return Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0);
      });
      var latest = 0;
      var unseen = false;
      stories.forEach(function (story) {
        var t = Date.parse(story.createdAt || 0);
        if (Number.isFinite(t) && t > latest) latest = t;
        if (!seen[story.id]) unseen = true;
      });
      return {
        areaSlug: slug,
        nombre: areaName(slug),
        stories: stories,
        latest: latest,
        unseen: unseen,
      };
    });
    list.sort(function (a, b) {
      if (a.unseen !== b.unseen) return a.unseen ? -1 : 1;
      return b.latest - a.latest;
    });
    return list;
  }

  function renderRow(list) {
    return (
      '<section class="muni-ig" aria-label="Historias">' +
      '<div class="muni-ig-scroller" role="list">' +
      list
        .map(function (group, index) {
          var cover = group.stories[group.stories.length - 1];
          var thumb = (cover && (cover.thumbUrl || "")) || "";
          return (
            '<button type="button" class="muni-ig-item' +
            (group.unseen ? " is-unseen" : " is-seen") +
            '" role="listitem" data-ig-open="' +
            index +
            '" aria-label="Historia de ' +
            escapeHtml(group.nombre) +
            '">' +
            '<span class="muni-ig-ring"><span class="muni-ig-avatar">' +
            (thumb
              ? '<img src="' + escapeHtml(thumb) + '" alt="" loading="lazy" decoding="async">'
              : "") +
            "</span></span>" +
            '<span class="muni-ig-name">' +
            escapeHtml(group.nombre) +
            "</span>" +
            "</button>"
          );
        })
        .join("") +
      "</div></section>"
    );
  }

  function viewerHtml() {
    return (
      '<div class="muni-ig-viewer" hidden>' +
      '<button type="button" class="muni-ig-close" data-ig-close aria-label="Cerrar">×</button>' +
      '<div class="muni-ig-progress" data-ig-progress></div>' +
      '<p class="muni-ig-viewer-area" data-ig-area></p>' +
      '<img class="muni-ig-photo" alt="" data-ig-photo>' +
      '<button type="button" class="muni-ig-zone muni-ig-zone--prev" data-ig-prev aria-label="Historia anterior"></button>' +
      '<button type="button" class="muni-ig-zone muni-ig-zone--next" data-ig-next aria-label="Historia siguiente"></button>' +
      '<button type="button" class="muni-ig-area-nav muni-ig-area-nav--prev" data-ig-area-prev aria-label="Pasar al área anterior">‹</button>' +
      '<button type="button" class="muni-ig-area-nav muni-ig-area-nav--next" data-ig-area-next aria-label="Pasar al área siguiente">›</button>' +
      "</div>"
    );
  }

  function stopTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function closeViewer() {
    stopTimer();
    viewerOpen = false;
    var root = document.getElementById(SLOT_ID);
    if (!root) return;
    var viewer = root.querySelector(".muni-ig-viewer");
    if (viewer) viewer.hidden = true;
    document.body.classList.remove("muni-ig-open");
    paintRow();
  }

  function currentStory() {
    var group = groups[areaIndex];
    if (!group) return null;
    return group.stories[storyIndex] || null;
  }

  function paintProgress(fraction) {
    var root = document.getElementById(SLOT_ID);
    if (!root) return;
    var bars = root.querySelectorAll("[data-ig-bar]");
    bars.forEach(function (bar, index) {
      var fill = bar.querySelector("span");
      if (!fill) return;
      if (index < storyIndex) fill.style.width = "100%";
      else if (index > storyIndex) fill.style.width = "0%";
      else fill.style.width = Math.max(0, Math.min(1, fraction)) * 100 + "%";
    });
  }

  function armTimer() {
    stopTimer();
    startedAt = Date.now();
    var story = currentStory();
    var duration = remaining;
    var tick = function () {
      var elapsed = Date.now() - startedAt;
      paintProgress(elapsed / duration);
      if (elapsed >= duration) {
        go(1);
        return;
      }
      timer = setTimeout(tick, 80);
    };
    if (story) timer = setTimeout(tick, 80);
  }

  function showCurrent() {
    var root = document.getElementById(SLOT_ID);
    var group = groups[areaIndex];
    var story = currentStory();
    if (!root || !group || !story) {
      closeViewer();
      return;
    }
    var viewer = root.querySelector(".muni-ig-viewer");
    var photo = root.querySelector("[data-ig-photo]");
    var areaEl = root.querySelector("[data-ig-area]");
    var progress = root.querySelector("[data-ig-progress]");
    if (!viewer || !photo || !progress) return;

    viewer.hidden = false;
    document.body.classList.add("muni-ig-open");
    viewerOpen = true;
    if (areaEl) areaEl.textContent = group.nombre;
    progress.innerHTML = group.stories
      .map(function () {
        return '<span class="muni-ig-bar" data-ig-bar><span></span></span>';
      })
      .join("");
    paintProgress(0);
    markSeen(story.id);
    countView(story.id);
    var prevAreaBtn = root.querySelector("[data-ig-area-prev]");
    var nextAreaBtn = root.querySelector("[data-ig-area-next]");
    if (prevAreaBtn) prevAreaBtn.hidden = areaIndex <= 0;
    if (nextAreaBtn) nextAreaBtn.hidden = areaIndex >= groups.length - 1;
    group.unseen = group.stories.some(function (item) {
      return !readSeen()[item.id];
    });

    stopTimer();
    photo.classList.add("is-loading");
    var token = String(Date.now());
    photo.dataset.token = token;
    photo.onload = function () {
      if (photo.dataset.token !== token || !viewerOpen) return;
      photo.classList.remove("is-loading");
      remaining = STORY_MS;
      armTimer();
    };
    photo.onerror = function () {
      if (photo.dataset.token !== token) return;
      photo.classList.remove("is-loading");
      go(1);
    };
    photo.src = story.imagenUrl;
  }

  function go(step) {
    stopTimer();
    var group = groups[areaIndex];
    if (!group) {
      closeViewer();
      return;
    }
    var next = storyIndex + step;
    if (next >= 0 && next < group.stories.length) {
      storyIndex = next;
      remaining = STORY_MS;
      showCurrent();
      return;
    }
    var nextArea = areaIndex + (step < 0 ? -1 : 1);
    if (nextArea < 0 || nextArea >= groups.length) {
      closeViewer();
      return;
    }
    areaIndex = nextArea;
    storyIndex = step < 0 ? groups[areaIndex].stories.length - 1 : 0;
    remaining = STORY_MS;
    showCurrent();
  }

  function jumpArea(step) {
    stopTimer();
    var nextArea = areaIndex + step;
    if (nextArea < 0 || nextArea >= groups.length) {
      closeViewer();
      return;
    }
    areaIndex = nextArea;
    storyIndex = 0;
    remaining = STORY_MS;
    showCurrent();
  }

  function openArea(index) {
    if (!groups[index]) return;
    areaIndex = index;
    var seen = readSeen();
    var found = groups[index].stories.findIndex(function (story) {
      return !seen[story.id];
    });
    storyIndex = found >= 0 ? found : 0;
    remaining = STORY_MS;
    showCurrent();
  }

  function paintRow() {
    var slot = document.getElementById(SLOT_ID);
    if (!slot) return;
    groups.sort(function (a, b) {
      if (a.unseen !== b.unseen) return a.unseen ? -1 : 1;
      return b.latest - a.latest;
    });
    if (!groups.length) {
      slot.hidden = true;
      slot.innerHTML = "";
      return;
    }
    slot.hidden = false;
    slot.removeAttribute("hidden");
    var viewer = slot.querySelector(".muni-ig-viewer");
    var viewerState = viewer ? viewer.outerHTML : "";
    slot.innerHTML = renderRow(groups) + (viewerState || viewerHtml());
    if (viewerOpen) {
      var fresh = slot.querySelector(".muni-ig-viewer");
      if (fresh) fresh.hidden = false;
    }
  }

  function bind(slot) {
    if (!slot || slot.dataset.igBound) return;
    slot.dataset.igBound = "1";
    var swipe = null;
    slot.addEventListener("pointerdown", function (e) {
      if (!viewerOpen || !e.target.closest(".muni-ig-viewer")) return;
      if (e.target.closest("[data-ig-close], [data-ig-area-prev], [data-ig-area-next]")) return;
      swipe = { x: e.clientX, y: e.clientY };
    });
    slot.addEventListener("pointerup", function (e) {
      if (!swipe) return;
      var dx = e.clientX - swipe.x;
      var dy = e.clientY - swipe.y;
      swipe = null;
      if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      slot.dataset.igSwipe = "1";
      jumpArea(dx < 0 ? 1 : -1);
    });
    slot.addEventListener("pointercancel", function () {
      swipe = null;
    });
    slot.addEventListener("click", function (e) {
      if (slot.dataset.igSwipe === "1") {
        slot.dataset.igSwipe = "";
        e.preventDefault();
        return;
      }
      var openBtn = e.target.closest("[data-ig-open]");
      if (openBtn) {
        openArea(Number(openBtn.getAttribute("data-ig-open")));
        return;
      }
      if (e.target.closest("[data-ig-close]")) {
        closeViewer();
        return;
      }
      if (e.target.closest("[data-ig-area-prev]")) {
        jumpArea(-1);
        return;
      }
      if (e.target.closest("[data-ig-area-next]")) {
        jumpArea(1);
        return;
      }
      if (e.target.closest("[data-ig-prev]")) {
        go(-1);
        return;
      }
      if (e.target.closest("[data-ig-next]")) {
        go(1);
      }
    });
    document.addEventListener("keydown", function (e) {
      if (!viewerOpen) return;
      if (e.key === "Escape") closeViewer();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    });
  }

  async function mount() {
    var slot = document.getElementById(SLOT_ID);
    if (!slot) return;
    bind(slot);
    try {
      var items = [];
      if (window.MuniApi && window.MuniApi.loadHistoriasFlyersPublic) {
        items = await window.MuniApi.loadHistoriasFlyersPublic();
      }
      groups = groupFlyers(items);
      if (!viewerOpen) paintRow();
    } catch (err) {
      console.warn("MuniIgStories.mount", err);
      if (!viewerOpen) {
        slot.hidden = true;
      }
    }
  }

  window.MuniIgStories = { mount: mount };
})();
