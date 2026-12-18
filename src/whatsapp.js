import pino from "pino";
import qrcode from "qrcode-terminal";
import makeWASocket, {
  DisconnectReason,
  fetchLatestWaWebVersion,
  jidNormalizedUser,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { settings } from "./config.js";
import { delivery } from "./repositories/delivery.js";
import { routeCommand } from "./commands/index.js";

const MAX_RECONNECT_ATTEMPTS = 8;
const MIN_RECONNECT_DELAY = 3000;
const MAX_RECONNECT_DELAY = 120000;
const VERSION_ERROR_DELAY = 15000;

const logger = pino({ level: "error" });

let currentSocket = null;
let activeSocket = null;
let reconnectTimer = null;
let reconnectAttempts = 0;
let connecting = false;
let stopped = false;
let cachedVersion = null;
let readyCallback = () => {};
let pendingCreds = Promise.resolve();

const knownChats = new Map();

function normalizeJid(value) {
  return value ? jidNormalizedUser(value) : null;
}

function phoneFromJid(value) {
  const jid = normalizeJid(value);

  if (!jid?.endsWith("@s.whatsapp.net")) {
    return null;
  }

  const number = jid.split("@")[0];

  return /^\d+$/.test(number) ? number : null;
}

function extractText(message) {
  let body = message;

  for (let i = 0; i < 4; i++) {
    const nested =
      body?.ephemeralMessage?.message ??
      body?.viewOnceMessage?.message ??
      body?.viewOnceMessageV2?.message ??
      body?.deviceSentMessage?.message;

    if (!nested) {
      break;
    }

    body = nested;
  }

  return (body?.conversation ?? body?.extendedTextMessage?.text ?? "").trim();
}

async function resolveSender(sock, key) {
  if (key.fromMe !== false) {
    return null;
  }

  const direct = normalizeJid(key.remoteJid);

  if (
    !direct ||
    (!direct.endsWith("@lid") && !direct.endsWith("@s.whatsapp.net"))
  ) {
    return null;
  }

  const candidates = [key.remoteJid, key.remoteJidAlt]
    .filter(Boolean)
    .map(normalizeJid);

  const numbers = new Set(candidates.map(phoneFromJid).filter(Boolean));

  const map = sock.signalRepository?.lidMapping;

  for (const jid of candidates.filter((candidate) =>
    candidate?.endsWith("@lid"),
  )) {
    try {
      const resolved = await map?.getPNForLID?.(jid);
      const pn = phoneFromJid(resolved);

      if (pn) {
        numbers.add(pn);
      }
    } catch (error) {
      console.warn("[AKSES] Pemetaan LID belum tersedia:", error.message);
    }
  }

  if (numbers.size === 0 && direct.endsWith("@lid")) {
    for (const allowedPhone of settings.allowed) {
      try {
        const lid = await map?.getLIDForPN?.(`${allowedPhone}@s.whatsapp.net`);

        if (normalizeJid(lid) === direct) {
          numbers.add(allowedPhone);
        }
      } catch (error) {
        console.warn("[AKSES] Reverse mapping LID gagal:", error.message);
      }
    }
  }

  if (numbers.size !== 1) {
    return null;
  }

  const [phone] = numbers;

  if (!settings.allowed.includes(phone)) {
    return null;
  }

  return {
    phone,
    chat: direct,
  };
}

async function validateBotNumber(sock) {
  const identities = [sock.user?.id, sock.authState?.creds?.me?.id]
    .map(phoneFromJid)
    .filter(Boolean);

  if (
    identities.length &&
    identities.some((number) => number !== settings.phone)
  ) {
    throw new Error("Nomor akun tertaut tidak cocok dengan WHATSAPP_NUMBER.");
  }

  if (!identities.length) {
    console.warn(
      "[AKUN] Nomor bot belum dapat divalidasi dari JID PN. Periksa akun WhatsApp yang ditautkan.",
    );
  }
}

function createMessageContent(content) {
  if (typeof content === "string") {
    return {
      text: content,
    };
  }

  if (
    content?.type === "image" &&
    typeof content.path === "string" &&
    typeof content.caption === "string"
  ) {
    return {
      image: {
        url: content.path,
      },
      caption: content.caption,
    };
  }

  throw new Error("Jenis pesan WhatsApp tidak didukung.");
}

function isValidVersion(version) {
  return (
    Array.isArray(version) &&
    version.length === 3 &&
    version.every((value) => Number.isSafeInteger(value) && value > 0)
  );
}

async function resolveWhatsAppVersion() {
  if (isValidVersion(cachedVersion)) {
    console.log(
      `[VERSI] Menggunakan cache WhatsApp Web ${cachedVersion.join(".")}.`,
    );

    return cachedVersion;
  }

  console.log("[VERSI] Mengambil versi WhatsApp Web terbaru...");

  const result = await fetchLatestWaWebVersion({
    signal: AbortSignal.timeout(15000),
  });

  if (!result?.isLatest || !isValidVersion(result.version)) {
    throw new Error("Gagal memperoleh versi WhatsApp Web yang valid.");
  }

  cachedVersion = [...result.version];

  console.log(
    `[VERSI] WhatsApp Web ${cachedVersion.join(".")} berhasil diperoleh.`,
  );

  return cachedVersion;
}

function getDisconnectCode(error) {
  const rawCode =
    error?.output?.statusCode ?? error?.data?.reason ?? error?.statusCode;

  const code = Number(rawCode);

  return Number.isInteger(code) && code > 0 ? code : null;
}

function stopReconnect(message) {
  stopped = true;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  console.error(`[KONEKSI] ${message}`);
}

export async function sendToNumber(phone, content) {
  if (!settings.allowed.includes(phone)) {
    throw new Error("Nomor tujuan tidak diizinkan.");
  }

  const sock = activeSocket;

  if (!sock?.user || currentSocket !== sock) {
    throw new Error("Koneksi WhatsApp belum siap.");
  }

  let target = knownChats.get(phone);

  if (!target) {
    const pn = `${phone}@s.whatsapp.net`;

    try {
      target =
        normalizeJid(
          await sock.signalRepository?.lidMapping?.getLIDForPN?.(pn),
        ) ?? pn;
    } catch {
      target = pn;
    }
  }

  if (sock !== activeSocket || sock !== currentSocket) {
    throw new Error("Koneksi WhatsApp berubah sebelum pesan dikirim.");
  }

  const message = createMessageContent(content);
  const result = await sock.sendMessage(target, message);

  if (!result?.key?.id) {
    throw new Error("WhatsApp belum mengonfirmasi ID pesan.");
  }

  return result.key.id;
}

async function processMessage(sock, message) {
  if (
    sock !== activeSocket ||
    !message.message ||
    message.key?.fromMe !== false
  ) {
    return;
  }

  const text = extractText(message.message);

  if (!text) {
    return;
  }

  const sender = await resolveSender(sock, message.key);

  if (!sender) {
    if (text.startsWith("/")) {
      console.log(
        "[AKSES] Pesan ditolak: nomor tidak terverifikasi atau tidak diizinkan.",
      );
    }

    return;
  }

  if (sock !== activeSocket || sock !== currentSocket) {
    return;
  }

  const id = message.key.id;

  if (!id) {
    return;
  }

  const timestamp = Number(message.messageTimestamp?.toString() ?? 0) * 1000;

  if (timestamp && Math.abs(Date.now() - timestamp) > 10 * 60 * 1000) {
    return;
  }

  if (!delivery.accept(`${sender.phone}:${id}`)) {
    return;
  }

  const answer = routeCommand(text);

  if (!answer) {
    return;
  }

  knownChats.set(sender.phone, sender.chat);

  const commandName = text
    .trim()
    .toLowerCase()
    .split(/[\s|]+/)[0];

  console.log(`[PERINTAH] ${commandName} dari nomor terdaftar.`);

  await sendToNumber(sender.phone, answer);

  if (typeof answer === "object" && answer.type === "image") {
    console.log("[GAMBAR] Foto jadwal berhasil diserahkan ke WhatsApp.");
  }
}

function scheduleReconnect(code = null) {
  if (stopped || reconnectTimer) {
    return;
  }

  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    stopReconnect(
      `Batas ${MAX_RECONNECT_ATTEMPTS} percobaan tercapai. Periksa log dan restart bot secara manual.`,
    );

    return;
  }

  reconnectAttempts += 1;

  let delay = Math.min(
    MIN_RECONNECT_DELAY * 2 ** (reconnectAttempts - 1),
    MAX_RECONNECT_DELAY,
  );

  if (code === 405) {
    delay = Math.max(delay, VERSION_ERROR_DELAY);
  }

  if (code === DisconnectReason.restartRequired) {
    delay = 1000;
  }

  console.log(
    `[KONEKSI] Reconnect ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} dalam ${delay / 1000} detik.`,
  );

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, delay);
}

