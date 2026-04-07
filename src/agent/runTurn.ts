import OpenAI from "openai";

import type { ChatItem, MemoryContext } from "./memory.js";
import {
  completeReminder,
  createReminder,
  listReminders,
} from "../tools/reminders.js";

const SYSTEM_INSTRUCTION =
  "You are a helpful command assistant. Keep replies concise. Use reminder tools for creating/listing/completing reminders when relevant. If unsure, ask a clarifying question.";

const REMINDER_TOOLS = [
  {
    type: "function",
    name: "create_reminder",
    description:
      "Create a reminder in local storage. Use this whenever the user asks to remember or remind something.",
    strict: false,
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Reminder text",
        },
        due: {
          type: "string",
          description:
            "Optional due date/time as plain text (for example: 'tomorrow 7pm'). Leave empty if unknown.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "list_reminders",
    description: "List reminders from local storage.",
    strict: false,
    parameters: {
      type: "object",
      properties: {
        include_completed: {
          type: "boolean",
          description: "If true, include completed reminders too.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "complete_reminder",
    description: "Mark a reminder as completed by id.",
    strict: false,
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "integer",
          description: "Reminder id",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
] as const;

type ToolArguments = Record<string, unknown>;

let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI {
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }

  return openaiClient;
}

function buildInput(context: MemoryContext, userMessage: string): ChatItem[] {
  const input: ChatItem[] = [{ role: "system", content: SYSTEM_INSTRUCTION }];

  if (context.summary) {
    input.push({
      role: "system",
      content: `Archived conversation notes:\n${context.summary}`,
    });
  }

  if (context.facts.length > 0) {
    input.push({
      role: "system",
      content: [
        "Known user facts:",
        ...context.facts.map((fact) => `- ${fact.key}: ${fact.value}`),
      ].join("\n"),
    });
  }

  return [...input, ...context.history, { role: "user", content: userMessage }];
}

function parseToolArguments(argumentsJson: string): ToolArguments {
  if (!argumentsJson) {
    return {};
  }

  try {
    const parsed = JSON.parse(argumentsJson) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as ToolArguments;
  } catch {
    return {};
  }
}

async function runReminderTool(
  name: string,
  rawArguments: string,
): Promise<Record<string, unknown>> {
  const args = parseToolArguments(rawArguments);

  if (name === "create_reminder") {
    const text = typeof args.text === "string" ? args.text : "";
    const due = typeof args.due === "string" ? args.due : null;
    const reminder = await createReminder(text, due);
    return { ok: true, reminder };
  }

  if (name === "list_reminders") {
    const includeCompleted =
      typeof args.include_completed === "boolean" ? args.include_completed : false;
    const reminders = await listReminders(includeCompleted);
    return { ok: true, reminders };
  }

  if (name === "complete_reminder") {
    const id =
      typeof args.id === "number"
        ? args.id
        : typeof args.id === "string"
          ? Number.parseInt(args.id, 10)
          : NaN;

    const reminder = await completeReminder(id);
    if (!reminder) {
      return {
        ok: false,
        error: `Reminder with id ${Number.isNaN(id) ? "?" : id} was not found.`,
      };
    }

    return { ok: true, reminder };
  }

  return { ok: false, error: `Unknown tool: ${name}` };
}

export async function runTurn(
  context: MemoryContext,
  userMessage: string,
): Promise<{ reply: string }> {
  try {
    let response = await getOpenAIClient().responses.create({
      model: process.env.OPENAI_MODEL,
      input: buildInput(context, userMessage),
      tools: [...REMINDER_TOOLS],
    });

    for (let i = 0; i < 5; i += 1) {
      const toolCalls = response.output.filter(
        (item): item is { type: "function_call"; call_id: string; name: string; arguments: string } =>
          item.type === "function_call",
      );

      if (toolCalls.length === 0) {
        break;
      }

      const toolOutputs: Array<{
        type: "function_call_output";
        call_id: string;
        output: string;
      }> = [];

      for (const call of toolCalls) {
        try {
          const result = await runReminderTool(call.name, call.arguments);
          toolOutputs.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify(result),
          });
        } catch (error) {
          toolOutputs.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify({
              ok: false,
              error:
                error instanceof Error
                  ? error.message
                  : "Unknown reminder tool execution error",
            }),
          });
        }
      }

      response = await getOpenAIClient().responses.create({
        model: process.env.OPENAI_MODEL,
        previous_response_id: response.id,
        input: toolOutputs,
        tools: [...REMINDER_TOOLS],
      });
    }

    const reply =
      response.output_text?.trim() || "I couldn't generate a reply right now.";

    return { reply };
  } catch (error) {
    console.error("OpenAI response error:", error);

    const reply = "I hit an error while processing that command. Please try again.";
    return { reply };
  }
}
