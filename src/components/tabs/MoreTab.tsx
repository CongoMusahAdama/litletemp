"use client";

import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import styles from "./MoreTab.module.css";
import Swal from "sweetalert2";
import { api, mediaUrl, setToken, shownName, thumbUrl, uploadFile } from "@/lib/api";
import { useSession } from "@/context/SessionContext";
import { useTheme } from "@/context/ThemeContext";
import { applyBubble, BUBBLES } from "@/lib/bubbles";
import { unlockDay } from "@/lib/rewards";
import { biometricsAvailable, biometricsEnabled, disableBiometrics, enableBiometrics } from "@/lib/appLock";
import { markUnlocked } from "../AppLock";
import GamesScreen from "../GamesScreen";
import FootballScreen from "../FootballScreen";

const menuItems = [
  {
    id: "play",
    label: "Play",
    sub: "Couple games",
    iconBg: "#FCE7F3",
    iconColor: "#DB2777",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="4" />
        <circle cx="8" cy="8" r="1.2" fill="currentColor" />
        <circle cx="16" cy="8" r="1.2" fill="currentColor" />
        <circle cx="12" cy="12" r="1.2" fill="currentColor" />
        <circle cx="8" cy="16" r="1.2" fill="currentColor" />
        <circle cx="16" cy="16" r="1.2" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: "football",
    label: "Match bets",
    sub: "Bet gifts & dares on the football",
    iconBg: "#DCFCE7",
    iconColor: "#16A34A",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9.5" />
        <polygon points="12 7.5 15.8 10.3 14.4 14.8 9.6 14.8 8.2 10.3" fill="currentColor" stroke="none" />
        <path d="M12 7.5V2.6M15.8 10.3l4.7-1.5M14.4 14.8l2.9 4M9.6 14.8l-2.9 4M8.2 10.3 3.5 8.8" />
      </svg>
    ),
  },
  {
    id: "favourites",
    label: "Favourites",
    sub: "Saved memories",
    iconBg: "#FCE7F3",
    iconColor: "#E91E63",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
      </svg>
    ),
  },
  {
    id: "notifications",
    label: "Notifications",
    sub: "All on",
    iconBg: "#FEE2E2",
    iconColor: "#EF4444",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
    ),
  },
  {
    id: "language",
    label: "Language",
    sub: "English",
    iconBg: "#DBEAFE",
    iconColor: "#3B82F6",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
    ),
  },
  {
    id: "privacy",
    label: "App lock",
    sub: "Change your PIN",
    iconBg: "#D1FAE5",
    iconColor: "#10B981",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
  },
  {
    id: "anniversary",
    label: "Anniversary",
    sub: "42 days to go",
    iconBg: "#EDE9FE",
    iconColor: "#8B5CF6",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
      </svg>
    ),
  },
  {
    id: "bubble",
    label: "Chat bubble",
    sub: "Yellow",
    iconBg: "#FCE7F3",
    iconColor: "#E91E63",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
  },
  {
    id: "theme",
    label: "Appearance",
    sub: "Light mode",
    iconBg: "#FCE7F3",
    iconColor: "#DB2777",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="5" />
        <line x1="12" y1="1" x2="12" y2="3" />
        <line x1="12" y1="21" x2="12" y2="23" />
        <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
        <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
        <line x1="1" y1="12" x2="3" y2="12" />
        <line x1="21" y1="12" x2="23" y2="12" />
        <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
        <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
      </svg>
    ),
  },
];

function anniversaryLabel(value: string) {
  if (!value) return "Pick a date";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const picked = new Date(`${value}T00:00:00`);
  const days = Math.round((picked.getTime() - today.getTime()) / 86400000);
  if (days > 0) return `${days} days to go`;
  if (days === 0) return "That's today";
  return `${Math.abs(days)} days together`;
}

