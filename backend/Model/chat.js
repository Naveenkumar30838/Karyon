import { randomUUID } from "node:crypto";
import { query, transaction } from "../config/db.js";
import { problem } from "../Middleware/auth.js";

export async function loadChat(user, id) {
  const [chat] = await query("SELECT * FROM conversations WHERE id=? AND user_id=?", [id, user.id]);
  if (!chat) throw problem("Conversation not found.", 404);

  const messages = await query("SELECT * FROM messages WHERE chat_id=? ORDER BY created", [id]);
  const actions = await query(
    "SELECT a.* FROM pending_actions a JOIN messages m ON a.message_id=m.id WHERE m.chat_id=? AND a.user_id=? ORDER BY a.created",
    [id, user.id]
  );

  for (const message of messages) {
    message.actions = actions
      .filter((a) => a.message_id === message.id)
      .map((a) => ({ ...a, details: JSON.parse(a.details) }));
  }
  return { ...chat, messages };
}

export async function log(run, userId, action, status) {
  await run("INSERT INTO execution_logs VALUES (?, ?, ?, ?, ?, ?)", [
    randomUUID(),
    userId,
    action.id,
    action.kind,
    status,
    Date.now(),
  ]);
}

export async function saveTurn(user, chatId, text, result) {
  const id = chatId || randomUUID();
  const reply = randomUUID();
  const now = Date.now();

  await transaction(async (run) => {
    if (!chatId) {
      await run("INSERT INTO conversations VALUES (?, ?, ?, ?)", [
        id,
        user.id,
        text.slice(0, 80),
        now,
      ]);
    } else {
      await run("UPDATE conversations SET updated=? WHERE id=? AND user_id=?", [now, id, user.id]);
    }

    const insert = "INSERT INTO messages VALUES (?, ?, ?, ?, ?)";
    await run(insert, [randomUUID(), id, "user", text, now]);
    await run(insert, [reply, id, "assistant", result.content, now + 1]);

    const steps = [...result.reads, ...result.proposals];
    for (const [index, item] of steps.entries()) {
      const status = item.label ? "completed" : "pending";
      const actionId = randomUUID();
      await run("INSERT INTO pending_actions VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
        actionId,
        reply,
        user.id,
        item.kind,
        JSON.stringify(item.details || {}),
        status,
        item.label || null,
        now + index,
      ]);
      await log(run, user.id, { id: actionId, kind: item.kind }, status);
    }
  });

  return loadChat(user, id);
}
