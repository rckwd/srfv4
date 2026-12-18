// Logika bersama SRF V4 PWA (Offline-First, Anti-Double Scan, Filter Ekspedisi, Kamus Fonetik Bot)
(function (root) {
  const RESI_RE = new RegExp("^[A-Z0-9]{6,30}$");
  const NON_ALNUM_RE = new RegExp("[^A-Z0-9]", "g");

  const normalisasi = (raw) =>
    String(raw == null ? "" : raw)
      .toUpperCase()
      .replace(NON_ALNUM_RE, "")
      .trim();

  const valid = (resi) => RESI_RE.test(resi);

  const petaResi = (arr) => {
    const m = new Map();
    (arr || []).forEach((x) => {
      const k = normalisasi(x && x.resi);
      if (k) m.set(k, x);
    });
    return m;
  };

  function deteksiEkspedisi(infoOrRaw) {
    const cfgList = (globalThis.SRF_SCAN_CONFIG && globalThis.SRF_SCAN_CONFIG.DAFTAR_EKSPEDISI) || [];
    const kurirText = String(
      (infoOrRaw && (infoOrRaw.ekspedisi || infoOrRaw.kurir || infoOrRaw.courier || infoOrRaw.platform)) ||
      (typeof infoOrRaw === "string" ? infoOrRaw : "")
    ).toUpperCase();

    for (const item of cfgList) {
      if (item.id === "LAINNYA") continue;
      const keys = item.match || [];
      if (keys.some((k) => kurirText.includes(String(k).toUpperCase()))) {
        return item;
      }
    }
    return cfgList.find((x) => x.id === "LAINNYA") || {
      id: "LAINNYA",
      label: "Lainnya",
      tts: "Ekspedisi Lainnya"
    };
  }

  function ekspedisiAktif(infoOrRaw, S) {
    const exp = deteksiEkspedisi(infoOrRaw);
    const mapAktif = (S && S.cfg && S.cfg.ekspedisiAktif) || {};
    if (Object.prototype.hasOwnProperty.call(mapAktif, exp.id)) {
      return Boolean(mapAktif[exp.id]);
    }
    return true;
  }

  function fonetikTeks(teks) {
    let out = String(teks == null ? "" : teks);
    const rules = [
      [/\bJ\s*&\s*T\b|\bJNT\b/gi, "Je En Te"],
      [/\bJNE\b/gi, "Je En E"],
      [/\bSPX\b|\bSHOPEE\s*XPRESS\b/gi, "Es Pe Eks"],
      [/\bLEX\s*ID\b|\bLEX\b|\bLAZADA\s*EXPRESS\b/gi, "Lek Eks"],
      [/\bLION\s*PARCEL\b|\bLION\b/gi, "Lion Parcel"],
      [/\bPAXEL\b/gi, "Paxel"],
      [/\bID\s*EXPRESS\b|\bIDX\b/gi, "Ai Di Ekspres"],
      [/\bSICEPAT\b/gi, "Si Cepat"],
      [/\bANTERAJA\b/gi, "Anter Aja"],
      [/\bNINJA\b/gi, "Ninja"],
      [/\bPOS\b/gi, "Pos"]
    ];
    rules.forEach(([re, ganti]) => {
      out = out.replace(re, ganti);
    });
    return out;
  }

  function riwayatGabung(S) {
    const map = new Map();
    ((S.cache && S.cache.keluarHariIni) || []).forEach((x) => {
      const k = normalisasi(x && x.resi);
      if (!k) return;
      map.set(k, {
        resi: k,
        jenis: "KELUAR",
        waktu: x.waktuKeluar || "",
        tipe: "ok",
        qty: Number(x.qty) || 1,
        platform: x.platform || "",
        ekspedisi: x.ekspedisi || x.kurir || "",
        sku: x.sku || "",
        warna: x.warna || "",
        size: x.size || "",
        sumber: "SHEET"
      });
    });
    (S.riwayat || []).forEach((x) => {
      const k = normalisasi(x && x.resi);
      if (!k || x.jenis !== "KELUAR") return;
      const lama = map.get(k);
      map.set(k, Object.assign({}, lama || {}, x, {
        resi: k,
        sumber: lama ? "SHEET" : "HP"
      }));
    });
    return Array.from(map.values()).sort((a, b) =>
      String(a.waktu || "").localeCompare(String(b.waktu || ""))
    );
  }

  function sudahDiAntrean(resi, jenis, S) {
    return (S.antrean || []).some(
      (x) => normalisasi(x.resi) === resi && String(x.jenis || "").toUpperCase() === jenis
    );
  }


  // ===== Preferensi bersama (dibaca dari pengaturan di Home > Setting) =====
  const KEY_PREF = "srf_scan_kirim_v46";
  function prefs() {
    let c = {};
    try { c = (JSON.parse(localStorage.getItem(KEY_PREF) || "{}").cfg) || {}; } catch (e) {}
    return {
      sound: c.sound !== false,
      vibrate: c.vibrate !== false,
      toneSuccess: c.toneSuccess || "beep",
      toneDuplicate: c.toneDuplicate || "alert",
      markets: Object.assign({ SHOPEE: true, TIKTOK: true, LAZADA: true }, c.markets || {})
    };
  }
  const NADA = {
    ok: { beep: [[940, 0.11]], chime: [[880, 0.11], [1180, 0.11]], soft: [[660, 0.09]] },
    dup: { alert: [[520, 0.16]], buzz: [[320, 0.12], [320, 0.12]], triple: [[480, 0.1], [480, 0.1], [480, 0.1]] }
  };
  function nada(jenis) {
    const p = prefs();
    if (jenis === "ok") return NADA.ok[p.toneSuccess] || NADA.ok.beep;
    if (jenis === "dup") return NADA.dup[p.toneDuplicate] || NADA.dup.alert;
    if (jenis === "tolak") return [[260, 0.25], [200, 0.25], [150, 0.35]];
    return [[700, 0.12], [700, 0.12]];
  }

  // ===== Marketplace yang diizinkan scan (aktif = boleh, nonaktif = ditolak) =====
  function platformDari(item) {
    const pf = String((item && (item.platform || item.ch)) || "").toUpperCase();
    const eks = String((item && (item.ekspedisi || item.kurir)) || "").toUpperCase();
    const resi = normalisasi(item && item.resi);
    if (pf.includes("TIKTOK") || eks.includes("TIKTOK")) return "TIKTOK";
    if (pf.includes("LAZADA") || pf.includes("LZD") || eks.includes("LEX")) return "LAZADA";
    if (pf.includes("SHOPEE") || eks.includes("SPX") || eks.includes("SHOPEE") || resi.startsWith("SPX")) return "SHOPEE";
    return "LAINNYA";
  }
  const LABEL_PF = { SHOPEE: "Shopee", TIKTOK: "TikTok", LAZADA: "Lazada" };
  function platformDiizinkan(item, S) {
    const pf = platformDari(item);
    const m = Object.assign({ SHOPEE: true, TIKTOK: true, LAZADA: true }, (S && S.cfg && S.cfg.markets) || prefs().markets);
    if (!Object.prototype.hasOwnProperty.call(m, pf)) return true;
    return Boolean(m[pf]);
  }

  function prosesKirim(resiRaw, S) {
    const resi = normalisasi(resiRaw);
    if (!valid(resi)) {
      return { tipe: "tidak-valid", catat: false, pesan: "Data tidak ditemukan", ucapan: "Data tidak ditemukan" };
    }

    const batalMap = petaResi(S && S.cache && S.cache.batal);
    const dicetakMap = petaResi(S && S.cache && S.cache.dicetak);
    const keluarMap = petaResi(S && S.cache && S.cache.keluarHariIni);

    const kandidatPf = batalMap.get(resi) || dicetakMap.get(resi) || keluarMap.get(resi) || null;
    if (kandidatPf && !platformDiizinkan(kandidatPf, S)) {
      const lbl = LABEL_PF[platformDari(kandidatPf)] || "Marketplace";
      return {
        tipe: "ditolak",
        catat: false,
        info: kandidatPf,
        pesan: `${lbl.toUpperCase()} NONAKTIF — SCAN DITOLAK`,
        ucapan: `Marketplace ${lbl} dinonaktifkan. Scan ditolak`
      };
    }

    const b = batalMap.get(resi);
    if (b) {
      const exp = deteksiEkspedisi(b);
      if (!ekspedisiAktif(b, S)) {
        return {
          tipe: "nonaktif",
          catat: false,
          info: b,
          exp,
          pesan: `Ekspedisi ${exp.label} sedang dinonaktifkan`,
          ucapan: `Ekspedisi ${exp.tts} sedang dinonaktifkan`
        };
      }
      const sudahTarik = sudahDiAntrean(resi, "TARIK_BATAL", S) ||
        (S.riwayat || []).some((x) => normalisasi(x.resi) === resi && x.tipe === "batal");
      return {
        tipe: "batal",
        catat: !sudahTarik,
        jenisKirim: "TARIK_BATAL",
        info: b,
        exp,
        pesan: "BATAL, JANGAN DIKIRIM. TARIK PAKETNYA",
        ucapan: "Batal, jangan dikirim. Tarik paketnya"
      };
    }

    const info = dicetakMap.get(resi);
    const adaServer = keluarMap.get(resi);
    const kandidatExp = info || adaServer || null;
    if (kandidatExp && !ekspedisiAktif(kandidatExp, S)) {
      const exp = deteksiEkspedisi(kandidatExp);
      return {
        tipe: "nonaktif",
        catat: false,
        info: kandidatExp,
        exp,
        pesan: `Ekspedisi ${exp.label} sedang dinonaktifkan`,
        ucapan: `Ekspedisi ${exp.tts} sedang dinonaktifkan`
      };
    }

    const adaLokal = (S.riwayat || []).find(
      (x) => normalisasi(x.resi) === resi && x.jenis === "KELUAR" && x.tipe !== "batal"
    );
    const adaAntrean = sudahDiAntrean(resi, "KELUAR", S);
    if (adaLokal || adaServer || adaAntrean) {
      return {
        tipe: "duplikat",
        catat: false,
        info: info || adaServer || null,
        waktu: (adaLokal && adaLokal.waktu) || (adaServer && adaServer.waktuKeluar) || "",
        pesan: adaServer && !adaLokal
          ? "Sudah discan keluar di HP lain / Sheet"
          : "Sudah discan keluar sebelumnya",
        ucapan: "Sudah discan keluar"
      };
    }

    if (info) {
      const qty = Number(info.qty) || 1;
      return {
        tipe: "ok",
        multiQty: qty > 1,
        qty,
        catat: true,
        jenisKirim: "KELUAR",
        info,
        pesan: qty > 1 ? `AWAS! ISI ${qty} PCS — CEK KELENGKAPAN PAKET!` : "Siap diserahkan ke kurir",
        ucapan: qty > 1 ? `Awas, isi ${qty} pcs. Cek kelengkapan paket` : ""
      };
    }

    return {
      tipe: "tidak-dikenal",
      catat: false,
      pesan: "Data tidak ditemukan",
      ucapan: "Data tidak ditemukan"
    };
  }

  function prosesRetur(resiRaw, S) {
    const resi = normalisasi(resiRaw);
    if (!valid(resi)) {
      return { tipe: "tidak-valid", catat: false, pesan: "Data tidak ditemukan", ucapan: "Data tidak ditemukan" };
    }

    const gagalMap = petaResi(S && S.cache && S.cache.gagal);
    const returMap = petaResi(S && S.cache && S.cache.returPembeli);
    const batalItem = petaResi(S && S.cache && S.cache.batal).get(resi) || null;
    const fisikBatal = batalItem ? String(batalItem.konfirmasiFisik || batalItem.fisik || "").trim().toUpperCase() : "";
    const batalPerluKembali = batalItem && fisikBatal !== "SUDAH KEMBALI" && fisikBatal !== "-";

    const info = returMap.get(resi) || gagalMap.get(resi) || (batalPerluKembali ? batalItem : null);
    const statusAsal = returMap.has(resi)
      ? "RETUR"
      : gagalMap.has(resi)
        ? "GAGAL"
        : batalPerluKembali
          ? "BATAL"
          : "";

    if (info && !ekspedisiAktif(info, S)) {
      const exp = deteksiEkspedisi(info);
      return {
        tipe: "nonaktif",
        catat: false,
        info,
        exp,
        pesan: `Ekspedisi ${exp.label} sedang dinonaktifkan`,
        ucapan: `Ekspedisi ${exp.tts} sedang dinonaktifkan`
      };
    }

    const adaLokal = (S.riwayat || []).find(
      (x) => normalisasi(x.resi) === resi && x.jenis === "RETUR"
    );
    const adaAntrean = sudahDiAntrean(resi, "RETUR", S);
    if (adaLokal || adaAntrean) {
      return {
        tipe: "duplikat",
        catat: false,
        info: info ? Object.assign({}, info, { statusAsal }) : null,
        waktu: (adaLokal && adaLokal.waktu) || "",
        pesan: "Sudah pernah kembali",
        ucapan: "Resi sudah pernah kembali"
      };
    }

    if (info) {
      const qty = Number(info.qty) || 1;
      const isGagal = statusAsal === "GAGAL";
      const isBatal = statusAsal === "BATAL";
      const labelAsal = isGagal ? "GAGAL" : isBatal ? "BATAL" : "RETUR";
      const dasarUcapan = isGagal
        ? "Paket RTS sudah kembali, cek fisik sebelum lanjut."
        : isBatal
          ? "Paket yang dibatalkan sudah kembali, cek fisik sebelum lanjut."
          : "Paket retur sudah kembali, cek fisik sebelum lanjut.";
      return {
        tipe: "ok",
        multiQty: qty > 1,
        qty,
        catat: true,
        jenisKirim: "RETUR",
        statusAsal,
        info: Object.assign({}, info, { statusAsal }),
        pesan: qty > 1 ? `${labelAsal} • ISI ${qty} PCS — CEK FISIK` : `${labelAsal} • CEK FISIK`,
        ucapan: qty > 1 ? `${dasarUcapan} Isi ${qty} pcs.` : dasarUcapan
      };
    }

    return {
      tipe: "tidak-ditemukan",
      catat: false,
      pesan: "Data tidak ditemukan",
      ucapan: "Data tidak ditemukan"
    };
  }

  function belumDiscan(S) {
    const sudah = new Set();
    riwayatGabung(S).forEach((x) => {
      if (x.tipe !== "batal") sudah.add(normalisasi(x.resi));
    });
    (S.antrean || []).forEach((x) => {
      if (x.jenis === "KELUAR") sudah.add(normalisasi(x.resi));
    });
    return ((S.cache && S.cache.dicetak) || [])
      .filter((x) => ekspedisiAktif(x, S))
      .filter((x) => !sudah.has(normalisasi(x.resi)))
      .sort((a, b) => String(a.waktuPrint || "").localeCompare(String(b.waktuPrint || "")));
  }

  function ringkasan(S) {
    const h = (S.cache && S.cache.hariIni) || {
      print: 0,
      keluar: 0,
      batal: 0,
      retur: 0
    };
    const gagalAktif = ((S.cache && S.cache.gagal) || []).filter((x) => ekspedisiAktif(x, S)).length;
    const returAktif = ((S.cache && S.cache.returPembeli) || []).filter((x) => ekspedisiAktif(x, S)).length;
    return {
      print: Number(h.print || 0),
      keluar: Number(h.keluar || 0),
      batal: Number(h.batal || 0),
      returHariIni: Number(h.retur || 0),
      belum: belumDiscan(S).length,
      antrean: (S.antrean || []).length,
      gagal: gagalAktif,
      retur: returAktif,
      riwayat: riwayatGabung(S).length
    };
  }

  const api = {
    normalisasi,
    valid,
    deteksiEkspedisi,
    ekspedisiAktif,
    prefs,
    nada,
    platformDari,
    platformDiizinkan,
    fonetikTeks,
    prosesKirim,
    prosesRetur,
    belumDiscan,
    riwayatGabung,
    ringkasan
  };
  root.SRFLogic = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