function handleDisconnect(sock, error) {
  if (currentSocket !== sock) {
    return;
  }

  activeSocket = null;
  currentSocket = null;
  knownChats.clear();

  const code = getDisconnectCode(error);
  const reason = error?.message ?? "Alasan tidak diketahui";

  console.warn(`[KONEKSI] Terputus (${code ?? "tanpa kode"}): ${reason}`);

  if (stopped) {
    return;
  }

  switch (code) {
    case DisconnectReason.loggedOut:
      stopReconnect("Sesi logout. Perangkat perlu ditautkan kembali.");
      return;

    case DisconnectReason.connectionReplaced:
      stopReconnect(
        "Koneksi digantikan oleh sesi lain. Pastikan hanya satu instance bot yang aktif.",
      );
      return;

    case DisconnectReason.badSession:
      stopReconnect(
        "Sesi autentikasi bermasalah. Periksa folder auth dan lakukan penautan ulang bila diperlukan.",
      );
      return;

    case DisconnectReason.forbidden:
      stopReconnect(
        "Koneksi ditolak oleh WhatsApp. Periksa status akun sebelum mencoba kembali.",
      );
      return;

    case DisconnectReason.multideviceMismatch:
      stopReconnect(
        "Konfigurasi perangkat tertaut tidak sesuai. Periksa sesi WhatsApp.",
      );
      return;

    case DisconnectReason.restartRequired:
      console.log("[KONEKSI] WhatsApp meminta socket dimulai ulang.");
      break;

    case 405:
      cachedVersion = null;

      console.warn(
        "[VERSI] Versi protokol atau handshake ditolak. Versi WhatsApp Web akan diambil ulang.",
      );
      break;

    default:
      break;
  }

  scheduleReconnect(code);
}