export default function MoreTab() {
  const { user, partner, refresh, logout, couple } = useSession();
  const { theme, setTheme } = useTheme();
  const [panel, setPanel] = useState<string | null>(null);
  const [favourites, setFavourites] = useState<{ id: string; title: string; date: string }[]>([]);
  const [bucketItems, setBucketItems] = useState<{ id: string; title: string; completed: boolean }[]>([]);
  const [pin, setPin] = useState("");
  const [bioOn, setBioOn] = useState(false);
  const [bioOk, setBioOk] = useState(false);
  useEffect(() => {
    setBioOn(biometricsEnabled());
    biometricsAvailable().then(setBioOk).catch(() => setBioOk(false));
  }, []);
  const toggleBio = async () => {
    try {
      if (bioOn) {
        disableBiometrics();
        setBioOn(false);
      } else {
        await enableBiometrics({ id: String(user?.id || ""), name: user?.name || "me" });
        setBioOn(true);
      }
    } catch (error) {
      Swal.fire({ title: "Face ID not set up", text: error instanceof Error ? error.message : "Try again", icon: "error" });
    }
  };
  const turnOffLock = async () => {
    const result = await Swal.fire({
      title: "Turn off app lock?",
      text: "Enter your password to confirm.",
      input: "password",
      inputPlaceholder: "Your password",
      showCancelButton: true,
      confirmButtonText: "Turn off",
      confirmButtonColor: "#FF4081",
    });
    if (!result.isConfirmed || !result.value) return;
    try {
      await api("/api/me/pin", { method: "DELETE", body: JSON.stringify({ password: result.value }) });
      disableBiometrics();
      setBioOn(false);
      await refresh();
      setPanel(null);
    } catch (error) {
      Swal.fire({ title: "Could not turn it off", text: error instanceof Error ? error.message : "Try again", icon: "error" });
    }
  };
  const [passwordDraft, setPasswordDraft] = useState("");
  const [bucketDraft, setBucketDraft] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [anniversary, setAnniversary] = useState("");
  const fallbackAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(user?.name || "Us")}&background=FBBF24&color=1a1a1a&size=200&bold=true`;
  const [avatarSrc, setAvatarSrc] = useState(fallbackAvatar);
  const [viewAvatar, setViewAvatar] = useState(false);
  const [name, setName] = useState(user?.name || "");
  const [username, setUsername] = useState(user?.username ? `@${user.username}` : "");
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState(user?.name || "");
  const [editUsername, setEditUsername] = useState(user?.username ? `@${user.username}` : "");
  const [stats, setStats] = useState({ memories: 0, bucket: 0, daysToGo: null as number | null });
  const [selectedBubble, setSelectedBubble] = useState<string>(
    user?.bubbleColor || (typeof window !== "undefined" ? localStorage.getItem("lt_bubble") : "") || "#FF4081"
  );
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!user) return;
    setName(user.name || user.username);
    setUsername(user.username && user.username !== user.name ? user.name : "");
    setEditName(user.name);
    setEditUsername(user.username ? `@${user.username}` : "");
    setAvatarSrc(user.avatarUrl ? mediaUrl(user.avatarUrl) : `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name)}&background=FBBF24&color=1a1a1a&size=200&bold=true`);
    if (user.bubbleColor) setSelectedBubble(user.bubbleColor);
  }, [user]);

  useEffect(() => {
    api<typeof stats>("/api/me/stats").then(setStats).catch(() => undefined);
  }, []);

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploaded = await uploadFile(file);
      setAvatarSrc(mediaUrl(uploaded.url));
      await api("/api/me", { method: "PATCH", body: JSON.stringify({ avatarUrl: uploaded.url }) });
      await refresh();
    } catch {
      setAvatarSrc(URL.createObjectURL(file));
    }
  };

  const openPanel = (id: string) => {
    setPanel(id);
    if (id === "favourites") {
      api<{ id: string; title: string; date: string }[]>("/api/journal?favorite=true")
        .then(setFavourites)
        .catch(() => setFavourites([]));
    }
    if (id === "bucket") {
      api<{ id: string; title: string; completed: boolean }[]>("/api/bucket")
        .then(setBucketItems)
        .catch(() => setBucketItems([]));
    }
    if (id === "anniversary" && couple?.anniversary) {
      setAnniversary(String(couple.anniversary).slice(0, 10));
    }
  };

  const saveSetting = async (body: Record<string, unknown>, path = "/api/me") => {
    await api(path, { method: "PATCH", body: JSON.stringify(body) });
    await refresh();
    if (path === "/api/me/couple") {
      const next = await api<typeof stats>("/api/me/stats");
      setStats(next);
    }
  };

  const saveProfile = async () => {
    try {
      await api("/api/me", {
        method: "PATCH",
        body: JSON.stringify({ name: editName, username: editUsername }),
      });
      setName(editName);
      setUsername(editUsername.startsWith("@") || !editUsername ? editUsername : `@${editUsername}`);
      await refresh();
      setIsEditing(false);
    } catch (error) {
      Swal.fire({ title: "Could not save", text: error instanceof Error ? error.message : "Try again", icon: "error" });
    }
  };

  const handleLogout = () => {
    Swal.fire({
      title: "Logging Out?",
      text: "Please tell your partner why you are logging out before you go:",
      input: "text",
      inputPlaceholder: "e.g., Going to sleep, Phone dying...",
      icon: "question",
      showCancelButton: true,
      confirmButtonColor: "#FF4081",
      confirmButtonText: "Confirm Logout",
      cancelButtonColor: "#1a1a1a",
      background: "#fff",
      color: "#1a1a1a",
      inputValidator: (value) => {
        if (!value) {
          return "You need to provide a reason for your partner!";
        }
      }
    }).then(async (result) => {
      if (result.isConfirmed) {
        await api("/api/me/logout", { method: "POST", body: JSON.stringify({ reason: result.value }) });
        await Swal.fire({
          title: "Notified",
          text: "Your partner has been notified.",
          icon: "success",
          timer: 1500,
          showConfirmButton: false
        });
        logout();
        window.location.reload();
      }
    });
  };

  if (isEditing) {
    return (
      <div className={styles.tab}>
        <div className={styles.editHeader}>
          <button className={styles.headerIconBtn} onClick={() => setIsEditing(false)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <h1 className={styles.pageTitle}>Edit Profile</h1>
          <button className={styles.saveBtn} onClick={saveProfile}>Save</button>
        </div>
        <div className={styles.editContent}>
          <div className={styles.editAvatarArea}>
            <img src={avatarSrc} alt="avatar" className={styles.editAvatar} />
            <button className={styles.changePhotoBtn} onClick={() => fileRef.current?.click()}>
              Change Photo
            </button>
            <input type="file" accept="image/*" ref={fileRef} onChange={handleAvatarChange} style={{ display: "none" }} />
          </div>
          <div className={styles.editForm}>
            <div className={styles.editField}>
              <label>Name</label>
              <input type="text" value={editName} onChange={e => setEditName(e.target.value)} />
            </div>
            <div className={styles.editField}>
              <label>Username</label>
              <input type="text" value={editUsername} onChange={e => setEditUsername(e.target.value)} />
            </div>
            <div className={styles.editField}>
              <label>New password</label>
              <input type="password" value={passwordDraft} placeholder="At least 4 characters" onChange={(e) => setPasswordDraft(e.target.value)} />
            </div>
            <button className={styles.editProfileBtn} onClick={async () => {
              if (passwordDraft.trim().length < 4) return;
              const saved = await api<{ token?: string }>("/api/auth/set-password", { method: "POST", body: JSON.stringify({ password: passwordDraft.trim() }) });
              if (saved.token) setToken(saved.token);
              setPasswordDraft("");
              await refresh();
            }}>Save password</button>
          </div>
        </div>
      </div>
    );
  }

  if (panel === "play") {
    return <GamesScreen onBack={() => setPanel(null)} />;
  }

  if (panel === "football") {
    return <FootballScreen onBack={() => setPanel(null)} />;
  }

  if (panel) {
    const title = menuItems.find((item) => item.id === panel)?.label || "Bucket list";
    return (
      <div className={styles.tab}>
        <div className={styles.editHeader}>
          <button className={styles.headerIconBtn} onClick={() => setPanel(null)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <h1 className={styles.pageTitle}>{title}</h1>
          <span style={{ width: 36 }} />
        </div>
        <div className={styles.editContent}>
          {panel === "favourites" && (
            <div className={styles.editForm}>
              <div className={styles.editField}>
                <label>Save a memory</label>
                <input value={memoryDraft} placeholder="A moment you want to keep" onChange={(e) => setMemoryDraft(e.target.value)} />
              </div>
              <button className={styles.editProfileBtn} onClick={async () => {
                const title = memoryDraft.trim();
                if (!title) return;
                const saved = await api<{ id: string; title: string; date: string }>("/api/journal", {
                  method: "POST",
                  body: JSON.stringify({ title, text: "", favorite: true }),
                });
                setFavourites((prev) => [{ id: String(saved.id), title: saved.title, date: saved.date }, ...prev]);
                setMemoryDraft("");
              }}>Add memory</button>
              {favourites.length === 0
                ? <p className={styles.footer}>No saved memories yet. Add one here, or heart a journal entry.</p>
                : favourites.map((entry) => (
                  <div key={entry.id} className={styles.editField}><label>{entry.date}</label><p>{entry.title}</p></div>
                ))}
            </div>
          )}
          {panel === "bucket" && (
            <div className={styles.editForm}>
              <div className={styles.editField}>
                <label>Add to the bucket list</label>
                <input value={bucketDraft} placeholder="Something you want to do together" onChange={(e) => setBucketDraft(e.target.value)} />
              </div>
              <button className={styles.editProfileBtn} onClick={async () => {
                const title = bucketDraft.trim();
                if (!title) return;
                const item = await api<{ id: string; title: string; completed: boolean }>("/api/bucket", {
                  method: "POST",
                  body: JSON.stringify({ title }),
                });
                setBucketItems((prev) => [{ ...item, id: String(item.id) }, ...prev]);
                setBucketDraft("");
                const next = await api<typeof stats>("/api/me/stats");
                setStats(next);
              }}>Add</button>
              {bucketItems.length === 0
                ? <p className={styles.footer}>Your bucket list is empty.</p>
                : bucketItems.map((item) => (
                  <button key={item.id} className={styles.menuRow} onClick={async () => {
                    const saved = await api<{ id: string; title: string; completed: boolean }>(`/api/bucket/${item.id}`, {
                      method: "PATCH",
                      body: JSON.stringify({ completed: !item.completed }),
                    });
                    setBucketItems((prev) => prev.map((row) => row.id === String(saved.id) ? { ...saved, id: String(saved.id) } : row));
                  }}>
                    <span className={styles.menuLabel}>{item.completed ? "Done" : "Open"} · {item.title}</span>
                  </button>
                ))}
            </div>
          )}
          {panel === "notifications" && (
            <div className={styles.editForm}>
              <button className={styles.editProfileBtn} onClick={() => saveSetting({ notifications: !(user?.notifications !== false) }).then(() => setPanel(null))}>
                {user?.notifications === false ? "Turn notifications on" : "Turn notifications off"}
              </button>
            </div>
          )}
          {panel === "language" && (
            <div className={styles.editForm}>
              {["English", "French", "Spanish", "Twi"].map((language) => (
                <button key={language} className={styles.menuRow} onClick={() => saveSetting({ language }).then(() => setPanel(null))}>
                  <span className={styles.menuLabel}>{language}</span>
                  {user?.language === language && <span>✓</span>}
                </button>
              ))}
            </div>
          )}
          {panel === "privacy" && (
            <div className={styles.editForm}>
              <p className={styles.lockNote}>
                {user?.hasPin
                  ? "🔒 App lock is on. The app asks for your PIN when it opens and after 30 seconds away."
                  : "Set a PIN to lock the app. It asks for it when it opens and after 30 seconds away."}
              </p>
              {user?.hasPin && bioOk && (
                <button type="button" className={styles.lockToggle} onClick={() => void toggleBio()} aria-pressed={bioOn}>
                  <span>Unlock with Face ID / fingerprint</span>
                  <span className={`${styles.switch} ${bioOn ? styles.switchOn : ""}`} aria-hidden="true"><i /></span>
                </button>
              )}
              <div className={styles.editField}>
                <label>{user?.hasPin ? "Change PIN" : "New PIN"}</label>
                <input type="password" inputMode="numeric" maxLength={6} value={pin} placeholder="4 to 6 digits" onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
              </div>
              <button
                className={styles.editProfileBtn}
                onClick={() => {
                  // Setting a PIN shouldn't lock you out of the screen you're on.
                  markUnlocked();
                  saveSetting({ pin })
                    .then(() => { setPin(""); setPanel(null); })
                    .catch((error) => Swal.fire({ title: "Could not save PIN", text: error instanceof Error ? error.message : "Try again", icon: "error" }));
                }}
              >
                Save PIN
              </button>
              {user?.hasPin && (
                <button type="button" className={styles.lockOff} onClick={() => void turnOffLock()}>Turn off app lock</button>
              )}
            </div>
          )}
          {panel === "anniversary" && (
            <div className={styles.dayScreen}>
              <div className={styles.dayHero}>
                <span className={styles.dayHeart}>♥</span>
                <p className={styles.dayCount}>{anniversaryLabel(anniversary)}</p>
                <p className={styles.dayHint}>The day that belongs to just the two of you.</p>
              </div>
              <label className={styles.dayField}>
                <span>Our day</span>
                <input type="date" value={anniversary} onChange={(e) => setAnniversary(e.target.value)} />
              </label>
              <button
                className={styles.daySave}
                disabled={!anniversary}
                onClick={() => saveSetting({ anniversary }, "/api/me/couple").then(() => setPanel(null))}
              >
                Save our day
              </button>
            </div>
          )}
          {panel === "bubble" && (
            <div className={styles.bubbleGrid}>
              {BUBBLES.map((item) => {
                const selected = selectedBubble.toLowerCase() === item.color.toLowerCase();
                const needs = unlockDay("bubble", item.color);
                const locked = needs > Math.max(couple?.bestStreak || 0, couple?.currentStreak || 0);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.bubbleDot} ${selected ? styles.bubbleOn : ""} ${locked ? styles.bubbleLocked : ""}`}
                    style={{ background: item.color }}
                    aria-label={locked ? `${item.id}, unlocks at a ${needs}-day streak` : item.id}
                    onClick={() => {
                      if (locked) {
                        Swal.fire({
                          title: `🔒 ${needs}-day streak`,
                          text: `Keep your streak going for ${needs} days to unlock this colour.`,
                          confirmButtonColor: "#FF4081",
                        });
                        return;
                      }
                      setSelectedBubble(item.color);
                      applyBubble(item.color);
                      saveSetting({ bubbleColor: item.color }).catch(() => undefined);
                    }}
                  >
                    {selected && <span style={{ color: item.ink }}>✓</span>}
                    {locked && <span className={styles.bubbleLock}>🔒<small>{needs}d</small></span>}
                  </button>
                );
              })}
            </div>
          )}
          {panel === "theme" && (
            <div className={styles.editForm}>
              {(["light", "dark"] as const).map((mode) => (
                <button key={mode} className={styles.menuRow} onClick={() => { setTheme(mode); saveSetting({ theme: mode }).then(() => setPanel(null)); }}>
                  <span className={styles.menuLabel}>{mode === "light" ? "Light mode" : "Dark mode"}</span>
                  {theme === mode && <span>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const subs: Record<string, string> = {
    favourites: "Saved memories",
    notifications: user?.notifications === false ? "Off" : "All on",
    language: user?.language || "English",
    privacy: user?.hasPin ? (bioOn ? "Locked · Face ID on" : "App lock on") : "Lock the app with a PIN",
    anniversary: stats.daysToGo == null ? "Set your date" : `${stats.daysToGo} days to go`,
    theme: theme === "dark" ? "Dark mode" : "Light mode",
    bubble: "Your message color",
  };

  return (
    <div className={styles.tab}>
      {/* Header */}
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>My Profile</h1>
        <button className={styles.headerIconBtn} onClick={() => openPanel("theme")} aria-label="Appearance">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      </div>

      <div className={styles.scrollArea}>
        {/* Profile card */}
        <div className={styles.pcard}>
          <div className={styles.pcardTop}>
            <span className={styles.pcardKicker}>Your<br />profile</span>
            <div className={styles.heroAvatarWrap}>
              <button type="button" className={styles.heroAvatarBtn} onClick={() => setViewAvatar(true)} aria-label="View your profile picture">
                <img
                  src={avatarSrc}
                  alt="avatar"
                  className={styles.heroAvatar}
                  onError={() => setAvatarSrc(fallbackAvatar)}
                />
              </button>
              <button className={styles.cameraBtn} onClick={() => fileRef.current?.click()} aria-label="Change profile picture">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
              </button>
            </div>
            <span className={styles.pcardStat}>
              <strong>🔥 {couple?.currentStreak ?? 0}</strong>
              <small>Day streak</small>
            </span>
          </div>
          <input type="file" accept="image/*" ref={fileRef} onChange={handleAvatarChange} style={{ display: "none" }} />
          {viewAvatar && createPortal(
            <div className={styles.avatarViewer} onClick={() => setViewAvatar(false)}>
              <div className={styles.avatarViewerTop} onClick={(event) => event.stopPropagation()}>
                <button type="button" className={styles.avatarViewerBtn} onClick={() => setViewAvatar(false)} aria-label="Close">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                </button>
                <span>{name}</span>
                <button type="button" className={styles.avatarViewerBtn} onClick={() => { setViewAvatar(false); fileRef.current?.click(); }} aria-label="Change profile picture">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
                </button>
              </div>
              <img src={avatarSrc} alt="Your profile picture" className={styles.avatarViewerImg} onClick={(event) => event.stopPropagation()} />
            </div>,
            document.body,
          )}
          <button type="button" className={styles.pcardName} onClick={() => setIsEditing(true)} aria-label="Edit profile">
            <h2>{name}</h2>
            <p>{username}{partner ? ` · with ${shownName(partner, "your person")}` : ""}</p>
          </button>
          <div className={styles.pcardFoot}>
            <span>Notifications</span>
            <button
              type="button"
              className={`${styles.pswitch} ${user?.notifications !== false ? styles.pswitchOn : ""}`}
              aria-pressed={user?.notifications !== false}
              aria-label="Notifications"
              onClick={() => { saveSetting({ notifications: !(user?.notifications !== false) }).catch(() => undefined); }}
            >
              <i />
            </button>
          </div>
        </div>

        {/* Two cards: our space + your person */}
        <div className={styles.pduo}>
          <div className={styles.pspace}>
            <button type="button" className={styles.pspaceTop} onClick={() => openPanel("play")}>
              <span>
                <strong>Play together</strong>
                <small>Games for the two of you</small>
              </span>
              <i className={styles.pplus} aria-hidden="true">+</i>
            </button>
            <div className={styles.pchips}>
              <button type="button" onClick={() => openPanel("favourites")}><b>{stats.memories}</b><small>Memories</small></button>
              <button type="button" onClick={() => openPanel("bucket")}><b>{stats.bucket}</b><small>Bucket list</small></button>
            </div>
            <button type="button" className={styles.pdays} onClick={() => openPanel("anniversary")}>
              💞 {stats.daysToGo === null || stats.daysToGo === undefined ? "Set our day" : stats.daysToGo === 0 ? "It's our day!" : `${stats.daysToGo} days to our day`}
            </button>
          </div>
          <div className={styles.pperson}>
            <span className={styles.ppersonTitle}>Your person</span>
            {partner ? (
              <>
                <img
                  className={styles.ppersonAvatar}
                  src={partner.avatarUrl ? thumbUrl(mediaUrl(partner.avatarUrl), 256) : `https://ui-avatars.com/api/?name=${encodeURIComponent(shownName(partner, "Us"))}&background=FF4081&color=fff&size=160&bold=true`}
                  alt=""
                />
                <strong>{shownName(partner, "Your person")}</strong>
                <small>{partner.favoriteTeam?.name ? `⚽ ${partner.favoriteTeam.name}` : "Paired with you 💞"}</small>
              </>
            ) : (
              <small>Waiting for your partner to join</small>
            )}
          </div>
        </div>

        {/* Menu */}
        <div className={styles.menuCard}>
          {menuItems.map((item, i) => (
            <button
              key={item.id}
              className={styles.menuRow}
              style={{ borderBottom: i < menuItems.length - 1 ? "1px solid #f3f4f6" : "none" }}
              onClick={() => openPanel(item.id)}
            >
              <div className={styles.menuIconBox} style={{ background: item.iconBg }}>
                <span style={{ color: item.iconColor, width: 20, height: 20, display: "flex" }}>
                  {item.icon}
                </span>
              </div>
              <div className={styles.menuText}>
                <span className={styles.menuLabel}>{item.label}</span>
                <span className={styles.menuSub}>{subs[item.id] || item.sub}</span>
              </div>
              <svg className={styles.chevron} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          ))}
        </div>

        {/* Logout */}
        <button className={styles.logoutBtn} onClick={handleLogout}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          Log out
        </button>

        <p className={styles.footer}>Made with love, just for us</p>
        <div style={{ height: 100 }} />
      </div>
    </div>
  );
}
