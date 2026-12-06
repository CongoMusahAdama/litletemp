"use client";

import { useEffect, useRef, useState } from "react";
import type { ScopedSocket } from "@/lib/socket";
import { playConnectBeep, playEndBeep, startRingback, startRingtone } from "@/lib/callSounds";
import { api } from "@/lib/api";

export type CallKind = "voice" | "video";
export type CallPhase = "idle" | "calling" | "incoming" | "connected";

type Signal = {
  kind?: string;
  callId?: string;
  callType?: CallKind;
  data?: RTCSessionDescriptionInit | RTCIceCandidateInit;
};

// Ask for the phone's full camera quality; the browser scales down if it can't.
const VIDEO_QUALITY: MediaTrackConstraints = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30, max: 30 },
};
const AUDIO_QUALITY: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const VIDEO_BITRATE = 2_500_000;

const FALLBACK_ICE: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];
// The caller re-sends the offer while ringing, so a partner who opens the app
// (or the chat) mid-ring still gets the call. Unanswered calls end after a while.
const RING_RESEND_MS = 3000;
const RING_TIMEOUT_MS = 45000;
// The callee drops an incoming call if the caller has stopped ringing.
const INCOMING_STALE_MS = 12000;
// How long a dropped connection may try to recover before the call ends.
const RECONNECT_GRACE_MS = 10000;
// Max wait for ICE candidates to be bundled into the offer / answer.
const GATHER_MS = 2500;

// STUN plus the TURN relay from the server (needed on mobile data).
let iceCache: { servers: RTCIceServer[]; at: number } | null = null;
async function iceServers(): Promise<RTCIceServer[]> {
  if (iceCache && Date.now() - iceCache.at < 5 * 60 * 1000) return iceCache.servers;
  try {
    const data = await api<{ iceServers: RTCIceServer[] }>("/api/realtime/ice");
    if (data.iceServers?.length) {
      iceCache = { servers: data.iceServers, at: Date.now() };
      return data.iceServers;
    }
  } catch {
    // Fall back to STUN only.
  }
  return FALLBACK_ICE;
}

// Wait until the browser has gathered its network candidates (or a short timeout),
// so the offer/answer carries them and the call doesn't depend on every small
// ICE message arriving.
function waitForGathering(pc: RTCPeerConnection) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const check = () => { if (pc.iceGatheringState === "complete") done(); };
    const timer = window.setTimeout(() => done(), GATHER_MS);
    function done() {
      pc.removeEventListener("icegatheringstatechange", check);
      window.clearTimeout(timer);
      resolve();
    }
    pc.addEventListener("icegatheringstatechange", check);
  });
}

const newCallId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export type CallLog = { kind: CallKind; outcome: "missed" | "declined" | "ended"; seconds: number };

