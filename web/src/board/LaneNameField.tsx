// The lane name field, loaded when a name is first edited: nobody types a lane
// name before the board paints, so its code stays out of the first load.

import { lazy, Suspense } from "react";
import type { LaneNameInputProps } from "./LaneNameInput.tsx";

const Input = lazy(() => import("./LaneNameInput.tsx").then((m) => ({ default: m.LaneNameInput })));

export function LaneNameField(props: LaneNameInputProps) {
  return (
    // Until the field has loaded, an inert one holds its place, so the header doesn't jump.
    <Suspense fallback={<input className="lane-name-input" readOnly tabIndex={-1} aria-hidden="true" value={props.value} placeholder={props.placeholder} />}>
      <Input {...props} />
    </Suspense>
  );
}
