import { normalizeMessageContent, type WAMessage } from "@whiskeysockets/baileys";

export function extractText(msg: WAMessage): string {
  const message = normalizeMessageContent(msg.message);
  if (!message) {
    return "";
  }

  return (
    message.conversation ??
    message.extendedTextMessage?.text ??
    message.imageMessage?.caption ??
    message.videoMessage?.caption ??
    ""
  );
}
