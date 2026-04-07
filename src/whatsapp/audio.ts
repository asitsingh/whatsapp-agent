import {
  downloadMediaMessage,
  normalizeMessageContent,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import type { Logger } from "pino";

export function hasAudioMessage(msg: WAMessage): boolean {
  const message = normalizeMessageContent(msg.message);
  return Boolean(message?.audioMessage);
}

export function getAudioMimeType(msg: WAMessage): string {
  const message = normalizeMessageContent(msg.message);
  return message?.audioMessage?.mimetype || "audio/ogg";
}

export async function downloadAudioBuffer(
  sock: WASocket,
  msg: WAMessage,
  logger: Logger,
): Promise<Buffer> {
  return downloadMediaMessage(msg, "buffer", {}, {
    logger,
    reuploadRequest: sock.updateMediaMessage,
  });
}
