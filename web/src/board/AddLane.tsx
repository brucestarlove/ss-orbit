// The Add lane column at the board's right end: a button that becomes a name
// field, which stays open for the next name.

import { useState } from "react";
import { useCurrentBoard, useOrbit } from "../orbit/context.tsx";
import { LaneNameField } from "./LaneNameField.tsx";
import { addLane } from "./lane-actions.ts";

/** The last column: a button that becomes a name field. Enter adds the lane at the end and the field stays for the next. */
export function AddLaneColumn() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const [open, setOpen] = useState(false);
  if (!board) return null;
  return (
    <section className="lane lane-add" data-flat="" aria-label="Add a lane">
      {open ? (
        <>
          <LaneNameField value="" label="Name of the new lane" placeholder="Lane name" stayOpen onSave={(name) => addLane(app, name)} onClose={() => setOpen(false)} />
          <p className="lane-add-hint">Enter adds the lane. Escape closes.</p>
        </>
      ) : (
        <button type="button" data-variant="plain" className="lane-add-btn" data-add-lane="" onClick={() => setOpen(true)}>
          <span aria-hidden="true">+</span> Add lane
        </button>
      )}
    </section>
  );
}
