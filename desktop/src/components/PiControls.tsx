// Controls for the kitchen wall and its Raspberry Pi, under the live preview on
// Admin Console → Wall display → Display. Same commands as the phone's /remote.
//
// The joined button groups follow 21st.dev "Media Player Button Group"
// (https://21st.dev/@cnippet-dev/components/v-group-16), in the Nucleus tokens.

import { useEffect, useRef, useState } from "react";
import {
  Pause, Play, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX,
} from "lucide-react";
import type { ThemeTokens } from "../theme";
import {
  createCommandQueue, fetchNowPlaying, sendPiCommand,
  type CommandQueue, type NowPlaying, type PiCommand, type QueueState,
} from "../lib/piRemote";

interface Item {
  command: PiCommand;
  label: string;
  args?: Record<string, string>;
  /** Shown instead of the label; the label becomes the tooltip. */
  icon?: React.ReactNode;
  /** Ask for a second click, with this text on the button. */
  confirm?: string;
}

const ICON = { size: 15, strokeWidth: 2, "aria-hidden": true } as const;

const SCREEN: Item[] = [
  { command: "scene", label: "Dashboard", args: { scene: "showcase" } },
  { command: "scene", label: "Calendar", args: { scene: "calendar" } },
  { command: "scene", label: "Photos", args: { scene: "photos" } },
];
const SCREEN_MORE: Item[] = [
  { command: "refresh", label: "Reload page" },
  { command: "hide_cursor", label: "Hide pointer" },
];
const PLAYBACK: Item[] = [
  { command: "prev", label: "Previous", icon: <SkipBack {...ICON} /> },
  { command: "play_pause", label: "Play or pause", icon: <Play {...ICON} /> },
  { command: "next", label: "Next", icon: <SkipForward {...ICON} /> },
  { command: "shuffle", label: "Shuffle", icon: <Shuffle {...ICON} /> },
];
const VOLUME: Item[] = [
  { command: "vol_down", label: "Volume down", icon: <Volume1 {...ICON} /> },
  { command: "vol_up", label: "Volume up", icon: <Volume2 {...ICON} /> },
  { command: "mute", label: "Mute", icon: <VolumeX {...ICON} /> },
];
const MUSIC_APP: Item[] = [
  { command: "open_music", label: "Open music" },
  { command: "close_music", label: "Close music" },
];
const SYSTEM: Item[] = [
  { command: "restart_kiosk", label: "Restart display", confirm: "Click again to restart" },
  { command: "toggle_kiosk", label: "Wall or desktop", confirm: "Click again to switch" },
  { command: "reboot", label: "Restart Pi", confirm: "Click again to restart" },
];

function ButtonGroup({ items, name, t, asking, playing, onPress }: {
  items: Item[]; name: string; t: ThemeTokens;
  asking: PiCommand | null; playing: boolean; onPress: (item: Item) => void;
}) {
  return (
    <div
      role="group"
      aria-label={name}
      style={{ display: "inline-flex", borderRadius: 8, overflow: "hidden", boxShadow: `inset 0 0 0 1px ${t.sep}` }}
    >
      {items.map((item, i) => {
        const sure = asking === item.command;
        return (
          <button
            key={item.label}
            type="button"
            className="pi-btn"
            onClick={() => onPress(item)}
            aria-label={item.icon ? item.label : undefined}
            title={item.icon ? item.label : undefined}
            style={{
              display: "inline-flex", alignItems: "center", justifyContent: "center",
              height: 32, minWidth: item.icon ? 40 : undefined, padding: item.icon ? 0 : "0 13px",
              border: 0, borderLeft: i ? `1px solid ${t.sep}` : 0,
              background: sure ? t.clayTint : undefined,
              color: sure ? t.clayText : t.text,
              fontSize: 12, fontWeight: 600, fontFamily: "inherit", letterSpacing: "-0.01em",
              whiteSpace: "nowrap", cursor: "pointer",
            }}
          >
            {sure ? item.confirm
              : item.command === "play_pause" && playing ? <Pause {...ICON} />
              : item.icon ?? item.label}
          </button>
        );
      })}
    </div>
  );
}

export function PiControls({ token, t }: { token: string; t: ThemeTokens }) {
  const [queue, setQueue] = useState<QueueState>({ waiting: 0, sent: null, error: null });
  const [playing, setPlaying] = useState<NowPlaying | null>(null);
  const [asking, setAsking] = useState<PiCommand | null>(null);
  const queueRef = useRef<CommandQueue | null>(null);

  useEffect(() => {
    const q = createCommandQueue((c) => sendPiCommand(token, c), setQueue);
    queueRef.current = q;
    return () => { q.stop(); queueRef.current = null; };
  }, [token]);

  useEffect(() => {
    let gone = false;
    const poll = async () => {
      if (document.hidden) return;
      const np = await fetchNowPlaying(token).catch(() => null);
      if (!gone) setPlaying(np);
    };
    void poll();
    const id = setInterval(() => void poll(), 5_000);
    return () => { gone = true; clearInterval(id); };
  }, [token]);

  // The second click has to come soon, or the button goes back to normal.
  useEffect(() => {
    if (!asking) return;
    const id = setTimeout(() => setAsking(null), 4_000);
    return () => clearTimeout(id);
  }, [asking]);

  const press = (item: Item) => {
    if (item.confirm && asking !== item.command) { setAsking(item.command); return; }
    setAsking(null);
    queueRef.current?.push({ command: item.command, label: item.label, args: item.args });
  };

  const shared = { t, asking, playing: !!playing, onPress: press };

  const row = (name: string, children: React.ReactNode, first = false) => (
    <div style={{ display: "flex", gap: 12, padding: "11px 14px", borderTop: first ? 0 : `1px solid ${t.sep}` }}>
      <div style={{ width: 54, flexShrink: 0, lineHeight: "32px", fontSize: 12.5, fontWeight: 600, color: t.text2 }}>{name}</div>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", gap: 8 }}>{children}</div>
    </div>
  );

  const status = queue.error
    ?? (queue.waiting > 0 ? `Sending. ${queue.waiting} to go.`
      : queue.sent ? `Sent: ${queue.sent}. Allow about 3 seconds.`
      : "Commands reach the kitchen in about 3 seconds.");

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="glass-card" style={{ borderRadius: 10 }}>
        {row("Screen", (
          <>
            <ButtonGroup items={SCREEN} name="Scene" {...shared} />
            <ButtonGroup items={SCREEN_MORE} name="Screen" {...shared} />
          </>
        ), true)}
        {row("Music", (
          <>
            <div style={{ flexBasis: "100%", display: "flex", alignItems: "center", gap: 8, minHeight: 32, fontSize: 12.5, color: t.text2 }}>
              {playing?.art && <img src={playing.art} alt="" width={32} height={32} style={{ borderRadius: 5, objectFit: "cover" }} />}
              {playing ? (
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <span style={{ fontWeight: 600, color: t.text }}>{playing.title}</span>
                  {playing.artist && ` · ${playing.artist}`}
                </span>
              ) : "Nothing playing"}
            </div>
            <ButtonGroup items={PLAYBACK} name="Playback" {...shared} />
            <ButtonGroup items={VOLUME} name="Volume" {...shared} />
            <ButtonGroup items={MUSIC_APP} name="Music app" {...shared} />
          </>
        ))}
        {row("Pi", <ButtonGroup items={SYSTEM} name="Raspberry Pi" {...shared} />)}
      </div>
      <div role="status" style={{ marginTop: 7, fontSize: 11.5, lineHeight: 1.45, color: queue.error ? t.clayText : t.text2 }}>
        {status}
      </div>
    </div>
  );
}
