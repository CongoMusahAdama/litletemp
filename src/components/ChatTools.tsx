"use client";

// Chat extras opened from the ⋯ button: search, shared media, scheduled messages.
import { useEffect, useRef, useState } from "react";
import styles from "./ChatTools.module.css";
import { api, mediaUrl, thumbUrl } from "@/lib/api";
import { clockTime, dayLabel } from "@/lib/chatDates";
import VoicePlayer from "./VoicePlayer";
import wallStyles from "./Wallpapers.module.css";
import { WALLPAPERS } from "@/lib/wallpapers";

type Found = { id: string; text?: string; senderId: string; createdAt: string; type: string; mediaUrl?: string };

export type ToolsView = "menu" | "search" | "media" | "schedule" | "wallpaper";

export function ChatTools({
  view, setView, myId, partnerName, onClose, onJump, onOpenMedia, onWallpaper, currentWallpaper, onPickWallpaper,
}: {
  view: ToolsView;
  setView: (view: ToolsView) => void;
  myId: string;
  partnerName: string;
  onClose: () => void;
  onJump: (id: string, createdAt: string) => void;
  onOpenMedia: (url: string, kind: "image" | "video") => void;
  onWallpaper: () => void;
  currentWallpaper?: string | null;
  onPickWallpaper?: (id: string) => void;
}) {
  if (view === "menu") {
    const icons: Record<string, React.ReactNode> = {
      search: <><circle cx="11" cy="11" r="7" /><line x1="20" y1="20" x2="16.2" y2="16.2" /></>,
      media: <><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="9" cy="9" r="1.6" /><path d="M21 15l-5-5L5 21" /></>,
      schedule: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
      wallpaper: <><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.4-.9.3-1.8 1.2-1.8H17a4 4 0 0 0 4-4c0-5-4-8.4-9-8.4z" /><circle cx="7.5" cy="11" r="1" /><circle cx="10" cy="7.5" r="1" /><circle cx="14.5" cy="7.5" r="1" /></>,
    };
    const item = (icon: string, title: string, onClick: () => void) => (
      <button type="button" className={styles.menuItem} onClick={onClick}>
        <svg className={styles.menuIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {icons[icon]}
        </svg>
        <span className={styles.menuTitle}>{title}</span>
      </button>
    );
    return (
      <div className={styles.scrim} onClick={onClose}>
        <div className={styles.sheet} onClick={(event) => event.stopPropagation()}>
          <div className={styles.group}>
            {item("search", "Search", () => setView("search"))}
            {item("media", "Media", () => setView("media"))}
            {item("schedule", "Schedule a message", () => setView("schedule"))}
            {item("wallpaper", "Wallpaper", () => setView("wallpaper"))}
          </div>
          <button type="button" className={styles.cancel} onClick={onClose}>Cancel</button>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <button type="button" className={styles.back} onClick={() => setView("menu")} aria-label="Back">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
        </button>
        <h2>{view === "search" ? "Search" : view === "media" ? "Shared media" : view === "wallpaper" ? "Wallpaper" : "Scheduled messages"}</h2>
        <button type="button" className={styles.done} onClick={onClose}>Done</button>
      </header>
      {view === "search" && <SearchView myId={myId} partnerName={partnerName} onJump={(id, at) => { onClose(); onJump(id, at); }} />}
      {view === "media" && <MediaView onOpen={onOpenMedia} />}
      {view === "schedule" && <ScheduleView partnerName={partnerName} />}
      {view === "wallpaper" && (
        <div className={styles.body}>
          <div className={styles.wallGrid}>
            <button type="button" className={styles.wallTile} onClick={() => { onClose(); onWallpaper(); }}>
              <span className={`${styles.wallPreview} ${styles.wallPhoto}`}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="9" cy="9" r="1.6" /><path d="M21 15l-5-5L5 21" /></svg>
              </span>
              <span className={styles.wallName}>Choose a photo</span>
            </button>
            {WALLPAPERS.map((item) => (
              <button key={item.id} type="button" className={styles.wallTile} onClick={() => { onPickWallpaper?.(item.id); onClose(); }} aria-pressed={currentWallpaper === item.id}>
                <span className={`${styles.wallPreview} ${wallStyles[item.id]} ${currentWallpaper === item.id ? styles.wallOn : ""}`}>
                  <i className={styles.wallBubbleIn} /><i className={styles.wallBubbleOut} />
                  {currentWallpaper === item.id && <b className={styles.wallTick} aria-hidden="true">✓</b>}
                </span>
                <span className={styles.wallName}>{item.name}</span>
              </button>
            ))}
          </div>
          <p className={styles.note}>You both see the same wallpaper. It switches with light and dark mode.</p>
        </div>
      )}
    </div>
  );
}

function highlight(text: string, q: string) {
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0 || !q) return text;
  const start = Math.max(0, at - 30);
  return (
    <>
      {start > 0 ? "…" : ""}{text.slice(start, at)}<mark>{text.slice(at, at + q.length)}</mark>{text.slice(at + q.length, at + q.length + 80)}
    </>
  );
}

function SearchView({ myId, partnerName, onJump }: { myId: string; partnerName: string; onJump: (id: string, createdAt: string) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults(null); return; }
    setBusy(true);
    const timer = window.setTimeout(() => {
      api<{ results: Found[] }>(`/api/chat/search?q=${encodeURIComponent(term)}`)
        .then((data) => setResults(data.results))
        .catch(() => setResults([]))
        .finally(() => setBusy(false));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  return (
    <div className={styles.body}>
      <input className={styles.search} placeholder="Search messages…" value={q} onChange={(event) => setQ(event.target.value)} autoFocus enterKeyHint="search" />
      {busy && <p className={styles.note}>Searching…</p>}
      {!busy && results && results.length === 0 && <p className={styles.note}>No messages found for “{q.trim()}”.</p>}
      {!busy && !results && <p className={styles.note}>Type at least 2 letters.</p>}
      <ul className={styles.results}>
        {results?.map((item) => (
          <li key={item.id}>
            <button type="button" className={styles.result} onClick={() => onJump(String(item.id), item.createdAt)}>
              <span className={styles.resultTop}>
                <strong>{String(item.senderId) === myId ? "You" : partnerName}</strong>
                <small>{dayLabel(item.createdAt)} · {clockTime(item.createdAt)}</small>
              </span>
              <span className={styles.resultText}>{highlight(item.text || "", q.trim())}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MediaView({ onOpen }: { onOpen: (url: string, kind: "image" | "video") => void }) {
  const [kind, setKind] = useState<"photos" | "voice">("photos");
  const [items, setItems] = useState<Found[] | null>(null);
  const [more, setMore] = useState(false);
  const loading = useRef(false);

  useEffect(() => {
    setItems(null);
    api<{ items: Found[]; hasMore: boolean }>(`/api/chat/media${kind === "voice" ? "?kind=voice" : ""}`)
      .then((data) => { setItems(data.items); setMore(data.hasMore); })
      .catch(() => setItems([]));
  }, [kind]);

  const loadMore = () => {
    if (!items?.length || loading.current) return;
    loading.current = true;
    const before = items[items.length - 1].createdAt;
    api<{ items: Found[]; hasMore: boolean }>(`/api/chat/media?before=${encodeURIComponent(before)}${kind === "voice" ? "&kind=voice" : ""}`)
      .then((data) => { setItems((prev) => [...(prev || []), ...data.items]); setMore(data.hasMore); })
      .catch(() => undefined)
      .finally(() => { loading.current = false; });
  };

  return (
    <div className={styles.body}>
      <div className={styles.tabs}>
        <button type="button" className={kind === "photos" ? styles.tabOn : ""} onClick={() => setKind("photos")}>Photos & videos</button>
        <button type="button" className={kind === "voice" ? styles.tabOn : ""} onClick={() => setKind("voice")}>Voice notes</button>
      </div>
      {!items && <p className={styles.note}>Loading…</p>}
      {items?.length === 0 && <p className={styles.note}>Nothing shared yet.</p>}
      {kind === "photos" ? (
        <div className={styles.grid}>
          {items?.map((item) => {
            const url = mediaUrl(item.mediaUrl || "");
            return (
              <button key={item.id} type="button" className={styles.cell} onClick={() => onOpen(url, item.type === "video" ? "video" : "image")}>
                {item.type === "video"
                  ? <><video src={url} muted playsInline preload="metadata" /><span className={styles.play}>▶</span></>
                  : <img src={thumbUrl(url, 384)} alt="" loading="lazy" decoding="async" onError={(event) => { if (event.currentTarget.src !== url) event.currentTarget.src = url; }} />}
              </button>
            );
          })}
        </div>
      ) : (
        <ul className={styles.voiceList}>
          {items?.map((item) => (
            <li key={item.id}>
              <small>{dayLabel(item.createdAt)} · {clockTime(item.createdAt)}</small>
              <VoicePlayer src={mediaUrl(item.mediaUrl || "")} mine={false} />
            </li>
          ))}
        </ul>
      )}
      {more && <button type="button" className={styles.more} onClick={loadMore}>Load more</button>}
    </div>
  );
}

type Scheduled = { id: string; text: string; sendAt: string };

function localInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function ScheduleView({ partnerName }: { partnerName: string }) {
  const [list, setList] = useState<Scheduled[] | null>(null);
  const [text, setText] = useState("");
  const [when, setWhen] = useState(() => {
    const next = new Date();
    next.setDate(next.getDate() + 1);
    next.setHours(0, 0, 0, 0); // midnight tonight
    return localInputValue(next);
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Scheduled[]>("/api/chat/scheduled").then(setList).catch(() => setList([]));
  }, []);

  const save = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const row = await api<Scheduled>("/api/chat/scheduled", {
        method: "POST",
        body: JSON.stringify({ text: text.trim(), sendAt: new Date(when).toISOString() }),
      });
      setList((prev) => [...(prev || []), row].sort((a, b) => +new Date(a.sendAt) - +new Date(b.sendAt)));
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not schedule it");
    } finally {
      setSaving(false);
    }
  };

  const cancel = (id: string) => {
    setList((prev) => (prev || []).filter((item) => item.id !== id));
    api(`/api/chat/scheduled/${id}`, { method: "DELETE" }).catch(() => undefined);
  };

  return (
    <div className={styles.body}>
      <div className={styles.form}>
        <textarea className={styles.field} rows={3} maxLength={4000} placeholder={`Write something for ${partnerName}…`} value={text} onChange={(event) => setText(event.target.value)} />
        <label className={styles.whenLabel}>
          Send on
          <input type="datetime-local" className={styles.field} value={when} min={localInputValue(new Date())} onChange={(event) => setWhen(event.target.value)} />
        </label>
        {error && <p className={styles.error}>{error}</p>}
        <button type="button" className={styles.primary} onClick={() => void save()} disabled={!text.trim() || saving}>
          {saving ? "Scheduling…" : "⏰ Schedule message"}
        </button>
      </div>
      <p className={styles.section}>Waiting to send {list ? `(${list.length})` : ""}</p>
      {list?.length === 0 && <p className={styles.note}>Nothing scheduled.</p>}
      <ul className={styles.results}>
        {list?.map((item) => (
          <li key={item.id} className={styles.scheduled}>
            <div>
              <small>{dayLabel(item.sendAt)} · {clockTime(item.sendAt)}</small>
              <p>{item.text}</p>
            </div>
            <button type="button" onClick={() => cancel(item.id)} aria-label="Cancel scheduled message">✕</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
