import React, { useState, useRef, useEffect } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  CalendarDays,
  Check,
  CircleCheckBig,
  FileSpreadsheet,
  Mail,
  Navigation,
  ShieldCheck,
  X,
  LoaderCircle,
} from "lucide-react";
import { api } from "../main";

export const services = {
  sheet: {
    name: "Google Sheets",
    icon: FileSpreadsheet,
    title: "Read a sheet",
    prompt: "Summarize the open items in this sheet: ",
  },
  draft: {
    name: "Gmail",
    icon: Mail,
    title: "Draft an email",
    prompt: "Draft a follow-up email to ",
  },
  event: {
    name: "Google Calendar",
    icon: CalendarDays,
    title: "Plan a meeting",
    prompt: "Check my calendar tomorrow from 10 to 12 and schedule a 30-minute meeting about ",
  },
  task: {
    name: "Google Tasks",
    icon: CircleCheckBig,
    title: "Add a task",
    prompt: "Create a task for tomorrow to ",
  },
};

export function ServiceIcon({ kind }) {
  const key = kind === "availability" ? "event" : kind;
  const Icon = services[key].icon;
  return (
    <i className={"service " + key}>
      <Icon size={21} />
    </i>
  );
}

function Action({ item, decide, busy, account }) {
  const { kind, details, status, result } = item;
  if (kind === "sheet" || kind === "availability") {
    return (
      <div className="read">
        <ServiceIcon kind={kind} />
        {result}
        <Check size={15} />
      </div>
    );
  }
  const time = (iso) =>
    new Date(iso).toLocaleString("en-GB", {
      timeZone: account.zone,
      dateStyle: "medium",
      timeStyle: "short",
    });
  let approvalLabel = "Approve event";
  if (kind === "draft") approvalLabel = "Approve draft";
  if (kind === "task") approvalLabel = "Approve task";
  if (kind === "event" && details.guests.length) approvalLabel = "Approve and invite";

  return (
    <article>
      <div className="cardtitle">
        <ServiceIcon kind={kind} />
        {services[kind].name}
        <small className={status}>{status}</small>
      </div>
      {kind === "draft" && (
        <>
          <small>To {details.to}</small>
          <b>{details.subject}</b>
          <p>{details.body}</p>
          <small>Save to Drafts only. No email will be sent.</small>
        </>
      )}
      {kind === "event" && (
        <>
          {details.existing && (
            <small>Add guests to this existing event. Google may notify current guests too.</small>
          )}
          <b>{details.title}</b>
          <p>
            {time(details.start)} – {time(details.end)} ({account.zone})
          </p>
          <p>{details.description}</p>
          <strong>
            {details.guests.length
              ? "Invitations will be emailed to " + details.guests.join(", ")
              : "Private calendar entry · No invitations"}
          </strong>
        </>
      )}
      {kind === "task" && (
        <>
          <b>{details.title}</b>
          <p>{details.notes}</p>
          <small>Default task list · {details.due ? "Due " + details.due : "No due date"}</small>
        </>
      )}
      {status === "pending" && (
        <footer>
          <button className="primary" disabled={busy} onClick={() => decide(item.id, "approve")}>
            <Check size={16} />
            {approvalLabel}
          </button>
          <button disabled={busy} onClick={() => decide(item.id, "reject")}>
            <X size={16} />
            Reject
          </button>
        </footer>
      )}
      {result && (
        <small className="result">
          {status === "completed" ? "Google ID · " : ""}
          {result}
        </small>
      )}
    </article>
  );
}

export default function Chat({ id, account, refresh, select }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef();
  const feed = useRef();
  const empty = !id && !busy;

  async function reload() {
    const value = await api("/chats/" + id);
    setMessages(value.messages);
  }

  useEffect(() => {
    if (id) reload().catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages.length, busy === "message"]);

  async function send(value) {
    if (!value.trim() || busy) return;
    setError("");
    setBusy("message");
    setText(value);
    try {
      const result = await api("/messages", { chatId: id, text: value });
      setText("");
      refresh();
      if (id) setMessages(result.messages);
      else select(result.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function decide(action, decision) {
    setBusy(action);
    setError("");
    try {
      await api("/actions/" + action, { decision });
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={empty ? "empty chat" : "chat"}>
      {empty ? (
        <div className="intro">
          <i className="pilot">
            <Navigation size={30} fill="white" />
          </i>
          <h1>Hi, {account.user.name.split(" ")[0]}.</h1>
          <h2>What can I help you with?</h2>
        </div>
      ) : (
        <div className="feed" ref={feed}>
          <div className="column">
            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="bubble">
                  {message.content}
                </div>
              ) : (
                <div className="response" key={message.id}>
                  <div className="agent">
                    <i>
                      <Navigation size={15} fill="white" />
                    </i>{" "}
                    Karyon
                  </div>
                  {message.actions
                    .filter((a) => ["sheet", "availability"].includes(a.kind))
                    .map((item) => (
                      <Action key={item.id} item={item} />
                    ))}
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    skipHtml
                    disallowedElements={["img", "a"]}
                    unwrapDisallowed
                  >
                    {message.content}
                  </Markdown>
                  {message.actions
                    .filter((a) => services[a.kind] && a.kind !== "sheet")
                    .map((item) => (
                      <Action key={item.id} {...{ item, decide, account }} busy={Boolean(busy)} />
                    ))}
                </div>
              )
            )}
            {busy === "message" && (
              <>
                <div className="bubble">{text}</div>
                <p className="loading">
                  <LoaderCircle size={16} /> Working on your request…
                </p>
              </>
            )}
          </div>
        </div>
      )}
      <div className="column compose">
        {error && <p className="error">{error}</p>}
        <div className="box">
          <textarea
            ref={input}
            rows={2}
            maxLength={4000}
            disabled={Boolean(busy)}
            value={text}
            placeholder="Ask Karyon to do something…"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(text);
              }
            }}
          />
          <div className="row">
            <small>
              <ShieldCheck size={16} /> You approve every change
            </small>
            <button
              className="send"
              aria-label="Send"
              onClick={() => send(text)}
              disabled={Boolean(busy) || !text.trim()}
            >
              <ArrowUp size={20} />
            </button>
          </div>
        </div>
        {empty && (
          <div className="shortcuts">
            {Object.entries(services).map(([kind, service]) => (
              <button
                key={kind}
                onClick={() => {
                  setText(service.prompt);
                  input.current.focus();
                }}
              >
                <ServiceIcon kind={kind} />
                {service.title}
              </button>
            ))}
          </div>
        )}
        {!empty && (
          <small className="hint">
            Check details before approving. Proposals expire in 30 minutes.
          </small>
        )}
      </div>
    </section>
  );
}
