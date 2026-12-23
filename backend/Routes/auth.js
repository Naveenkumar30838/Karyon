import { Router } from "express";
import { randomUUID, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { query, zone } from "../config/db.js";
import { problem } from "../Middleware/auth.js";

const auth = Router();
const env = process.env;
const home = env.FRONTEND_URL;
const scopes = [
  "spreadsheets.readonly",
  "calendar.freebusy",
  "calendar.events.owned",
  "gmail.compose",
  "tasks",
].map((name) => "https://www.googleapis.com/auth/" + name);

function google() {
  return new OAuth2Client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
}

function encrypt(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(env.TOKEN_ENCRYPTION_KEY, "hex"), iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export async function authorizedClient(userId) {
  const [row] = await query("SELECT credentials FROM oauth_credentials WHERE user_id=?", [userId]);
  if (!row) throw problem("Reconnect Google from the sign-in page.", 401);
  const bytes = Buffer.from(row.credentials, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(env.TOKEN_ENCRYPTION_KEY, "hex"),
    bytes.subarray(0, 12)
  );
  decipher.setAuthTag(bytes.subarray(12, 28));
  const token = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  const client = google();
  client.setCredentials({ refresh_token: token.toString() });
  return client;
}

auth.get("/me", (req, res) => res.json({ user: req.session.user, zone }));

async function redirectAfterSave(req, res, destination) {
  await new Promise((resolve, reject) =>
    req.session.save((err) => (err ? reject(err) : resolve()))
  );
  res.redirect(destination);
}

async function signIn(req, res, user) {
  await new Promise((resolve, reject) =>
    req.session.regenerate((err) => (err ? reject(err) : resolve()))
  );
  req.session.user = user;
  return redirectAfterSave(req, res, home + "/chat");
}

auth.get("/google", async (req, res) => {
  req.session.state = randomUUID();
  return redirectAfterSave(
    req,
    res,
    google().generateAuthUrl({
      state: req.session.state,
      access_type: "offline",
      prompt: "consent",
      scope: ["openid", "email", "profile", ...scopes],
    })
  );
});

auth.get("/google/callback", async (req, res) => {
  const state = req.session.state;
  delete req.session.state;
  if (!state || state !== req.query.state || !req.query.code)
    return res.redirect(home + "/login?error=1");
  try {
    const client = google();
    const { tokens } = await client.getToken(req.query.code);
    if (
      !tokens.refresh_token ||
      !scopes.every((scope) => tokens.scope?.split(" ").includes(scope))
    ) {
      return res.redirect(home + "/login?error=1");
    }

    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const profile = ticket.getPayload();
    if (!profile.email_verified) return res.redirect(home + "/login?error=1");

    const user = { id: profile.sub, name: profile.name || profile.email, email: profile.email };
    await query("INSERT INTO users VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE name=?, email=?", [
      user.id,
      user.name,
      user.email,
      user.name,
      user.email,
    ]);
    await query("REPLACE INTO oauth_credentials VALUES (?, ?)", [
      user.id,
      encrypt(tokens.refresh_token),
    ]);
    return signIn(req, res, user);
  } catch {
    res.redirect(home + "/login?error=1");
  }
});

auth.post("/logout", (req, res, next) => {
  req.session.destroy((err) => (err ? next(err) : res.clearCookie("karyon").json({ ok: true })));
});

export default auth;
