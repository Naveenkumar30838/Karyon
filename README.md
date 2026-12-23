# Karyon

Karyon is a chat app for Google Workspace. You can ask it to read a project tracker, find pending tasks and draft a follow-up email in the same conversation.

**You decide what gets saved or sent.** Karyon reads the sheet and checks your calendar when you ask. Each change gets its own preview. You can approve a draft and reject a meeting invite from the same request.

This is a practice project developed with AI assistance. It runs locally and connects to your Google account.

## Demo

[![Karyon previews a Google Task and saves it after approval. Click to watch the full demo.](karyon-preview.gif)](https://drive.google.com/file/d/1dd30ITj0IWk57LwIzSWDp9oYkr-bRTNH/view?usp=sharing)

[Watch the full demo on Google Drive](https://drive.google.com/file/d/1dd30ITj0IWk57LwIzSWDp9oYkr-bRTNH/view?usp=sharing)

## Features and example prompts

| What to try | Message | Expected result |
| --- | --- | --- |
| Read a Google Sheet | Read A1:C4 from SHEET_URL and tell me which tasks are pending. | A summary of the selected rows. |
| Draft an email | Draft an email to reviewer@example.com requesting an update on pending project tasks from SHEET_URL A1:C4. | Approval saves a draft in Gmail. You send it yourself. |
| Check availability | Check my availability tomorrow between 10 AM and 5 PM IST. | Free slots on your primary calendar. |
| Schedule a meeting | Schedule a project review meeting at 4:30 PM tomorrow for 30 minutes and invite reviewer@example.com. | If the slot is free, approval creates the event and Google Calendar emails the guest. |
| Add a guest to an existing event | Invite reviewer@example.com to Project Review on 25 December 2027. | Review the matching event you organize. Approval adds the guest. |
| Create a Google Task | Create a Google Task titled Complete API Testing due tomorrow. | Approval adds the task to your default list with tomorrow's due date. |

### A quick demo

Paste these rows into cell `A1` of a new Google Sheet. Replace `SHEET_URL` in the first two prompts with the full link to that sheet.

```text
Task	Owner	Status
Login page	Riya	Completed
API testing	Arun	Pending
Documentation	Meera	Pending
```

The first prompt should return API testing and documentation. Try the second one, approve the draft and check your Gmail Drafts folder.

For a meeting, replace the example address with one you control. Choose **Reject** to test the flow without sending an invitation. Each proposal expires after 30 minutes.

## Local setup

You'll need Node.js 24, npm, MySQL 8, a Google Cloud project and an OpenRouter account. Run the PowerShell commands from the project root.

### 1. Install dependencies and build the frontend

```powershell
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
npm.cmd run build --prefix frontend
if (!(Test-Path backend/.env)) {
  Copy-Item -LiteralPath backend/.env.example -Destination backend/.env
}
```

This copies [the example settings](backend/.env.example) only if `backend/.env` is missing. Keep your `.env` private.

### 2. Create the database

Run this in MySQL Workbench or the MySQL shell.

```sql
CREATE DATABASE IF NOT EXISTS karyon CHARACTER SET utf8mb4;
```

Set `DB_USER` and `DB_PASSWORD` in `backend/.env`. The defaults connect to `karyon` on `localhost:3306`. Leave `DB_PUBLIC_KEY_PATH` empty unless your MySQL setup requires the server's public key. If required, use the full path to `public_key.pem` with forward slashes.

The server creates the [tables](backend/config/schema.sql) on startup. The database user needs `CREATE`, `REFERENCES`, `SELECT`, `INSERT`, `UPDATE` and `DELETE` privileges on `karyon`.

### 3. Connect Google

1. In [Google Cloud](https://console.cloud.google.com/), enable the Google Sheets API, Gmail API, Google Calendar API and Google Tasks API in the same project.
2. In Google Auth Platform, configure the app name and contact emails. For local testing, choose an external audience, keep the app in Testing and add your Google account as a test user.
3. Under Data Access, add the Workspace scopes listed in [auth.js](backend/Routes/auth.js).
4. Create an OAuth client of type **Web application**. Add `http://localhost:5000/api/auth/google/callback` as an authorized redirect URI. It must match `GOOGLE_REDIRECT_URI` exactly.
5. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### 4. Configure OpenRouter and the local keys

Set `OPENROUTER_API_KEY` to your [OpenRouter key](https://openrouter.ai/keys). For `OPENROUTER_MODEL`, use a model ID that supports required tool calls. Check that your account has access to the model and enough credits.

For a fresh setup, run this command twice. Use the first value for `SESSION_SECRET` and the second for `TOKEN_ENCRYPTION_KEY`.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep both values between restarts. Karyon needs the same encryption key to read saved Google refresh tokens.

### 5. Start Karyon

```powershell
npm.cmd start --prefix backend
```

Open [http://localhost:5000](http://localhost:5000) and sign in with your test account. Express serves the built frontend, so this is the only server you need. Rebuild the frontend after editing its source. The examples use `APP_TIMEZONE=Asia/Kolkata`.

## How a request works

1. [Chat](frontend/src/components/chat.jsx) sends your message to `POST /api/messages`. The [chat route](backend/Routes/chat.js) loads up to four previous user messages from that conversation.
2. In [workspaceAgent.js](backend/agents/workspaceAgent.js), `planRequest()` handles common phrases directly. For other requests, it asks OpenRouter for a plan and checks the response with Zod.
3. `prepare()` reads the requested data and builds the previews. [saveTurn()](backend/Model/chat.js) stores the messages and pending actions in MySQL, so you can refresh the page without losing them.
4. When you click **Approve** or **Reject**, the browser sends the decision to `POST /api/actions/:id`. The server checks who owns the action, whether it has expired and whether anyone has already handled it.
5. On approval, [googleServices.js](backend/services/googleServices.js) uses the saved details to make the Google API call. For a new meeting, it checks availability again in case someone booked the slot while you were reviewing it.

## Tools and libraries

| Part | Tools |
| --- | --- |
| Chat interface | React, React Router, Vite and CSS |
| Server and storage | Node.js, Express, Express Session and MySQL |
| Agent | LangGraph for the two steps, OpenAI SDK for OpenRouter, Zod for validation |
| Google integration | Google OAuth 2.0 and the Sheets, Gmail, Calendar and Tasks APIs |
| Dates and email | Luxon for time zones and Nodemailer for composing Gmail drafts |

## Tests and limitations

```powershell
npm.cmd test --prefix backend
```

The offline test uses an in-memory database and simulated Google and OpenRouter responses. It checks sheet reads, availability, drafts, new events, tasks and duplicate approvals. No live credentials are needed.

- Use uppercase ranges such as `A1:C4`. A missing or unrecognized range defaults to `A1:H30`. Each request supports one range, one calendar window of up to seven days and one proposal of each type.
- For existing events, include the exact title, date and guest address. A same-day match can select a different meeting or reuse a guest from an earlier request. Check both before approving. Google may also notify existing guests.
- Each OpenRouter call has a two-minute timeout. A sheet request may need separate calls for planning and summarizing.
- OpenRouter can receive your messages and selected sheet rows. Use sample data for the demo. The [threat model](THREAT_MODEL.md) explains how Karyon handles instructions inside cells, approvals and stored credentials.
