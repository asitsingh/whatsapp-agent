import type { WAMessage } from "@whiskeysockets/baileys";

export function isStatusOrBroadcast(remoteJid: string): boolean {
  return remoteJid === "status@broadcast";
}

export function isAllowedChat(
  remoteJid: string,
  controlGroupJid: string,
): boolean {
  return remoteJid === controlGroupJid;
}

export function getSenderJid(msg: WAMessage): string {
  const remoteJid = msg.key.remoteJid ?? "";
  if (remoteJid.endsWith("@g.us")) {
    return msg.key.participant ?? "";
  }

  return remoteJid;
}

export function isAllowedSender(
  senderJid: string,
  allowedSenderJid: string,
): boolean {
  return senderJid === allowedSenderJid;
}

export function hasCommandPrefix(text: string, prefix: string): boolean {
  return text.trim().startsWith(prefix);
}