export function useCoupleCall(socket: ScopedSocket | null, onEnded?: (log: CallLog) => void) {
  const [phase, setPhase] = useState<CallPhase>("idle");
  // Call history: only the caller records it, once the ring actually went out.
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const callerRef = useRef(false);
  const ringSentRef = useRef(false);
  const connectedAtRef = useRef(0);
  const [callType, setCallType] = useState<CallKind>("voice");
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [speakerOn, setSpeakerOn] = useState(true);
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState("");

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const remoteRef = useRef<MediaStream | null>(null);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const pendingOffer = useRef<RTCSessionDescriptionInit | null>(null);
  const phaseRef = useRef<CallPhase>("idle");
  const typeRef = useRef<CallKind>("voice");
  const facingRef = useRef<"user" | "environment">("user");
  const socketRef = useRef(socket);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const callIdRef = useRef("");
  const ringTimers = useRef<number[]>([]);
  const lastOfferAt = useRef(0);
  const dropTimer = useRef<number | null>(null);

  phaseRef.current = phase;
  typeRef.current = callType;
  socketRef.current = socket;

  const signal = (kind: string, data?: RTCSessionDescriptionInit | RTCIceCandidateInit, type?: CallKind, callId?: string) => {
    socketRef.current?.emit("call:signal", { kind, callId: callId ?? callIdRef.current, callType: type || typeRef.current, data });
  };

  const stopRinging = () => {
    ringTimers.current.forEach((id) => { window.clearInterval(id); window.clearTimeout(id); });
    ringTimers.current = [];
  };

  const clearDropTimer = () => {
    if (dropTimer.current) window.clearTimeout(dropTimer.current);
    dropTimer.current = null;
  };

  const attachRemote = () => {
    const stream = remoteRef.current;
    if (!stream) return;
    const node = typeRef.current === "video" ? remoteVideoRef.current : remoteAudioRef.current;
    if (!node) return;
    if (node.srcObject !== stream) node.srcObject = stream;
    void node.play().catch(() => undefined);
  };

  const attachLocal = () => {
    const stream = localRef.current;
    if (!stream || typeRef.current !== "video" || !localVideoRef.current) return;
    localVideoRef.current.srcObject = stream;
    void localVideoRef.current.play().catch(() => undefined);
  };

  const teardown = () => {
    stopRinging();
    clearDropTimer();
    pcRef.current?.close();
    pcRef.current = null;
    localRef.current?.getTracks().forEach((track) => track.stop());
    localRef.current = null;
    remoteRef.current = null;
    pendingIce.current = [];
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
  };

  const release = (reason?: "declined") => {
    if (callerRef.current && ringSentRef.current) {
      const connectedAt = connectedAtRef.current;
      onEndedRef.current?.({
        kind: typeRef.current,
        outcome: connectedAt ? "ended" : reason === "declined" ? "declined" : "missed",
        seconds: connectedAt ? Math.round((Date.now() - connectedAt) / 1000) : 0,
      });
    }
    callerRef.current = false;
    ringSentRef.current = false;
    connectedAtRef.current = 0;
    teardown();
    pendingOffer.current = null;
    setMuted(false);
    setCameraOn(true);
    setSpeakerOn(true);
    cameraOnRef.current = true;
    setFacing("user");
    facingRef.current = "user";
    setSeconds(0);
    callIdRef.current = "";
    setPhase("idle");
  };

  // End the call on both sides and tell this person why.
  const endWith = (message: string) => {
    signal("hangup");
    release();
    setNotice(message);
  };

  const makePc = async () => {
    const pc = new RTCPeerConnection({ iceServers: await iceServers() });
    pc.onicecandidate = (event) => {
      if (event.candidate) signal("ice", event.candidate.toJSON());
    };
    pc.ontrack = (event) => {
      remoteRef.current = event.streams[0] || new MediaStream([event.track]);
      attachRemote();
    };
    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      if (pc.connectionState === "connected") {
        clearDropTimer();
        setNotice("");
        setPhase("connected");
      }
      if (pc.connectionState === "disconnected") {
        // Networks blip (lift, switching Wi-Fi); give it a moment to come back.
        setNotice("Reconnecting…");
        clearDropTimer();
        dropTimer.current = window.setTimeout(() => {
          if (pcRef.current === pc && pc.connectionState !== "connected") endWith("The call dropped");
        }, RECONNECT_GRACE_MS);
      }
      if (pc.connectionState === "failed") {
        endWith("The call could not connect. Check your internet and try again");
      }
    };
    pcRef.current = pc;
    return pc;
  };

  const flushIce = async () => {
    const pc = pcRef.current;
    if (!pc?.remoteDescription) return;
    const queued = pendingIce.current.splice(0);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // A late candidate can arrive after the call has moved on.
      }
    }
  };

  const grabMedia = async (type: CallKind) => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: AUDIO_QUALITY,
      video: type === "video" ? { ...VIDEO_QUALITY, facingMode: facingRef.current } : false,
    });
    stream.getVideoTracks().forEach((track) => { track.contentHint = "motion"; });
    localRef.current = stream;
    attachLocal();
    return stream;
  };

  // Let video use a higher bitrate than the browser's cautious default.
  const tuneSenders = async (pc: RTCPeerConnection) => {
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== "video") continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings?.length) params.encodings = [{}];
        params.encodings[0].maxBitrate = VIDEO_BITRATE;
        params.encodings[0].maxFramerate = 30;
        await sender.setParameters(params);
      } catch {
        // Some browsers refuse custom parameters; the call still works.
      }
    }
  };

  const addTracks = async (pc: RTCPeerConnection, stream: MediaStream) => {
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    await tuneSenders(pc);
  };

  const start = async (type: CallKind) => {
    if (phaseRef.current !== "idle") return;
    setNotice("");
    setCallType(type);
    typeRef.current = type;
    setPhase("calling");
    callerRef.current = true;
    ringSentRef.current = false;
    connectedAtRef.current = 0;
    const callId = newCallId();
    callIdRef.current = callId;
    try {
      const stream = await grabMedia(type);
      const pc = await makePc();
      await addTracks(pc, stream);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForGathering(pc);
      if (callIdRef.current !== callId || pcRef.current !== pc) return; // hung up meanwhile
      const local = pc.localDescription || offer;
      const sendOffer = () => signal("offer", { type: local.type, sdp: local.sdp }, type, callId);
      sendOffer();
      ringSentRef.current = true;
      api("/api/realtime/ring", { method: "POST", body: JSON.stringify({ callType: type }) }).catch(() => undefined);
      ringTimers.current.push(window.setInterval(() => {
        if (phaseRef.current === "calling" && callIdRef.current === callId) sendOffer();
      }, RING_RESEND_MS));
      ringTimers.current.push(window.setTimeout(() => {
        if (phaseRef.current === "calling" && callIdRef.current === callId) endWith("No answer");
      }, RING_TIMEOUT_MS));
    } catch {
      release();
      setNotice(type === "video" ? "Allow the camera and microphone, then try the video call again" : "Allow the microphone, then try the call again");
    }
  };

  const accept = async () => {
    const offer = pendingOffer.current;
    if (!offer || phaseRef.current !== "incoming") return;
    const type = typeRef.current;
    stopRinging();
    try {
      const stream = await grabMedia(type);
      const pc = await makePc();
      await addTracks(pc, stream);
      setPhase("connected");
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      await pc.setRemoteDescription(offer);
      await flushIce();
      attachRemote();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForGathering(pc);
      const local = pc.localDescription || answer;
      signal("answer", { type: local.type, sdp: local.sdp }, type);
      pendingOffer.current = null;
    } catch {
      signal("reject");
      release();
      setNotice(type === "video" ? "Allow the camera and microphone to answer" : "Allow the microphone to answer");
    }
  };

  const decline = () => {
    signal("reject");
    release();
  };

  const hangup = () => {
    if (phaseRef.current !== "idle") signal("hangup");
    release();
  };

  const toggleMute = () => {
    setMuted((value) => {
      const next = !value;
      localRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next;
      });
      return next;
    });
  };

  const cameraOnRef = useRef(true);
  const toggleCamera = () => {
    setCameraOn((value) => {
      const next = !value;
      cameraOnRef.current = next;
      localRef.current?.getVideoTracks().forEach((track) => {
        track.enabled = next;
      });
      return next;
    });
  };

  // Swap between front and back camera without dropping the call.
  const switchCamera = async () => {
    const stream = localRef.current;
    if (!stream || typeRef.current !== "video") return;
    const next = facingRef.current === "user" ? "environment" : "user";
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({ video: { ...VIDEO_QUALITY, facingMode: { exact: next } } })
        .catch(() => navigator.mediaDevices.getUserMedia({ video: { ...VIDEO_QUALITY, facingMode: next } }));
      const track = fresh.getVideoTracks()[0];
      if (!track) return;
      track.contentHint = "motion";
      track.enabled = cameraOnRef.current;
      const sender = pcRef.current?.getSenders().find((item) => item.track?.kind === "video");
      if (sender) await sender.replaceTrack(track);
      stream.getVideoTracks().forEach((old) => {
        stream.removeTrack(old);
        old.stop();
      });
      stream.addTrack(track);
      facingRef.current = next;
      setFacing(next);
      attachLocal();
      if (pcRef.current) await tuneSenders(pcRef.current);
    } catch {
      setNotice("Could not switch camera");
    }
  };

  const toggleSpeaker = () => {
    setSpeakerOn((value) => {
      const next = !value;
      [remoteVideoRef.current, remoteAudioRef.current].forEach((node) => {
        if (node) node.muted = !next;
      });
      return next;
    });
  };

  useEffect(() => {
    attachLocal();
    attachRemote();
  }, [phase, callType]);

  // Ringing, ringtone and the little beeps when a call connects or ends.
  const prevPhase = useRef<CallPhase>("idle");
  useEffect(() => {
    const before = prevPhase.current;
    prevPhase.current = phase;
    let stop: (() => void) | undefined;
    if (phase === "calling") stop = startRingback();
    if (phase === "incoming") stop = startRingtone();
    if (phase === "connected" && before !== "connected") playConnectBeep();
    if (phase === "idle" && before !== "idle") playEndBeep();
    return () => stop?.();
  }, [phase]);

  useEffect(() => {
    if (phase === "connected" && !connectedAtRef.current) connectedAtRef.current = Date.now();
  }, [phase]);

  useEffect(() => {
    if (phase !== "connected") return;
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (!socket) return;

    const onSignal = async (payload: Signal) => {
      // Older app versions don't send a call id; treat theirs as matching.
      const sameCall = !payload.callId || !callIdRef.current || payload.callId === callIdRef.current;

      if (payload.kind === "offer" && payload.data && "type" in payload.data) {
        if (phaseRef.current !== "idle") {
          // The caller re-sends its offer while ringing; that's the same call.
          if (payload.callId && payload.callId === callIdRef.current) {
            lastOfferAt.current = Date.now();
            return;
          }
          socket.emit("call:signal", { kind: "reject", callId: payload.callId, callType: payload.callType });
          return;
        }
        const type: CallKind = payload.callType === "video" ? "video" : "voice";
        typeRef.current = type;
        setCallType(type);
        const callId = payload.callId || newCallId();
        callIdRef.current = callId;
        pendingOffer.current = payload.data;
        pendingIce.current = [];
        lastOfferAt.current = Date.now();
        setPhase("incoming");
        setNotice("");
        // If the caller stopped ringing and the hang-up never arrived, stop ringing here too.
        if (payload.callId) {
          const watch = window.setInterval(() => {
            if (callIdRef.current !== callId || phaseRef.current !== "incoming") {
              window.clearInterval(watch);
              return;
            }
            if (Date.now() - lastOfferAt.current > INCOMING_STALE_MS) {
              window.clearInterval(watch);
              release();
              setNotice("Missed call");
            }
          }, 2000);
          ringTimers.current.push(watch);
        }
        return;
      }

      if (!sameCall) return;

      if (payload.kind === "answer" && payload.data && "type" in payload.data && pcRef.current) {
        if (pcRef.current.signalingState !== "have-local-offer") return;
        stopRinging();
        try {
          await pcRef.current.setRemoteDescription(payload.data);
        } catch {
          endWith("The call could not connect");
          return;
        }
        await flushIce();
        attachRemote();
        setPhase("connected");
        return;
      }

      if (payload.kind === "ice" && payload.data) {
        if (!pcRef.current?.remoteDescription) {
          pendingIce.current.push(payload.data as RTCIceCandidateInit);
          return;
        }
        try {
          await pcRef.current.addIceCandidate(payload.data as RTCIceCandidateInit);
        } catch {
          // Ignore a candidate that arrives after the connection closes.
        }
        return;
      }

      if (payload.kind === "hangup" || payload.kind === "reject") {
        const wasCalling = phaseRef.current === "calling";
        release(payload.kind === "reject" && wasCalling ? "declined" : undefined);
        if (payload.kind === "reject" && wasCalling) setNotice("Call declined");
      }
    };

    socket.on("call:signal", onSignal);
    return () => {
      socket.off("call:signal", onSignal);
    };
  }, [socket]);

  useEffect(() => () => teardown(), []);

  return {
    phase,
    callType,
    muted,
    cameraOn,
    seconds,
    notice,
    remoteAudioRef,
    remoteVideoRef,
    localVideoRef,
    start,
    accept,
    decline,
    hangup,
    toggleMute,
    toggleCamera,
    facing,
    speakerOn,
    switchCamera,
    toggleSpeaker,
  };
}
