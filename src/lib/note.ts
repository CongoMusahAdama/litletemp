let noteContext: AudioContext | null = null;
let lastNote = 0;

export function noteAudio() {
  const Context = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  if (!noteContext) noteContext = new Context();
  if (noteContext.state === 'suspended' || noteContext.state === 'interrupted') {
    void noteContext.resume();
  }
  return noteContext;
}

function play(run: (context: AudioContext) => void) {
  const context = noteAudio();
  if (!context) return;
  const doPlay = () => run(context);
  if (context.state !== 'running') {
    context.resume().then(doPlay).catch(() => undefined);
    return;
  }
  doPlay();
}

// A soft "swoosh": filtered noise sweeping upward, like the message flying off.
function swoosh(context: AudioContext, start: number, duration: number, peak: number) {
  const length = Math.ceil(context.sampleRate * duration);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  const source = context.createBufferSource();
  source.buffer = buffer;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.4;
  filter.frequency.setValueAtTime(700, start);
  filter.frequency.exponentialRampToValueAtTime(4200, start + duration);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + duration * 0.35);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(context.destination);
  source.start(start);
  source.stop(start + duration + 0.02);
}

// A round "pop" whose pitch glides, like a bubble.
function pop(context: AudioContext, from: number, to: number, start: number, duration: number, peak: number) {
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + duration * 0.6);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(context.destination);
  osc.start(start);
  osc.stop(start + duration + 0.03);
}

// Sent: a quick upward swoosh with a light pop at the end (Telegram-inspired, our own sound).
let lastSend = 0;
export function playSendTick() {
  const stamp = Date.now();
  if (stamp - lastSend < 250) return;
  lastSend = stamp;
  play((context) => {
    const now = context.currentTime;
    swoosh(context, now, 0.16, 0.05);
    pop(context, 620, 1240, now + 0.07, 0.11, 0.07);
  });
}

// Received while the chat is open: two soft bubbly pops, rising.
export function playReceivePop() {
  const stamp = Date.now();
  if (stamp - lastNote < 900) return;
  lastNote = stamp;
  play((context) => {
    const now = context.currentTime;
    pop(context, 1180, 880, now, 0.12, 0.09);
    pop(context, 1560, 1170, now + 0.1, 0.16, 0.08);
  });
}

// A short, bright bell strike: a sharp attack and a quick natural fade, with the
// slightly "glassy" overtones of a struck bar.
function bell(context: AudioContext, frequency: number, start: number, duration: number, peak: number) {
  [[1, 1], [2.0, 0.35], [3.01, 0.12], [4.2, 0.05]].forEach(([ratio, level]) => {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency * ratio;
    const amount = peak * level;
    // Higher overtones die away faster, like a real bell.
    const fade = duration / (1 + (ratio - 1) * 0.6);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(amount, 0.0002), start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + fade);
    osc.connect(gain);
    gain.connect(context.destination);
    osc.start(start);
    osc.stop(start + fade + 0.05);
  });
}

// New message: a quick, bright two-note chime in the spirit of the iPhone "Note" text tone.
export function playMessageNote() {
  const stamp = Date.now();
  if (stamp - lastNote < 1500) return;
  lastNote = stamp;
  play((context) => {
    const now = context.currentTime;
    bell(context, 1046.5, now, 0.45, 0.16);
    bell(context, 1567.98, now + 0.085, 0.6, 0.14);
  });
}
