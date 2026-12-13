"use client";

/** SOC desk or City: the one top-level choice of view, shown the same way on both. */
export default function ViewSwitch({
  view,
  onDesk,
  onCity,
}: {
  view: "desk" | "city";
  onDesk?: () => void;
  onCity?: () => void;
}) {
  return (
    <div className="viewswitch" role="group" aria-label="View">
      <button
        aria-pressed={view === "desk"}
        onClick={view === "desk" ? undefined : onDesk}
      >
        SOC desk
      </button>
      <button
        aria-pressed={view === "city"}
        onClick={view === "city" ? undefined : onCity}
      >
        City
      </button>
    </div>
  );
}
