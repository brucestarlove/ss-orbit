// A lane being named where it will sit; it exists once it has a name. Loaded
// when a lane's menu first asks for one.

import { useOrbit } from "../orbit/context.tsx";
import { LaneNameInput } from "./LaneNameInput.tsx";
import { addLane } from "./lane-actions.ts";

export function NewLane({ anchorId, side, onClose }: { anchorId: string; side: "before" | "after"; onClose: () => void }) {
  const app = useOrbit();
  return (
    <section className="column lane lane--draft" data-flat="" aria-label="New lane">
      <div className="column-head lane-head">
        <h2 className="lane-title">
          <LaneNameInput
            value=""
            label="Name of the new lane"
            placeholder="Name this lane"
            onSave={(name) => addLane(app, name, side === "before" ? { before: anchorId } : { after: anchorId })}
            onClose={onClose}
          />
        </h2>
      </div>
    </section>
  );
}