async function connect() {
  if (connecting || stopped || currentSocket) {
    return;
  }

  connecting = true;

  try {
    await pendingCreds;

    const version = await resolveWhatsAppVersion();

    const { state, saveCreds } = await useMultiFileAuthState(
      settings.authDirectory,
    );

    if (stopped) {
      return;
    }

    console.log("[KONEKSI] Memulai koneksi WhatsApp...");

    const sock = makeWASocket({
      version,
      auth: state,
      logger,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      connectTimeoutMs: 60000,
      keepAliveIntervalMs: 30000,
      defaultQueryTimeoutMs: 60000,
    });

    currentSocket = sock;

    sock.ev.on("creds.update", () => {
      if (currentSocket !== sock) {
        return;
      }

      pendingCreds = pendingCreds
        .then(() => saveCreds())
        .catch((error) => {
          console.error("[AUTH] Gagal menyimpan sesi:", error.message);
        });
    });

    sock.ev.on("connection.update", (update) => {
      if (currentSocket !== sock || stopped) {
        return;
      }

      if (update.connection === "connecting") {
        console.log("[KONEKSI] Menghubungkan ke server WhatsApp...");
      }

      if (update.qr) {
        console.log(
          "[AUTH] Scan QR di WhatsApp > Perangkat tertaut > Tautkan perangkat.",
        );

        qrcode.generate(update.qr, {
          small: true,
        });
      }

      if (update.connection === "open") {
        void validateBotNumber(sock)
          .then(() => {
            if (currentSocket !== sock || stopped) {
              return;
            }

            activeSocket = sock;
            reconnectAttempts = 0;

            console.log("[KONEKSI] WhatsApp berhasil terhubung.");

            console.log("[BOT] Siap menerima perintah dan mengirim pengingat.");

            void Promise.resolve()
              .then(() => readyCallback())
              .catch((error) => {
                console.error("[SCHEDULER]", error.message);
              });
          })
          .catch((error) => {
            if (currentSocket !== sock) {
              return;
            }

            activeSocket = null;
            currentSocket = null;
            knownChats.clear();

            stopReconnect(`[AKUN] ${error.message}`);

            sock.end(error);
          });
      }

      if (update.connection === "close") {
        handleDisconnect(sock, update.lastDisconnect?.error);
      }
    });

    sock.ev.on("messages.upsert", (event) => {
      if (event.type !== "notify" || sock !== activeSocket) {
        return;
      }

      for (const message of event.messages) {
        void processMessage(sock, message).catch((error) => {
          console.error("[PESAN]", error.message);
        });
      }
    });

    sock.ev.on("call", (calls) => {
      if (sock !== activeSocket) {
        return;
      }

      for (const call of calls) {
        if (call.status !== "offer") {
          continue;
        }

        void sock
          .rejectCall(call.id, call.from)
          .then(() => {
            console.log("[PANGGILAN] Panggilan masuk otomatis ditolak.");
          })
          .catch((error) => {
            console.error("[PANGGILAN]", error.message);
          });
      }
    });
  } catch (error) {
    console.error("[KONEKSI] Gagal memulai koneksi:", error.message);

    const sock = currentSocket;

    activeSocket = null;
    currentSocket = null;
    knownChats.clear();

    if (sock) {
      try {
        sock.end(error);
      } catch (closeError) {
        console.error("[KONEKSI] Gagal menutup socket:", closeError.message);
      }
    }

    scheduleReconnect(getDisconnectCode(error));
  } finally {
    connecting = false;
  }
}

export function startWhatsApp(callback) {
  if (typeof callback === "function") {
    readyCallback = callback;
  }

  void connect();
}
