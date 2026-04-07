import type { WAMessage, WASocket } from "@whiskeysockets/baileys";
import dotenv from "dotenv";
import pino from "pino";

import {
  clearHistory,
  getMemoryContext,
  getMemorySnapshot,
  recordConversationExchange,
} from "./agent/memory.js";
import { runTurn } from "./agent/runTurn.js";
import { transcribeAudio } from "./agent/transcribeAudio.js";
import { startWhatsApp } from "./whatsapp/client.js";
import {
  downloadAudioBuffer,
  getAudioMimeType,
  hasAudioMessage,
} from "./whatsapp/audio.js";
import { extractText } from "./whatsapp/extractText.js";
import {
  getSenderJid,
  hasCommandPrefix,
  isAllowedChat,
  isAllowedSender,
  isStatusOrBroadcast,
} from "./whatsapp/guards.js";

dotenv.config();

const logger = pino({ level: "info" });

type AppConfig = {
  openAIModel: string;
  controlGroupJid: string;
  allowedSenderJid: string;
  commandPrefix: string;
};

function getRequiredEnvVar(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function loadConfig(): AppConfig {
  return {
    openAIModel: getRequiredEnvVar("OPENAI_MODEL"),
    controlGroupJid: getRequiredEnvVar("CONTROL_GROUP_JID"),
    allowedSenderJid: getRequiredEnvVar("ALLOWED_SENDER_JID"),
    commandPrefix: process.env.COMMAND_PREFIX?.trim() || "!",
  };
}

async function handleMessage(
  sock: WASocket,
  msg: WAMessage,
  config: AppConfig,
): Promise<void> {
  if (!msg.message) {
    return;
  }

  const remoteJid = msg.key.remoteJid ?? "";
  if (!remoteJid || isStatusOrBroadcast(remoteJid)) {
    return;
  }

  const senderJid = getSenderJid(msg);

  if (
    !isAllowedChat(remoteJid, config.controlGroupJid) ||
    !isAllowedSender(senderJid, config.allowedSenderJid)
  ) {
    return;
  }

  const text = extractText(msg);
  const isAudio = hasAudioMessage(msg);

  let commandText = "";

  if (text) {
    if (!hasCommandPrefix(text, config.commandPrefix)) {
      return;
    }

    commandText = text.trim().slice(config.commandPrefix.length).trim();
  } else if (isAudio) {
    try {
      const mimeType = getAudioMimeType(msg);
      const audioBuffer = await downloadAudioBuffer(sock, msg, logger);
      commandText = await transcribeAudio(audioBuffer, mimeType);
      logger.info(
        { remoteJid, senderJid, transcriptLength: commandText.length },
        "Voice note transcribed",
      );
    } catch (error) {
      logger.error({ error }, "Failed to transcribe voice note");
      await sock.sendMessage(remoteJid, {
        text: "I couldn't transcribe that voice note. Please try again.",
      });
      return;
    }
  }

  if (!commandText) {
    if (isAudio) {
      await sock.sendMessage(remoteJid, {
        text: "I couldn't understand that voice note. Please try again.",
      });
    }
    return;
  }

  const normalizedCommand = commandText.toLowerCase();
  const sessionKey = config.controlGroupJid;
  const userKey = senderJid || remoteJid;

  if (normalizedCommand === "help") {
    const helpText = [
      "Available commands:",
      `${config.commandPrefix}ping - quick health check`,
      `${config.commandPrefix}help - show this command list`,
      `${config.commandPrefix}memory - inspect stored memory layers`,
      `${config.commandPrefix}reset - clear conversation turns and summaries`,
      `${config.commandPrefix}<message> - ask the assistant`,
      `${config.commandPrefix}remind me to call mom at 7pm`,
      `${config.commandPrefix}show my reminders`,
      `${config.commandPrefix}mark reminder 2 done`,
      "You can also send a voice note and I will reply in text.",
    ].join("\n");
    await sock.sendMessage(remoteJid, { text: helpText });
    return;
  }

  if (normalizedCommand === "reset") {
    clearHistory(sessionKey);
    await sock.sendMessage(remoteJid, {
      text: "Conversation memory reset. Learned facts were kept.",
    });
    return;
  }

  if (normalizedCommand === "memory") {
    const snapshot = getMemorySnapshot(sessionKey, userKey);
    const lines = [
      "Memory snapshot:",
      `Recent raw turns: ${snapshot.recentTurnCount}`,
      `Archived summaries: ${snapshot.archivedSummaryCount}`,
    ];

    if (snapshot.facts.length > 0) {
      lines.push("Known facts:");
      lines.push(...snapshot.facts.map((fact) => `- ${fact.key}: ${fact.value}`));
    } else {
      lines.push("Known facts: none");
    }

    await sock.sendMessage(remoteJid, { text: lines.join("\n") });
    return;
  }

  if (normalizedCommand === "ping") {
    await sock.sendMessage(remoteJid, { text: "pong" });
    return;
  }

  const memoryContext = getMemoryContext(sessionKey, userKey);
  const { reply } = await runTurn(memoryContext, commandText);
  recordConversationExchange(sessionKey, userKey, commandText, reply);
  await sock.sendMessage(remoteJid, { text: reply });
}

async function main(): Promise<void> {
  try {
    getRequiredEnvVar("OPENAI_API_KEY");
  } catch (error) {
    logger.error((error as Error).message);
    process.exit(1);
  }

  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (error) {
    logger.error((error as Error).message);
    process.exit(1);
  }

  logger.info({ model: config.openAIModel }, "Starting WhatsApp agent");

  const { sock } = await startWhatsApp();

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") {
      return;
    }

    for (const msg of messages) {
      const remoteJid = msg.key.remoteJid ?? "";
      const senderJid = getSenderJid(msg);
      logger.info({ remoteJid, senderJid }, "Incoming message IDs");

      try {
        await handleMessage(sock, msg, config);
      } catch (error) {
        logger.error({ error }, "Failed to process message");
      }
    }
  });
}

main().catch((error) => {
  logger.error({ error }, "Fatal startup error");
  process.exit(1);
});
