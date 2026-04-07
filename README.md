# WhatsApp Agent

A small Node.js + TypeScript WhatsApp assistant built with Baileys and the OpenAI Responses API.

It is intentionally locked down:

- It only listens in one private control group.
- It only responds to one allowlisted sender.
- It only reacts to messages with a command prefix such as `!`.
- It can also transcribe voice notes and reply in text.

## Features

- WhatsApp Web connection via `@whiskeysockets/baileys`
- OpenAI-powered command handling through the Responses API
- Voice note transcription with OpenAI
- Local reminder tools:
  - create reminders
  - list reminders
  - mark reminders complete
- Persistent local memory using SQLite:
  - recent conversation turns
  - archived conversation summaries
  - lightweight extracted user facts
- QR-based first-time pairing in the terminal

## Tech Stack

- Node.js
- TypeScript
- Baileys
- OpenAI SDK
- SQLite via Node's built-in `node:sqlite`
- Pino logging

## Requirements

- Node.js 22 or newer
- A WhatsApp account you can link as a device
- An OpenAI API key

## Environment Variables

Create a `.env` file:

```env
OPENAI_API_KEY=
OPENAI_MODEL=
OPENAI_TRANSCRIPTION_MODEL=gpt-4o-mini-transcribe
CONTROL_GROUP_JID=
ALLOWED_SENDER_JID=
COMMAND_PREFIX=!
```

Notes:

- `CONTROL_GROUP_JID` should be the target WhatsApp group JID, usually ending in `@g.us`.
- `ALLOWED_SENDER_JID` should be the only sender allowed to trigger the bot, usually ending in `@s.whatsapp.net`.
- `COMMAND_PREFIX` defaults to `!` if omitted.

## Install

```bash
npm install
```

## Run In Development

```bash
npm run dev
```

## Build And Run

```bash
npm run build
npm start
```

## First-Time Setup

1. Start the app with `npm run dev`.
2. Scan the QR code shown in the terminal from WhatsApp Linked Devices.
3. Send a message in the group you want to use as the control group.
4. Check the logs for `remoteJid` and `senderJid`.
5. Copy those values into `.env` as `CONTROL_GROUP_JID` and `ALLOWED_SENDER_JID`.
6. Restart the app.

After pairing, Baileys stores local session state in `auth_info/`.

## Commands

The bot currently supports:

- `!ping`
- `!help`
- `!memory`
- `!reset`
- `!<message>` for normal assistant replies
- voice notes from the allowlisted sender in the control group

Example reminder prompts:

- `!remind me to call mom at 7pm`
- `!show my reminders`
- `!mark reminder 2 done`

## Project Structure

```text
src/
  agent/
    memory.ts
    runTurn.ts
    transcribeAudio.ts
  storage/
    database.ts
  tools/
    reminders.ts
  whatsapp/
    audio.ts
    client.ts
    extractText.ts
    guards.ts
  index.ts
```

## Local Data

This project writes local runtime data to:

- `auth_info/` for WhatsApp auth and session state
- `data/` for SQLite-backed app data
- `dist/` for compiled output

These paths are ignored by Git and should not be committed.

## Security Notes

Before pushing to GitHub:

- Do not commit `.env`
- Do not commit `auth_info/`
- Do not commit `data/`
- Do not commit `node_modules/`

The included `.gitignore` is configured to exclude those local/private files.

## Current Limitations

- Single control group only
- Single allowlisted sender only
- No web UI
- No deployment packaging yet
- Reminder due dates are stored as text, not scheduled background jobs

## License

ISC
