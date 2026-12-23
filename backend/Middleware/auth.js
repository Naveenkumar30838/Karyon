export function requireUser(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Sign in again to continue." });
  req.user = req.session.user;
  next();
}

export function problem(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}
