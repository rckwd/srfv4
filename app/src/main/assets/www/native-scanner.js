// Pengganti Html5Qrcode: memakai scanner native (CameraX + ML Kit) lewat jembatan window.SRFNative.
// API-nya dibuat sama supaya kode scankirim/scanretur/sos tidak perlu banyak diubah.
(function () {
  const N = window.SRFNative;
  const pending = {};
  let seq = 0, onOk = null, running = false, readerEl = null;

  window.__srfNative = {
    onScan(t) { if (running && onOk) { try { onOk(String(t), {}); } catch (e) {} } },
    done(id, ok, msg) {
      const p = pending[id]; if (!p) return; delete pending[id];
      ok ? p.res() : p.rej(new Error(msg || "Kamera gagal"));
    }
  };

  function transparan(on) {
    let st = document.getElementById("srf-native-cam");
    if (!on) { if (st) st.remove(); document.querySelectorAll(".srf-cam").forEach((e) => e.classList.remove("srf-cam")); return; }
    if (!st) {
      st = document.createElement("style"); st.id = "srf-native-cam";
      st.textContent = ".srf-cam{background:transparent!important}";
      document.head.appendChild(st);
    }
    for (let e = readerEl; e && e !== document.documentElement; e = e.parentElement) e.classList.add("srf-cam");
    document.documentElement.classList.add("srf-cam");
  }
  function kirimPosisi() {
    if (!N || !running || !readerEl) return;
    const r = readerEl.getBoundingClientRect();
    try { N.moveScan(r.left, r.top, r.width, r.height); } catch (e) {}
  }

  class Html5Qrcode {
    constructor(id) { this.id = id; }
    async start(_cam, _cfg, onSuccess) {
      if (!N) throw new Error("Scanner native hanya jalan di dalam aplikasi APK");
      readerEl = document.getElementById(this.id);
      const r = readerEl.getBoundingClientRect();
      onOk = onSuccess;
      await new Promise((res, rej) => {
        const id = "c" + (++seq);
        pending[id] = { res, rej };
        N.startScan(r.left, r.top, r.width, r.height, id);
      }).catch((e) => { onOk = null; throw e; });
      running = true;
      transparan(true);
    }
    async stop() {
      running = false; onOk = null;
      if (N) { try { N.stopScan(); } catch (e) {} }
      transparan(false);
    }
    getRunningTrackCameraCapabilities() {
      return {
        torchFeature() {
          return {
            isSupported() { try { return !!N && !!N.hasTorch(); } catch (e) { return false; } },
            apply(on) { try { N.setTorch(!!on); } catch (e) {} return Promise.resolve(); }
          };
        }
      };
    }
  }
  window.Html5Qrcode = Html5Qrcode;
  window.addEventListener("resize", kirimPosisi);
  window.addEventListener("pagehide", () => { if (N) { try { N.stopScan(); } catch (e) {} } });
})();
