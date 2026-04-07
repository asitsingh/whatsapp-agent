# WhatsApp Agent (Baileys + Private Group) — tasks.md

## Goal
Build a small Node.js + TypeScript app that:
- Connects to WhatsApp using Baileys
- Listens for messages in **one private control group only**
- Only triggers on messages from a **single allowlisted sender** (you)
- Only triggers on messages beginning with a configurable **command prefix** (default `!`)
- Sends replies back to the same group
- Calls OpenAI via the **Responses API** for LLM output
- Keeps a small rolling conversation history (in-memory Map)

## Non-goals
- No database (use in-memory Map)
- No web UI
- No multi-channel support
- No long-term state beyond Baileys auth files
- No fancy tool system (v1). Optional v2 later.

---

## Step 1 — Project scaffolding
1. Create repo folder `whatsapp-agent/`
2. Initialize npm project:
   - `npm init -y`
3. Install runtime deps:
   - `npm i @whiskeysockets/baileys openai dotenv pino`
4. Install dev deps:
   - `npm i -D typescript tsx @types/node`
5. Add scripts in `package.json`:
   - `"dev": "tsx src/index.ts"`
   - `"build": "tsc"`
   - `"start": "node dist/index.js"`
6. Create `tsconfig.json` for Node 22 + TypeScript:
   - `module`: `NodeNext`
   - `moduleResolution`: `NodeNext`
   - `target`: `ES2022` (or newer)
   - `outDir`: `dist`
   - `rootDir`: `src`
   - `strict`: `true`

---

## Step 2 — Environment + secrets
1. Create `.env.example` with:
   - `OPENAI_API_KEY=`
   - `OPENAI_MODEL=`  # e.g. gpt-5.2-codex, or any allowed OpenAI model
   - `CONTROL_GROUP_JID=`
   - `ALLOWED_SENDER_JID=`
   - `COMMAND_PREFIX=!`
2. Create `.gitignore` with:
   - `node_modules/`
   - `dist/`
   - `.env`
   - `auth_info/`   # IMPORTANT: contains WhatsApp creds/keys
3. In code, validate required env vars at startup:
   - `OPENAI_API_KEY`, `OPENAI_MODEL`, `CONTROL_GROUP_JID`, `ALLOWED_SENDER_JID`
   - default `COMMAND_PREFIX` to `!` if missing

---

## Step 3 — Repo layout
Create this minimal structure:

```
src/
  index.ts
  whatsapp/
    client.ts
    guards.ts
    extractText.ts
  agent/
    runTurn.ts
    memory.ts
```

---

## Step 4 — WhatsApp client (Baileys)
Create `src/whatsapp/client.ts`:
- Use `useMultiFileAuthState("auth_info")`
- Create socket with `makeWASocket({ auth: state, printQRInTerminal: true, logger })`
- Persist creds:
  - `sock.ev.on("creds.update", saveCreds)`
- Handle reconnect:
  - `sock.ev.on("connection.update", ...)`
  - Reconnect unless logged out

Export:
- `startWhatsApp(): Promise<{ sock }>` (or similar)

---

## Step 5 — Message extraction
Create `src/whatsapp/extractText.ts`:
- Extract message text from common types:
  - `conversation`
  - `extendedTextMessage?.text`
  - `imageMessage?.caption`
- Return empty string if no text.

---

## Step 6 — Guards (lock it down)
Create `src/whatsapp/guards.ts` implementing:

- `isStatusOrBroadcast(remoteJid: string): boolean`
  - ignore `status@broadcast`
- `isAllowedChat(remoteJid: string, controlGroupJid: string): boolean`
  - require `remoteJid === controlGroupJid`
- `getSenderJid(msg): string`
  - if group chat (`remoteJid.endsWith("@g.us")`), use `msg.key.participant`
  - else use `remoteJid`
- `isAllowedSender(senderJid: string, allowedSenderJid: string): boolean`
  - require exact match
- `hasCommandPrefix(text: string, prefix: string): boolean`
  - `text.trim().startsWith(prefix)`

Guard logic must enforce ALL:
1) `remoteJid === CONTROL_GROUP_JID`
2) `senderJid === ALLOWED_SENDER_JID`
3) message starts with `COMMAND_PREFIX`

Optional extra safety:
- Ignore your bot’s own outgoing messages: `if (msg.key.fromMe) return;`

---

## Step 7 — Agent memory store
Create `src/agent/memory.ts`:
- `Map<string, ChatItem[]> historyBySession`
- `ChatItem` type:
  - `{ role: "system" | "user" | "assistant"; content: string }`
- functions:
  - `getHistory(sessionKey): ChatItem[]`
  - `setHistory(sessionKey, history): void`
  - `trimHistory(history, maxItems=12): ChatItem[]`

Session key suggestion:
- For now, one session per control group: `sessionKey = CONTROL_GROUP_JID`
- (Optional) per-sender session later: `${CONTROL_GROUP_JID}:${senderJid}`

---

## Step 8 — Agent turn (OpenAI Responses API)
Create `src/agent/runTurn.ts`:
- Read model from env: `OPENAI_MODEL`
- Use OpenAI SDK to call **Responses API**:
  - model: `process.env.OPENAI_MODEL`
  - input: history + new user message
- Add a system instruction at the start (or ensure it exists in history), e.g.:
  - "You are a helpful command assistant. Keep replies concise. If unsure, ask a clarifying question."
- Return assistant text (single string).
- Error handling:
  - catch exceptions and return a short, friendly error message.

Notes:
- Keep v1 simple: no tool calls.
- Keep history small (trim after each turn).

---

## Step 9 — Wire it together
Create `src/index.ts`:
- `dotenv.config()`
- Validate env vars; exit with helpful message if missing.
- Start WhatsApp client.
- Subscribe to `sock.ev.on("messages.upsert", ...)`:
  1. Ignore if `type !== "notify"`
  2. Ignore if no `msg.message`
  3. Determine `remoteJid` and ignore status/broadcast
  4. Determine `senderJid` (group participant vs DM)
  5. Extract `text`
  6. Apply guards: allowed chat + allowed sender + prefix
  7. Strip prefix from text and trim
  8. If command is `ping`, reply `pong` without LLM (quick sanity test)
  9. Otherwise:
     - load history from memory store
     - call `runTurn(history, commandText)`
     - store updated history
     - send reply back: `sock.sendMessage(remoteJid, { text: reply })`

---

## Step 10 — First-run workflow (how you configure IDs)
1. Run `npm run dev`
2. Scan QR in terminal (WhatsApp → Linked devices → Link a device)
3. Temporarily log incoming messages (for setup only):
   - log `remoteJid` and `senderJid`
4. Send a message in your control group (e.g., `!ping`)
5. Copy IDs into `.env`:
   - `CONTROL_GROUP_JID=<...@g.us>`
   - `ALLOWED_SENDER_JID=<...@s.whatsapp.net>`

Then remove or reduce verbose logging.

---

## Definition of done
- App connects to WhatsApp (QR only on first link)
- Sending `!ping` in the control group from the allowlisted sender replies `pong`
- Sending `!hello` triggers an OpenAI call using the configured `OPENAI_MODEL`
- Any message outside the control group or from other senders is ignored

---

## Optional v2 (after v1 works)
- Add simple tools + a multi-step loop (max 5 steps)
- Add reply chunking for very long responses
- Persist conversation history to disk (optional)
