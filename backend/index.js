import express from "express";
import session from "express-session";
import { fileURLToPath } from "node:url";
import { ZodError } from "zod";
import { SessionStore } from "./config/db.js";
import { requireUser, problem } from "./Middleware/auth.js";
import auth from "./Routes/auth.js";
import chat from "./Routes/chat.js";

export const app = express();
const port = Number(process.env.PORT || 5000);
const origin = process.env.FRONTEND_URL;
const dist = fileURLToPath(new URL("../frontend/dist/", import.meta.url));

app.disable("x-powered-by");

app.use("/api", express.json({ limit: "32kb" }));

app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.method !== "GET" && req.headers.origin !== origin)
    return next(problem("Invalid origin.", 403));
  next();
});

app.use(
  "/api",
  session({
    name: "karyon",
    secret: process.env.SESSION_SECRET,
    store: new SessionStore(),
    saveUninitialized: false,
    resave: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https:"),
      maxAge: 86400000,
    },
  })
);
app.use("/api/auth", auth);

app.use("/api", requireUser, chat);

app.use("/api", (req, res) => res.status(404).json({ error: "Unknown endpoint." }));

app.use(express.static(dist));
app.get("/{*path}", (req, res) => res.sendFile(dist + "index.html"));

app.use((error, req, res, next) => {
  if (error instanceof ZodError)
    return res.status(400).json({ error: "Check the input values and try again." });
  if (error.status && error.constructor === Error)
    return res.status(error.status).json({ error: error.message });
  console.error(req.method, req.path, error.code || error.name);
  res.status(500).json({ error: "Request failed. Check the server and refresh before retrying." });
});

if (process.env.NODE_ENV !== "test") {
  const server = app.listen(port, "127.0.0.1");
  server.on("listening", () => console.log("Karyon", origin));
  server.on("error", (error) => {
    console.error("Cannot start Karyon on port", port, error.code);
    process.exitCode = 1;
  });
}
