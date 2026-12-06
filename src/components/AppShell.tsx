"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { pulse, scopedSocket } from "@/lib/socket";
import BottomNav from "./BottomNav";
import ChatsTab from "./tabs/ChatsTab";
import JournalTab from "./tabs/JournalTab";
import MoodTab from "./tabs/MoodTab";
import MoreTab from "./tabs/MoreTab";
import ChatView from "./ChatView";
import styles from "./AppShell.module.css";
import { useSession } from "@/context/SessionContext";
import { api, PublicUser } from "@/lib/api";
import { applyBubble } from "@/lib/bubbles";
import { playMessageNote } from "@/lib/note";
import HomeBadge from "./HomeBadge";
import { MoodPopup, PairingBoard, PasswordSetup } from "./CoupleOverlays";
import HeartBurst from "./HeartBurst";
import WhatsNew from "./WhatsNew";
import AppLock from "./AppLock";

export type Tab = "chats" | "journal" | "mood" | "more" | "action";

export default function AppShell() {
  const { user, couple, partner, refresh, markJoined } = useSession();
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const [activeTab, setActiveTab] = useState<Tab>("chats");
  const [chatOpen, setChatOpen] = useState(true); // open chat immediately
  const [triggerEntry, setTriggerEntry] = useState(0);
  const [covered, setCovered] = useState(false);
  const [nudge, setNudge] = useState<{ name: string; emoji: string; at: number } | null>(null);
  const clearNudge = useCallback(() => setNudge(null), []);
  // Unread messages for the number on the Chats tab.
  const [unread, setUnread] = useState(0);
  const loadUnread = useCallback(() => {
    api<{ unread: number }>("/api/chat/summary").then((summary) => setUnread(summary.unread || 0)).catch(() => undefined);
  }, []);

  // Closing the chat (it marks messages read) or coming back to the app refreshes the count.
  useEffect(() => {
    if (!user?.id || chatOpen) return;
    loadUnread();
    const onVisible = () => { if (document.visibilityState === "visible") loadUnread(); };
    document.addEventListener("visibilitychange", onVisible);
    const socket = scopedSocket();
    socket.on("message:new", loadUnread);
    socket.on("messages:read", loadUnread);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      socket.disconnect();
    };
  }, [user?.id, chatOpen, loadUnread]);

  // "I'm here" check-in, so your partner sees you online (works without Ably).
  // Going to the background marks you away straight away.
  useEffect(() => {
    if (!user?.id) return;
    const beat = () => { if (document.visibilityState === "visible") pulse().catch(() => undefined); };
    const onVisibility = () => {
      if (document.visibilityState === "visible") beat();
      else pulse({ away: true }).catch(() => undefined);
    };
    beat();
    const timer = window.setInterval(beat, 25 * 1000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [user?.id]);

  // Keyboard-aware height: on phones 100dvh ignores the on-screen keyboard, so
  // size the app to the visible area. The message bar then sits right on top of
  // the keyboard and the wallpaper fills everything above it, with no gap.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let frame = 0;
    // A text field has focus = the on-screen keyboard is up. (Comparing heights
    // is unreliable: in the iPhone home-screen app both heights shrink together.)
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      if (el.tagName === "TEXTAREA" || el.isContentEditable) return true;
      return el.tagName === "INPUT" && !["button", "checkbox", "radio", "range", "file", "submit", "color"].includes((el as HTMLInputElement).type);
    };
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const keyboardOpen = typing() || window.innerHeight - vv.height > 120;
        root.style.setProperty("--app-height", `${Math.round(vv.height)}px`);
        root.style.setProperty("--app-top", `${Math.round(vv.offsetTop)}px`);
        root.dataset.keyboard = keyboardOpen ? "open" : "closed";
      });
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      root.style.removeProperty("--app-height");
      root.style.removeProperty("--app-top");
      delete root.dataset.keyboard;
    };
  }, []);

  useEffect(() => {
    const saved = user?.bubbleColor || localStorage.getItem("lt_bubble") || "";
    applyBubble(saved);
  }, [user?.bubbleColor]);

  useEffect(() => {
    if (!user?.id) return;
    const socket = scopedSocket();
    const pull = () => { refreshRef.current().catch(() => undefined); };
    socket.on("connect", pull);
    socket.on("partner:updated", pull);
    socket.on("nudge", (payload: { name: string; emoji: string; at: number }) => setNudge(payload));
    // A call can come in on any tab; the call screen lives in the chat, so open it.
    // The caller keeps re-sending the ring, so the chat picks it up a moment later.
    socket.on("call:signal", (payload: { kind?: string }) => {
      if (payload?.kind !== "offer") return;
      setActiveTab("chats");
      setChatOpen(true);
    });
    socket.on("partner:joined", (payload: { partner?: PublicUser }) => {
      if (payload?.partner) markJoined(payload.partner);
      pull();
    });
    return () => { socket.disconnect(); };
  }, [user?.id, markJoined]);

  useEffect(() => {
    const onNote = (event: MessageEvent) => {
      if (event.data?.type === "message-note") playMessageNote();
    };
    navigator.serviceWorker?.addEventListener("message", onNote);
    return () => navigator.serviceWorker?.removeEventListener("message", onNote);
  }, []);

  useEffect(() => {
    const sync = () => setCovered(document.visibilityState !== "visible");
    const hide = () => setCovered(true);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", hide);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pagehide", hide);
    };
  }, []);

  const handleTabChange = (tab: Tab) => {
    if (tab === "action") {
      setActiveTab("journal");
      setTriggerEntry(Date.now());
      return;
    }
    setActiveTab(tab);
    // When switching away and back to chats, reopen chat directly
    if (tab === "chats") setChatOpen(true);
  };

  return (
    <div className={styles.shell}>
      <main className={`${styles.main} ${!chatOpen ? styles.mainWithNav : ""}`}>
        {activeTab === "chats" && !chatOpen && (
          <ChatsTab onOpenChat={() => setChatOpen(true)} />
        )}
        {activeTab === "chats" && chatOpen && (
          <ChatView onBack={() => setChatOpen(false)} />
        )}
        {activeTab === "journal" && <JournalTab triggerNewEntry={triggerEntry} />}
        {activeTab === "mood" && <MoodTab />}
        {activeTab === "more" && <MoreTab />}
      </main>

      {/* Bottom nav hidden inside full-screen chat */}
      {!chatOpen && (
        <BottomNav active={activeTab} onChange={handleTabChange} unread={unread} />
      )}
      <HomeBadge />
      {couple?.status === "pending" && couple.gatePassword && !partner && <PairingBoard />}
      {(couple?.status === "active" || partner) && user && !user.hasPassword && <PasswordSetup />}
      {user?.hasPassword && user.mustChangePassword && <PasswordSetup reason="reset" />}
      {couple?.status === "active" && user?.hasPassword && !user.mustChangePassword && <MoodPopup />}
      {nudge && <HeartBurst key={nudge.at} name={nudge.name} emoji={nudge.emoji} onDone={clearNudge} />}
      {user?.hasPassword && !user.mustChangePassword && <WhatsNew />}
      {covered && <div className={styles.privacyCover}>Little Temptation</div>}
      {user?.hasPin && <AppLock name={user.name} pinLength={user.pinLength} />}
    </div>
  );
}
