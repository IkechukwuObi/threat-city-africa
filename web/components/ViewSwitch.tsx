"use client";

/** Globe or city: the one top-level choice of view, shown the same way on both. */
export default function ViewSwitch({
  view,
  onGlobe,
  onCity,
}: {
  view: "globe" | "city";
  onGlobe?: () => void;
  onCity?: () => void;
}) {
  return (
    <div className="viewswitch" role="group" aria-label="View">
      <button
        aria-pressed={view === "city"}
        onClick={view === "city" ? undefined : onCity}
      >
        SOC desk
      </button>
      <button
        aria-pressed={view === "globe"}
        onClick={view === "globe" ? undefined : onGlobe}
      >
        Globe
      </button>
    </div>
  );
}
