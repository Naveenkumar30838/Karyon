import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";

import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { OAuth2Client } from "google-auth-library";

function testDatabase() {
  const database = new DatabaseSync(":memory:");
  const pool = {
    async getConnection() {
      return pool;
    },
    beginTransaction() {
      database.exec("BEGIN");
    },
    commit() {
      database.exec("COMMIT");
    },
    rollback() {
      database.exec("ROLLBACK");
    },
    release() {},
    async execute(sql, params) {
      if (sql.startsWith("INSERT INTO users")) {
        sql = "INSERT INTO users VALUES (?, ?, ?)";
        params = params.slice(0, 3);
      }
      const statement = database.prepare(sql);
      if (sql.startsWith("SELECT")) return [statement.all(...params)];
      return [{ affectedRows: statement.run(...params).changes }];
    },
  };
  return pool;
}

test("Google sign-in, workspace requests and approval boundaries", async (t) => {
  Object.assign(process.env, {
    APP_TIMEZONE: "Asia/Kolkata",
    NODE_ENV: "test",
    FRONTEND_URL: "http://localhost:5000",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GOOGLE_REDIRECT_URI: "http://localhost:5000/api/auth/google/callback",
    DB_USER: "test",
    DB_NAME: "test",
    DB_PUBLIC_KEY_PATH: "",
    SESSION_SECRET: randomUUID(),
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    OPENROUTER_API_KEY: "test",
    OPENROUTER_MODEL: "test",
  });
  const pool = testDatabase();
  t.mock.method(mysql, "createPool", () => pool);

  const writes = [];
  t.mock.method(OAuth2Client.prototype, "request", async ({ url, data }) => {
    if (url.includes("sheets.googleapis.com")) return { data: { values: [["Status"], ["Open"]] } };
    if (url.endsWith("/freeBusy")) return { data: { calendars: { primary: { busy: [] } } } };
    writes.push({ url, data });
    return { data: { id: randomUUID() } };
  });

  const request = globalThis.fetch;
  let modelCalls = 0;
  const start = new Date(Date.now() + 86400000).toISOString();
  const end = new Date(Date.now() + 90000000).toISOString();
  const plan = {
    sheet: true,
    answer: "",
    draft: { to: "user@example.org", subject: "Review", body: "Open items" },
    window: { start, end },
    event: { title: "Review", minutes: 30, description: "", guests: [] },
    task: { title: "Follow up", notes: "", due: "" },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.startsWith(base)) return request(url, options);
    modelCalls++;
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, "test");
    assert.equal(payload.reasoning.enabled, false);
    assert.equal(payload.tool_choice, payload.tools ? "required" : undefined);
    const tool = { name: "plan_workspace", arguments: JSON.stringify(plan) };
    const message = payload.tools
      ? { tool_calls: [{ function: tool }] }
      : { content: "One open item" };
    return Response.json({ choices: [{ message }] });
  });

  const { app } = await import("./index.js");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api";

  function sessionCookie(response) {
    return response.headers.get("set-cookie").split(";")[0];
  }

  let scope;
  t.mock.method(OAuth2Client.prototype, "getToken", async () => ({
    tokens: { refresh_token: "test", scope },
  }));
  t.mock.method(OAuth2Client.prototype, "verifyIdToken", async () => ({
    getPayload: () => ({ sub: randomUUID(), email: "user@example.org", email_verified: true }),
  }));

  async function login() {
    const response = await fetch(base + "/auth/google", { redirect: "manual" });
    const googleUrl = new URL(response.headers.get("location"));
    assert.equal(googleUrl.hostname, "accounts.google.com");
    const state = googleUrl.searchParams.get("state");
    scope = googleUrl.searchParams.get("scope");
    const callback = await fetch(base + "/auth/google/callback?code=test&state=" + state, {
      redirect: "manual",
      headers: { cookie: sessionCookie(response) },
    });
    assert.equal(callback.headers.get("location"), process.env.FRONTEND_URL + "/chat");
    return sessionCookie(callback);
  }

  const cookie = await login();
  const other = await login();
  function post(path, data, session = cookie, origin = process.env.FRONTEND_URL) {
    return fetch(base + path, {
      method: "POST",
      headers: { cookie: session, origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }
  const response = await post("/messages", {
    text: "Read https://docs.google.com/spreadsheets/d/test and draft an email to user@example.org, schedule a meeting and add a task.",
  });
  const chat = await response.json();
  assert.equal(response.status, 200, JSON.stringify(chat));
  const steps = chat.messages[1].actions;
  assert.deepEqual(
    steps.map((a) => a.kind),
    ["sheet", "availability", "draft", "event", "task"]
  );
  assert.equal(writes.length, 0);
  const path = "/actions/" + steps[2].id;
  const approve = { decision: "approve" };
  assert.equal((await post(path, approve, other)).status, 404);
  assert.equal((await post(path, approve, cookie, "https://example.org")).status, 403);
  assert.equal((await post(path, { ...approve, to: "alternate@example.org" })).status, 400);
  const pair = await Promise.all([post(path, approve), post(path, approve)]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await (await post("/actions/" + steps[3].id, approve)).json()).status, "completed");
  assert.equal(
    (await (await post("/actions/" + steps[4].id, { decision: "reject" })).json()).status,
    "rejected"
  );
  assert.equal((await post("/actions/" + steps[4].id, approve)).status, 409);
  assert.equal(writes.length, 2);
  const read = await (
    await post("/messages", {
      text: "https://docs.google.com/spreadsheets/d/test",
      chatId: chat.id,
    })
  ).json();
  assert.equal(read.messages[3].actions.length, 1);
  assert.equal(read.messages[1].actions[2].status, "completed");

  const previousCalls = modelCalls;
  async function nextTurn(text) {
    const response = await post("/messages", { text, chatId: chat.id });
    assert.equal(response.status, 200);
    const updated = await response.json();
    return updated.messages.at(-1).actions;
  }

  const free = await nextTurn("Check my availability tomorrow between 10 AM and 5 PM IST.");
  assert.deepEqual(free.map(item => item.kind), ["availability"]);
  const meeting = await nextTurn("Schedule a project review meeting at 4:30pm tomorrow and invite guest@example.org for the same");
  assert.match(meeting[1].details.start, /T16:30:00/);
  assert.deepEqual(meeting[1].details.guests, ["guest@example.org"]);
  const task = await nextTurn("Create a Google Task titled Complete API Testing due tomorrow.");
  assert.deepEqual(task.map(item => item.kind), ["task"]);
  assert.equal(task[0].details.title, "Complete API Testing");
  assert.equal(task[0].details.due, meeting[1].details.start.slice(0, 10));
  assert.equal(task[0].status, "pending");
  assert.equal(modelCalls, previousCalls);
  assert.equal(writes.length, 2);

  const withNotes = await nextTurn("Create a Google Task for tomorrow with notes about the review");
  assert.deepEqual(withNotes.map(item => item.kind), ["task"]);

  delete plan.event;
  delete plan.task;
  delete plan.window;
  delete plan.draft;
  plan.answer = "The user wants an email. I need to read the sheet.";
  const before = writes.length;
  const draftResponse = await post("/messages", {
    text: "Draft an email to user@example.org requesting an update on pending project tasks: https://docs.google.com/spreadsheets/d/test",
  });
  const draftChat = await draftResponse.json();
  const reply = draftChat.messages[1];
  assert.doesNotMatch(reply.content, /The user wants/);
  assert.equal(reply.actions[1].kind, "draft");
  assert.equal(reply.actions[1].status, "pending");
  assert.equal(reply.actions[1].details.to, "user@example.org");
  assert.match(reply.actions[1].details.body, /One open item/);
  assert.equal(writes.length, before);
});
