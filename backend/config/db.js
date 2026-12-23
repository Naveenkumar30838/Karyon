import fs from "node:fs";
import mysql from "mysql2/promise";
import session from "express-session";
import { DateTime } from "luxon";

if (fs.existsSync(".env")) process.loadEnvFile();
const env = process.env;
export const zone = env.APP_TIMEZONE || "Asia/Kolkata";
if (!DateTime.now().setZone(zone).isValid) throw Error("Invalid APP_TIMEZONE");

for (const key of [
  "FRONTEND_URL",
  "DB_USER",
  "DB_NAME",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI",
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "SESSION_SECRET",
  "TOKEN_ENCRYPTION_KEY",
]) {
  if (!env[key]) throw Error("Missing " + key + " in backend/.env");
}

if (env.SESSION_SECRET.length < 32 || !/^[a-f0-9]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY)) {
  throw Error("Check session and encryption keys in backend/.env");
}

const pool = mysql.createPool({
  serverPublicKey: env.DB_PUBLIC_KEY_PATH
    ? fs.readFileSync(env.DB_PUBLIC_KEY_PATH, "utf8")
    : undefined,
  host: env.DB_HOST,
  port: Number(env.DB_PORT),
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  charset: "utf8mb4",
  connectionLimit: 5,
});

export async function query(sql, params = [], connection = pool) {
  const [rows] = await connection.execute(sql, params);
  return rows;
}

const schema = fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
for (const statement of schema.split(";")) {
  if (statement.trim()) await query(statement);
}

export async function transaction(work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work((sql, params) => query(sql, params, connection));
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export class SessionStore extends session.Store {
  get(id, done) {
    query("SELECT data FROM sessions WHERE id=? AND expires>?", [id, Date.now()])
      .then((rows) => done(null, rows.length ? JSON.parse(rows[0].data) : null))
      .catch(done);
  }

  set(id, data, done) {
    query("REPLACE INTO sessions VALUES (?, ?, ?)", [
      id,
      JSON.stringify(data),
      Number(data.cookie.expires),
    ])
      .then(() => done())
      .catch(done);
  }

  destroy(id, done) {
    query("DELETE FROM sessions WHERE id=?", [id])
      .then(() => done())
      .catch(done);
  }
}

setInterval(
  () =>
    query("DELETE FROM sessions WHERE expires<=?", [Date.now()]).catch(() =>
      console.error("Session cleanup failed")
    ),
  3600000
).unref();
