import { Router } from "express";
import { z } from "zod";
import { query, transaction } from "../config/db.js";
import { agent, actions } from "../agents/workspaceAgent.js";
import { workspace } from "../services/googleServices.js";
import { problem } from "../Middleware/auth.js";
import { loadChat, saveTurn, log } from "../Model/chat.js";

const routes = Router();

routes.get("/chats", async (req, res) => {
  res.json(
    await query(
      "SELECT id,title,updated FROM conversations WHERE user_id=? ORDER BY updated DESC",
      [req.user.id]
    )
  );
});

routes.get("/chats/:id", async (req, res) => res.json(await loadChat(req.user, req.params.id)));

routes.patch("/chats/:id", async (req, res) => {
  const title = z.string().trim().min(1).max(120).parse(req.body.title);
  await query("UPDATE conversations SET title=? WHERE id=? AND user_id=?", [
    title,
    req.params.id,
    req.user.id,
  ]);
  res.json({ ok: true });
});

routes.delete("/chats/:id", async (req, res) => {
  const chat = await loadChat(req.user, req.params.id);
  if (chat.messages.some((m) => m.actions.some((a) => a.status === "executing"))) {
    throw problem("An action is still running.", 409);
  }
  await query("DELETE FROM conversations WHERE id=? AND user_id=?", [chat.id, req.user.id]);
  res.json({ ok: true });
});

routes.post("/messages", async (req, res) => {
  const { chatId, text } = z
    .object({
      chatId: z.string().uuid().optional(),
      text: z.string().trim().min(1).max(4000),
    })
    .parse(req.body);

  const history = [];
  if (chatId) {
    const chat = await loadChat(req.user, chatId);
    for (const message of chat.messages.filter((m) => m.role === "user").slice(-4)) {
      history.push({ role: "user", content: message.content });
    }
  }

  // A reload can abandon this request while the planner is still running.
  if (res.destroyed) return;
  const { result } = await agent.invoke({ user: req.user, text, history });
  if (res.destroyed) return;
  res.json(await saveTurn(req.user, chatId, text, result));
});

routes.post("/actions/:id", async (req, res) => {
  const { decision } = z.strictObject({ decision: z.enum(["approve", "reject"]) }).parse(req.body);
  const user = req.user;
  const [action] = await query("SELECT * FROM pending_actions WHERE id=? AND user_id=?", [
    req.params.id,
    user.id,
  ]);
  if (!action) throw problem("Action not found.", 404);

  const expired = Date.now() - action.created > 30 * 60000;
  let status = decision === "reject" ? "rejected" : "executing";
  if (expired) status = "expired";

  // Only one request can claim a pending proposal. Never trust a browser-supplied payload.
  await transaction(async (run) => {
    const update = await run(
      "UPDATE pending_actions SET status=? WHERE id=? AND user_id=? AND status='pending'",
      [status, action.id, user.id]
    );
    if (!update.affectedRows) throw problem("This action has already been handled.", 409);
    await log(run, user.id, action, status);
  });
  if (status !== "executing") return res.json({ status });

  let result;
  try {
    const details = actions[action.kind].parse(JSON.parse(action.details));
    const google = await workspace(user);
    result = await google.write(action.kind, details, action.id);
    status = "completed";
  } catch (error) {
    status = error.status && error.status < 500 ? "failed" : "unconfirmed";
    result = error.status ? error.message : "Check Google before retrying.";
  }

  await transaction(async (run) => {
    await run("UPDATE pending_actions SET status=?,result=? WHERE id=?", [
      status,
      result,
      action.id,
    ]);
    await log(run, user.id, action, status);
  });
  res.json({ status });
});

export default routes;
