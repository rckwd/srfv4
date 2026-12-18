// Konfigurasi endpoint Web App Google Apps Script SRF V4
// Dikosongkan: URL Web App (/exec) diisi langsung di dalam aplikasi (Setting > Sinkronisasi > Atur)
const APP_URL = "";
const DEFAULT_PERANGKAT = "HP-PACKING";
const KUNCI_API = "";

const DAFTAR_EKSPEDISI = [
  { id: "SPX", label: "SPX", tts: "Es Pe Eks", match: ["SPX", "SHOPEE XPRESS"] },
  { id: "JNT", label: "J&T", tts: "Je En Te", match: ["J&T", "JNT", "J T", "JX", "JT"] },
  { id: "JNE", label: "JNE", tts: "Je En E", match: ["JNE"] },
  { id: "LEX", label: "LEX ID", tts: "Lek Eks", match: ["LEX", "LAZADA EXPRESS", "LX"] },
  { id: "LION", label: "Lion Parcel", tts: "Lion Parcel", match: ["LION", "LP"] },
  { id: "PAXEL", label: "Paxel", tts: "Paxel", match: ["PAXEL"] },
  { id: "IDX", label: "ID Express", tts: "Ai Di Ekspres", match: ["ID EXPRESS", "IDX", "IDS"] },
  { id: "SICEPAT", label: "SiCepat", tts: "Si Cepat", match: ["SICEPAT", "SCP"] },
  { id: "ANTERAJA", label: "Anteraja", tts: "Anter Aja", match: ["ANTERAJA", "ANT"] },
  { id: "NINJA", label: "Ninja", tts: "Ninja", match: ["NINJA"] },
  { id: "POS", label: "Pos", tts: "Pos", match: ["POS"] },
  { id: "LAINNYA", label: "Lainnya", tts: "Ekspedisi Lainnya", match: [] }
];

globalThis.SRF_SCAN_CONFIG = {
  APP_URL,
  DEFAULT_PERANGKAT,
  KUNCI_API,
  DAFTAR_EKSPEDISI
};
