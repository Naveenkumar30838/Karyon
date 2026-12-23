import React, { useState } from "react";
import {
  PanelLeft,
  Search,
  SquarePen,
  Settings2,
  MessageSquare,
  Pencil,
  Trash2,
} from "lucide-react";
import { api, Brand } from "../main";

export default function Sidebar({
  account,
  chats,
  id,
  select,
  refresh,
  close,
  settings,
  setError,
}) {
  const [search, setSearch] = useState("");

  async function change(chat, remove) {
    try {
      if (remove) {
        if (
          !confirm(
            "Delete this chat and its pending actions? Completed Google changes will remain."
          )
        )
          return;
        await api("/chats/" + chat.id, {}, "DELETE");
        if (chat.id === id) select();
      } else {
        const title = prompt("Rename chat", chat.title)?.trim();
        if (!title) return;
        await api("/chats/" + chat.id, { title }, "PATCH");
      }
      refresh();
    } catch (error) {
      setError(error.message);
    }
  }

  const filtered = chats.filter((chat) => chat.title.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <div className="backdrop" onClick={close} />
      <aside>
        <div className="row">
          <Brand />
          <button aria-label="Close sidebar" onClick={close}>
            <PanelLeft size={18} />
          </button>
        </div>
        <button
          className="new"
          onClick={() => {
            setSearch("");
            select();
          }}
        >
          <SquarePen size={17} /> New chat
        </button>
        <label>
          <Search size={17} />
          <input
            placeholder="Search chats"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <h5>Recent chats</h5>
        <nav>
          {!filtered.length && (
            <small>{search ? "No matches" : "Your conversations will appear here."}</small>
          )}
          {filtered.map((chat) => (
            <div key={chat.id} className={id === chat.id ? "active" : ""}>
              <button onClick={() => select(chat.id)}>
                <MessageSquare size={15} />
                <span>{chat.title}</span>
              </button>
              <button aria-label="Rename" onClick={() => change(chat, false)}>
                <Pencil size={14} />
              </button>
              <button aria-label="Delete" onClick={() => change(chat, true)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </nav>
        <button className="profile" onClick={settings}>
          <strong>{account.user.name[0]}</strong>
          <span>
            {account.user.name}
            <small>Settings</small>
          </span>
          <Settings2 size={18} />
        </button>
      </aside>
    </>
  );
}
