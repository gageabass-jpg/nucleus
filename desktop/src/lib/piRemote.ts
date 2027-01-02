// Remote control for the kitchen wall and its Raspberry Pi, over the same
// sendPiCommand endpoint the phone page /remote uses.
//
// The endpoint keeps ONE command at a time, and the wall and the Pi each look
// for it every ~3 seconds. Two commands sent faster than that lose the first,
// so commands wait in a queue and go out COMMAND_GAP_MS apart.

const API = "https://us-central1-schedule-buddy-dd2cf.cloudfunctions.net";

export const COMMAND_GAP_MS = 3_500;

export type PiCommand =
  // The wall page runs these.
  | "scene" | "refresh"
  // The Pi runs these.
  | "play_pause" | "next" | "prev" | "vol_up" | "vol_down" | "mute" | "shuffle"
  | "open_music" | "close_music" | "hide_cursor"
  | "restart_kiosk" | "toggle_kiosk" | "reboot";

export interface QueuedCommand {
  command: PiCommand;
  label: string;
  args?: Record<string, string>;
}

export interface QueueState {
  /** Commands not sent yet, the one being sent included. */
  waiting: number;
  /** The last command the server took. It says nothing about the Pi. */
  sent: string | null;
  error: string | null;
}

export async function sendPiCommand(token: string, c: QueuedCommand): Promise<void> {
  let r: Response;
  try {
    r = await fetch(`${API}/sendPiCommand?t=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: c.command, args: c.args ?? {} }),
    });
  } catch {
    throw new Error("No connection. Nothing was sent.");
  }
  if (!r.ok) {
    throw new Error(r.status === 403 || r.status === 404
      ? "This wall link no longer works. Create a new one."
      : `The server refused it (${r.status}).`);
  }
}

export interface CommandQueue {
  push(c: QueuedCommand): void;
  stop(): void;
}

export function createCommandQueue(
  send: (c: QueuedCommand) => Promise<void>,
  onChange: (s: QueueState) => void,
  gapMs = COMMAND_GAP_MS,
): CommandQueue {
  let items: QueuedCommand[] = [];
  let state: QueueState = { waiting: 0, sent: null, error: null };
  let running = false;
  let stopped = false;
  let lastSentAt = -Infinity;

  const set = (next: Partial<QueueState>) => {
    state = { ...state, ...next };
    if (!stopped) onChange(state);
  };

  const run = async () => {
    if (running) return;
    running = true;
    while (items.length && !stopped) {
      const wait = lastSentAt + gapMs - Date.now();
      if (wait > 0) await new Promise((done) => setTimeout(done, wait));
      if (stopped) break;
      const c = items.shift();
      if (!c) break;
      try {
        await send(c);
        lastSentAt = Date.now();
        set({ waiting: items.length, sent: c.label, error: null });
      } catch (e) {
        // Later presses were made expecting this one to work, so drop them too.
        items = [];
        set({ waiting: 0, sent: null, error: e instanceof Error ? e.message : "Couldn't send it." });
      }
    }
    running = false;
  };

  return {
    push(c) {
      // Only the newest scene matters; going through the others wastes time.
      if (c.command === "scene") items = items.filter((i) => i.command !== "scene");
      items.push(c);
      set({ waiting: items.length, error: null });
      void run();
    },
    stop() {
      stopped = true;
      items = [];
    },
  };
}

export interface NowPlaying { title: string; artist: string; art: string }

/** What the kitchen is playing, or null when nothing is (or the Pi is silent). */
export async function fetchNowPlaying(token: string): Promise<NowPlaying | null> {
  const r = await fetch(`${API}/getNowPlaying?t=${encodeURIComponent(token)}`, { cache: "no-store" });
  if (!r.ok) return null;
  const d = await r.json() as { live?: boolean; title?: string; artist?: string; art?: string };
  return d.live && d.title ? { title: d.title, artist: d.artist ?? "", art: d.art ?? "" } : null;
}
