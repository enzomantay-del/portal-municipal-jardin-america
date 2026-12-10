(function () {
  "use strict";

  var HORAS = 48;
  var MAX_BYTES = 8 * 1024 * 1024;

  var db = null;
  var storage = null;
  var showAlert = null;
  var escapeHtml = null;
  var formatError = null;
  var getCurrentUser = null;
  var getDb = null;
  var getStorage = null;
  var getAreasSorted = null;

  function resolveClients() {
    if (getDb && getStorage) {
      db = getDb();
      storage = getStorage();
    } else if (window.MuniFirebase && window.MuniFirebase.isConfigured()) {
      window.MuniFirebase.init();
      db = window.MuniFirebase.db();
      storage = window.MuniFirebase.storage();
    }
    return !!(db && storage);
  }

  function resolveUser() {
    if (getCurrentUser) return getCurrentUser();
    if (window.MuniFirebase && window.MuniFirebase.auth()) {
      return window.MuniFirebase.auth().currentUser;
    }
    return null;
  }

  function alertMsg(type, message) {
    var text = String(message || "");
    var status = document.getElementById("admin-ig-status");
    if (status) {
      status.hidden = false;
      status.className = "muni-panel-alert muni-panel-alert--" + (type || "error");
      status.textContent = text;
    }
    if (showAlert) showAlert(type, text);
  }

  function errorMessage(err, fallback) {
    var msg = (err && err.message) || fallback || String(err);
    var blob = String(msg + " " + ((err && err.code) || "")).toLowerCase();
    if (/storage|unauthorized|firestore|permission|insufficient/.test(blob)) {
      return "No se pudo publicar. Cerrá sesión, entrá de nuevo como administrador y probá otra vez. Detalle: " + msg;
    }
    return formatError ? formatError(err, fallback || msg) : msg;
  }

  function toDate(value) {
    if (!value) return null;
    if (value.toDate) return value.toDate();
    if (typeof value === "string" || typeof value === "number") {
      var d = new Date(value);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (value.seconds != null) return new Date(Number(value.seconds) * 1000);
    return null;
  }

  function formatFecha(value) {
    var d = toDate(value);
    if (!d) return "—";
    return d.toLocaleString("es-AR", {
      timeZone: "America/Argentina/Cordoba",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function isVigente(data) {
    var exp = toDate(data && data.expiresAt);
    return !!(exp && exp.getTime() > Date.now());
  }

  function areaName(slug) {
    var areas = getAreasSorted ? getAreasSorted() : [];
    for (var i = 0; i < areas.length; i++) {
      if (areas[i].slug === slug) return areas[i].nombre;
    }
    return slug || "Área";
  }

  function fillAreas(selected) {
    var select = document.getElementById("admin-ig-area");
    if (!select) return;
    var areas = getAreasSorted ? getAreasSorted() : [];
    var html = '<option value="">Elegí el área</option>';
    areas.forEach(function (area) {
      if (!area || area.activa === false) return;
      html +=
        '<option value="' +
        escapeHtml(area.slug) +
        '"' +
        (area.slug === selected ? " selected" : "") +
        ">" +
        escapeHtml(area.nombre) +
        "</option>";
    });
    select.innerHTML = html;
  }

  function makeThumb(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var max = 220;
          var scale = Math.min(1, max / Math.max(img.width, img.height));
          var canvas = document.createElement("canvas");
          canvas.width = Math.max(2, Math.round(img.width * scale));
          canvas.height = Math.max(2, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            function (blob) {
              URL.revokeObjectURL(url);
              resolve(blob || null);
            },
            "image/jpeg",
            0.72
          );
        } catch (_e) {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  async function uploadBytes(path, blob, contentType) {
    var auth = window.MuniFirebase && window.MuniFirebase.auth ? window.MuniFirebase.auth() : null;
    if (auth && auth.currentUser && auth.currentUser.getIdToken) {
      await auth.currentUser.getIdToken(true);
    }
    var ref = storage.ref(path);
    await ref.put(blob, {
      contentType: contentType || "image/jpeg",
      cacheControl: "public,max-age=172800",
    });
    return ref.getDownloadURL();
  }

  async function deleteUrl(url) {
    if (!url || !storage || !storage.refFromURL) return;
    try {
      await storage.refFromURL(url).delete();
    } catch (_e) {}
  }

  async function purgeExpired(rows) {
    var purged = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      try {
        await deleteUrl(row.data && row.data.imagenUrl);
        await deleteUrl(row.data && row.data.thumbUrl);
        await db.collection("historias_flyers").doc(row.id).delete();
        purged += 1;
      } catch (err) {
        console.warn("AdminIgStories.purge", row.id, err);
      }
    }
    return purged;
  }

  function renderList(rows) {
    var list = document.getElementById("admin-ig-list");
    var empty = document.getElementById("admin-ig-empty");
    if (!list) return;
    if (!rows.length) {
      list.innerHTML = "";
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    list.innerHTML = rows
      .map(function (row) {
        var data = row.data || {};
        return (
          '<article class="muni-panel-card muni-historias-admin-card">' +
          '<div class="muni-historias-admin-thumb">' +
          (data.thumbUrl
            ? '<img src="' + escapeHtml(data.thumbUrl) + '" alt="" loading="lazy">'
            : '<span class="muni-historias-admin-thumb-fallback">Flyer</span>') +
          "</div>" +
          "<div class=\"muni-historias-admin-body\">" +
          "<h4>" +
          escapeHtml(areaName(data.areaSlug)) +
          "</h4>" +
          "<p>Vistas: <strong>" +
          escapeHtml(String(Math.max(0, Math.floor(Number(data.vistas) || 0)))) +
          "</strong></p>" +
          "<p>Vence: <strong>" +
          escapeHtml(formatFecha(data.expiresAt)) +
          "</strong></p>" +
          '<div class="muni-historias-admin-actions">' +
          '<button type="button" class="muni-btn muni-btn--ghost muni-btn--sm" data-ig-delete="' +
          escapeHtml(row.id) +
          '">Eliminar</button></div></div></article>'
        );
      })
      .join("");
  }

  async function loadFlyers() {
    if (!resolveClients()) return;
    fillAreas();
    var snap;
    try {
      snap = await db.collection("prensa_historias").orderBy("createdAt", "desc").limit(40).get();
    } catch (_orderErr) {
      snap = await db.collection("prensa_historias").limit(40).get();
    }
    var vivos = [];
    var vencidos = [];
    snap.forEach(function (doc) {
      var data = doc.data() || {};
      if (data.tipo !== "flyer") return;
      var row = { id: doc.id, data: data };
      if (isVigente(row.data)) vivos.push(row);
      else vencidos.push(row);
    });
    var n = await purgeExpired(vencidos);
    if (n) alertMsg("ok", "Se eliminaron " + n + " historia(s) de más de 48 horas.");
    renderList(vivos);
  }

  function setLoading(btn, loading, label) {
    if (!btn) return;
    if (loading) {
      if (!btn.dataset.defaultLabel) btn.dataset.defaultLabel = btn.textContent;
      btn.disabled = true;
      btn.textContent = label || "Publicando…";
      return;
    }
    btn.disabled = false;
    btn.textContent = btn.dataset.defaultLabel || "Publicar historia";
  }

  function bindForm() {
    var form = document.getElementById("admin-ig-form");
    if (!form || form.dataset.bound) return;
    form.dataset.bound = "1";
    fillAreas();

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (!resolveClients()) {
        alertMsg("error", "Firebase no está disponible. Recargá la página.");
        return;
      }
      var user = resolveUser();
      if (!user || !user.uid) {
        alertMsg("error", "Tenés que iniciar sesión como administrador.");
        return;
      }
      var area = document.getElementById("admin-ig-area");
      var fileInput = document.getElementById("admin-ig-archivo");
      var submitBtn = document.getElementById("admin-ig-submit");
      var slug = area ? area.value : "";
      var file = fileInput && fileInput.files && fileInput.files[0];
      if (!slug) {
        alertMsg("error", "Elegí el área de la historia.");
        return;
      }
      if (!file) {
        alertMsg("error", "Elegí el flyer (imagen).");
        return;
      }
      var looksImage = /^image\//i.test(file.type || "") || /\.(jpe?g|png|webp)$/i.test(file.name || "");
      if (!looksImage) {
        alertMsg("error", "El archivo tiene que ser una imagen (JPG o PNG).");
        return;
      }
      if (file.size > MAX_BYTES) {
        alertMsg("error", "La imagen supera 8 MB. Comprimila antes de subirla.");
        return;
      }

      setLoading(submitBtn, true, "Subiendo flyer…");
      alertMsg("warn", "Subiendo la historia…");
      try {
        var stamp = Date.now();
        var ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
        var imagePath = "municipal-images/" + user.uid + "/ig-story-" + stamp + "." + ext;
        var thumbPath = "municipal-images/" + user.uid + "/ig-story-" + stamp + "-thumb.jpg";
        var imagenUrl = await uploadBytes(imagePath, file, file.type || "image/jpeg");
        var thumbBlob = await makeThumb(file);
        var thumbUrl = "";
        if (thumbBlob) {
          thumbUrl = await uploadBytes(thumbPath, thumbBlob, "image/jpeg");
        }
        var expires = new Date(Date.now() + HORAS * 60 * 60 * 1000);
        await db.collection("prensa_historias").add({
          tipo: "flyer",
          areaSlug: slug,
          imagenUrl: imagenUrl,
          thumbUrl: thumbUrl || "",
          storagePath: imagePath,
          posterStoragePath: thumbUrl ? thumbPath : "",
          thumbStoragePath: thumbUrl ? thumbPath : "",
          estadoPublicacion: "publicado",
          vistas: 0,
          createdBy: user.uid,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          expiresAt: firebase.firestore.Timestamp.fromDate(expires),
        });
        form.reset();
        fillAreas();
        alertMsg("ok", "Historia publicada. Se ve 48 horas y después se borra sola.");
        await loadFlyers();
      } catch (err) {
        console.error(err);
        alertMsg("error", errorMessage(err, "No se pudo publicar la historia."));
      } finally {
        setLoading(submitBtn, false);
      }
    });

    var list = document.getElementById("admin-ig-list");
    if (list && !list.dataset.bound) {
      list.dataset.bound = "1";
      list.addEventListener("click", async function (e) {
        var btn = e.target.closest("[data-ig-delete]");
        if (!btn) return;
        var id = btn.getAttribute("data-ig-delete");
        if (!id || !window.confirm("¿Eliminar esta historia ahora?")) return;
        try {
          var doc = await db.collection("prensa_historias").doc(id).get();
          if (doc.exists) {
            var data = doc.data() || {};
            await deleteUrl(data.imagenUrl);
            await deleteUrl(data.thumbUrl);
          }
          await db.collection("prensa_historias").doc(id).delete();
          alertMsg("ok", "Historia eliminada.");
          await loadFlyers();
        } catch (err) {
          alertMsg("error", errorMessage(err, "No se pudo eliminar."));
        }
      });
    }

    var refresh = document.getElementById("admin-ig-refresh");
    if (refresh && !refresh.dataset.bound) {
      refresh.dataset.bound = "1";
      refresh.addEventListener("click", function () {
        loadFlyers().catch(function (err) {
          alertMsg("error", errorMessage(err, "No se pudo actualizar."));
        });
      });
    }
  }

  window.AdminIgStories = {
    bind: function (opts) {
      opts = opts || {};
      showAlert = opts.showAlert || showAlert;
      escapeHtml =
        opts.escapeHtml ||
        function (s) {
          return String(s == null ? "" : s)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
        };
      formatError = opts.formatError || formatError;
      getCurrentUser = opts.getCurrentUser || getCurrentUser;
      getDb = opts.getDb || getDb;
      getStorage = opts.getStorage || getStorage;
      getAreasSorted = opts.getAreasSorted || getAreasSorted;
      bindForm();
    },
    load: function () {
      return loadFlyers();
    },
  };
})();
