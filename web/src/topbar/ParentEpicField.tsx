// New Card's parent epic: typed, then picked from the board's epics. The
// field shows the pick's "#12: Title"; only an explicit pick is sent, so
// typing again drops it.

import { useState } from "react";
import { useBoardTickets } from "../orbit/context.tsx";
import { TicketTypeahead } from "../ui/Typeahead.tsx";

export function ParentEpicField({ onPick }: { onPick: (ticketId: string) => void }) {
  const [text, setText] = useState("");
  const epics = useBoardTickets().filter((ticket) => ticket.type === "epic");
  return (
    <label className="control-field" id="createTicketParentField">
      <span className="control-field-label">Parent epic</span>
      <TicketTypeahead
        id="createTicketParent"
        name="parent_target"
        placeholder="Search epic… (optional)"
        autoComplete="off"
        aria-label="Parent epic"
        value={text}
        onChange={(value) => {
          setText(value);
          onPick("");
        }}
        items={epics}
        onSelect={(ticket) => onPick(ticket.id)}
      />
    </label>
  );
}
