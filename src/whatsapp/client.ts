import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  type WASocket,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";

type DisconnectLike = {
  output?: {
    statusCode?: number;
  };
};

export async function startWhatsApp(): Promise<{ sock: WASocket }> {
  const logger = pino({ level: "info" });
  const { state, saveCreds } = await useMultiFileAuthState("auth_info");
  const { version, isLatest } = await fetchLatestBaileysVersion();

  logger.info({ version, isLatest }, "Using Baileys WhatsApp Web version");

  const connect = (): WASocket => {
    const sock = makeWASocket({
      auth: state,
      browser: Browsers.ubuntu("Chrome"),
      logger,
      markOnlineOnConnect: false,
      version,
    });

    sock.ev.on("creds.update", saveCreds);
    sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        logger.info("Received WhatsApp QR code. Scan it to pair this device.");
        qrcode.generate(qr, { small: true });
      }

      if (connection === "open") {
        logger.info("WhatsApp connection opened");
        return;
      }

      if (connection === "close") {
        const statusCode = (lastDisconnect?.error as DisconnectLike | undefined)
          ?.output?.statusCode;
        const shouldReconnect =
          statusCode !== DisconnectReason.loggedOut && statusCode !== 405;

        logger.warn({ statusCode, shouldReconnect }, "WhatsApp connection closed");

        if (statusCode === 405) {
          logger.error(
            "WhatsApp rejected the stored session. Delete auth_info and pair again.",
          );
          return;
        }

        if (shouldReconnect) {
          setTimeout(() => {
            connect();
          }, 1_000);
        }
      }
    });

    return sock;
  };

  const sock = connect();
  return { sock };
}
