// A live, look-only copy of the kitchen wall page, on Admin Console → Wall
// display → Display. It is the same page the Pi opens, laid out at a 1920×1080
// screen and scaled down, so its layout matches the kitchen's.
//
// It is its own copy, not the Pi's screen: the scenes rotate on their own timer.
// The frame takes no clicks or keys, because the page's music controls would
// reach the kitchen speaker.

import { useEffect, useRef, useState } from "react";
import type { ThemeTokens } from "../theme";

const SCREEN_W = 1920;
const SCREEN_H = 1080;

interface Props {
  url: string;
  t: ThemeTokens;
  buttonStyle: React.CSSProperties;
}

export function WallPreview({ url, t, buttonStyle }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => setScale(box.clientWidth / SCREEN_W));
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 760 }}>
      <div
        ref={boxRef}
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: "16 / 9",
          overflow: "hidden",
          borderRadius: 10,
          background: "var(--glass-fill-soft)",
          boxShadow: `0 0 0 0.5px ${t.sep}`,
        }}
      >
        {!loaded && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 12, color: t.text2 }}>
            Loading the wall…
          </div>
        )}
        <iframe
          key={reloads}
          src={url}
          title="Live preview of the kitchen wall"
          tabIndex={-1}
          inert
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          style={{
            position: "absolute", top: 0, left: 0,
            width: SCREEN_W, height: SCREEN_H,
            border: 0,
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
            pointerEvents: "none",
            opacity: loaded ? 1 : 0,
          }}
        />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <div style={{ flex: 1, minWidth: 0, fontSize: 11.5, color: t.text2, lineHeight: 1.45 }}>
          Live data. The kitchen can be on a different scene.
        </div>
        <button type="button" style={buttonStyle} onClick={() => { setLoaded(false); setReloads((n) => n + 1); }}>
          Reload
        </button>
        <button type="button" style={buttonStyle} onClick={() => window.open(url, "_blank", "noopener")}>
          Open in browser
        </button>
      </div>
    </div>
  );
}
