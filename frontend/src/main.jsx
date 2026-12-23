import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useParams,
} from "react-router-dom";
import { Navigation, PanelLeft, LogOut, ArrowRight, ArrowUpRight, X, Check } from "lucide-react";
import "@fontsource-variable/dm-sans";
import Chat, { services, ServiceIcon } from "./components/chat";
import Sidebar from "./components/sidebar";
import "./index.css";

export async function api(path, data, method) {
  const response = await fetch("/api" + path, {
    method: method || (data ? "POST" : "GET"),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || "Request failed");
  return value;
}

export function Brand() {
  return (
    <span className="brand">
      <i>
        <Navigation fill="white" size={20} />
      </i>
      Karyon
    </span>
  );
}

function Welcome() {
  const login = location.pathname === "/login";

  return (
    <div className="welcome">
      <header>
        <Brand />
        {!login && (
          <Link to="/login">
            Sign in <ArrowUpRight size={16} />
          </Link>
        )}
      </header>
      <section>
        <div className="orbit">
          {Object.keys(services).map((key) => (
            <ServiceIcon key={key} kind={key} />
          ))}
        </div>
        <h1>
          {login ? (
            "Welcome to Karyon"
          ) : (
            <>
              Your Google workspace,
              <br />
              <em>in one conversation.</em>
            </>
          )}
        </h1>
        <p>
          {login
            ? "Connect Sheets, Gmail, Calendar and Tasks. Your requests and selected sheet data are shared with OpenRouter."
            : "Turn spreadsheet rows into email drafts, meetings and tasks. Review each change before it happens."}
        </p>
        {location.search && (
          <p className="error">
            Sign-in failed. Check your Google test account and grant all four permissions.
          </p>
        )}
        <a className="primary" href={login ? "/api/auth/google" : "/login"}>
          {login ? "Continue with Google" : "Get started"} <ArrowRight size={18} />
        </a>
      </section>
    </div>
  );
}

function Settings({ account, close }) {
  async function logout() {
    await api("/auth/logout", {});
    location.assign("/");
  }

  return (
    <div className="shade" onClick={close}>
      <section className="settings" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <h2>Settings</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        <b>{account.user.name}</b>
        <p>
          {account.user.email} · {account.zone}
        </p>
        <h4>Google Workspace</h4>
        {Object.entries(services).map(([key, service]) => (
          <div className="integration" key={key}>
            <ServiceIcon kind={key} />
            {service.name}
            <small>
              <Check size={14} />
              Authorized
            </small>
          </div>
        ))}
        <p>
          Messages and selected sheet rows go to OpenRouter. Signing out ends this session. Manage
          permissions in your Google account.
        </p>
        <button onClick={logout}>
          <LogOut size={17} /> Sign out
        </button>
      </section>
    </div>
  );
}

function Workspace({ account }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [open, setOpen] = useState(innerWidth > 780);
  const [settings, setSettings] = useState(false);
  const [chats, setChats] = useState([]);
  const [error, setError] = useState("");

  function refresh() {
    api("/chats")
      .then(setChats)
      .catch((e) => setError(e.message));
  }

  useEffect(refresh, []);

  function select(id) {
    navigate(id ? "/chat/" + id : "/chat");
    if (innerWidth <= 780) setOpen(false);
  }

  return (
    <div className="workspace">
      {open && (
        <Sidebar
          {...{ account, id, chats, select, refresh, setError }}
          close={() => setOpen(false)}
          settings={() => setSettings(true)}
        />
      )}
      <main>
        <header>
          {!open && (
            <button aria-label="Open sidebar" onClick={() => setOpen(true)}>
              <PanelLeft size={19} />
            </button>
          )}
          <b>{chats.find((chat) => chat.id === id)?.title || "New chat"}</b>
          <span className="mode">
            <i />
            Google connected
          </span>
        </header>
        {error && (
          <button className="error" onClick={() => setError("")}>
            {error} <X size={15} />
          </button>
        )}
        <Chat key={id || "new"} {...{ account, id, refresh, select }} />
      </main>
      {settings && <Settings account={account} close={() => setSettings(false)} />}
    </div>
  );
}

function App() {
  const [account, setAccount] = useState();
  useEffect(() => {
    api("/auth/me")
      .then(setAccount)
      .catch(() => setAccount({ error: true }));
  }, []);
  if (!account) return <div className="center">Opening Karyon…</div>;
  if (account.error)
    return <div className="center">Cannot reach Karyon. Check the backend and reload.</div>;

  return (
    <Routes>
      <Route
        path="/chat/:id?"
        element={account.user ? <Workspace account={account} /> : <Navigate to="/login" />}
      />
      <Route path="*" element={account.user ? <Navigate to="/chat" /> : <Welcome />} />
    </Routes>
  );
}

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>
);
