// Right-click menu for a shift chip or day-card row: Edit, Cancel, Delete for
// a shift that is on; Restore and Delete for one already cancelled.

import type { ThemeTokens } from "../theme";
import type { Shift } from "../data";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";

export interface ShiftMenuTarget {
  date: string;
  shift: Shift;
  x: number;
  y: number;
}

export type ShiftMenuAction = "edit" | "cancel" | "restore" | "delete";

interface Props {
  target: ShiftMenuTarget;
  t: ThemeTokens;
  onAction: (action: ShiftMenuAction) => void;
  onClose: () => void;
}

export function ShiftContextMenu({ target, t, onAction, onClose }: Props) {
  const cancelled = !!target.shift.cancelled;
  const recurring = target.shift.source?.kind === "template" || target.shift.source?.kind === "alt-weekend";

  const items: ContextMenuItem<ShiftMenuAction>[] = cancelled
    ? [
        { id: "restore", label: "Restore shift" },
        { id: "delete", label: recurring ? "Mark day off" : "Delete", danger: true },
      ]
    : [
        { id: "edit", label: "Edit…" },
        { id: "cancel", label: "Cancel shift…" },
        { id: "delete", label: recurring ? "Mark day off" : "Delete", danger: true },
      ];

  return <ContextMenu x={target.x} y={target.y} label="Shift actions" items={items} t={t} onAction={onAction} onClose={onClose} />;
}
