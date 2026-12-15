// The three marks the Shipping Board uses for "is this source working":
// a check in a circle (yes), an X in a square (no) and a question mark in a
// circle (the carrier doesn't know the number yet). Drawn in currentColor;
// the caller sets the colour and size.

import type { SVGProps } from "react";

type Props = SVGProps<SVGSVGElement> & { size?: number };

export function CheckCircleIcon({ size = 24, ...props }: Props) {
  return (
    <svg width={size} height={size} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {...props}>
      <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12.75L11.25 15L15 9.75M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0" />
    </svg>
  );
}

export function XSquareIcon({ size = 24, ...props }: Props) {
  return (
    <svg width={size} height={size} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" {...props}>
      <path fill="currentColor" d="M208 32H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16m0 176H48V48h160zm-42.34-106.34L139.31 128l26.35 26.34a8 8 0 0 1-11.32 11.32L128 139.31l-26.34 26.35a8 8 0 0 1-11.32-11.32L116.69 128l-26.35-26.34a8 8 0 0 1 11.32-11.32L128 116.69l26.34-26.35a8 8 0 0 1 11.32 11.32" />
    </svg>
  );
}

export function QuestionIcon({ size = 24, ...props }: Props) {
  return (
    <svg width={size} height={size} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" {...props}>
      <path fill="currentColor" d="M140 180a12 12 0 1 1-12-12a12 12 0 0 1 12 12M128 72c-22.06 0-40 16.15-40 36v4a8 8 0 0 0 16 0v-4c0-11 10.77-20 24-20s24 9 24 20s-10.77 20-24 20a8 8 0 0 0-8 8v8a8 8 0 0 0 16 0v-.72c18.24-3.35 32-17.9 32-35.28c0-19.85-17.94-36-40-36m104 56A104 104 0 1 1 128 24a104.11 104.11 0 0 1 104 104m-16 0a88 88 0 1 0-88 88a88.1 88.1 0 0 0 88-88" />
    </svg>
  );
}

// Count marks for the Packages card: a number in a square (packages on their
// way) and a number in a circle (pieces of mail today). The frames are the
// square and circle of the Phosphor "number" icons Gage supplied; the number
// itself is set in Sora so any count fits, not only one digit.

type CountProps = Omit<SVGProps<SVGSVGElement>, "children"> & { size?: number; value: number };

function CountGlyph({ size = 24, value, frame, ...props }: CountProps & { frame: string }) {
  const text = value > 99 ? "99+" : String(value);
  const fontSize = text.length === 1 ? 132 : text.length === 2 ? 104 : 78;
  return (
    <svg width={size} height={size} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" {...props}>
      <path fill="currentColor" fillRule="evenodd" d={frame} />
      <text
        x="128" y="132" textAnchor="middle" dominantBaseline="central"
        fill="currentColor" fontSize={fontSize} fontWeight={600}
        style={{ fontFamily: "var(--font-display)", fontVariantNumeric: "tabular-nums" }}
      >
        {text}
      </text>
    </svg>
  );
}

const SQUARE = "M208 32H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16m0 176H48V48h160z";
const CIRCLE = "M128 24a104 104 0 1 0 104 104A104.11 104.11 0 0 0 128 24m0 192a88 88 0 1 1 88-88a88.1 88.1 0 0 1-88 88";

/** A count in a square: packages on their way. */
export function NumberSquareIcon(props: CountProps) {
  return <CountGlyph frame={SQUARE} {...props} />;
}

/** A count in a circle: pieces of mail. */
export function NumberCircleIcon(props: CountProps) {
  return <CountGlyph frame={CIRCLE} {...props} />;
}
