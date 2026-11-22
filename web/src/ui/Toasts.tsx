// Where toasts show, loaded after the board paints: no toast can show before
// it, so the toast library stays out of the first load. Toasts asked for while
// it loads wait in ./toast.ts and show once it is listening.

import { Suspense, lazy, useEffect } from "react";
import { toasterListening } from "./toast.ts";

const Toaster = lazy(() => import("@starlove/ui-react/toaster").then((module) => ({ default: module.Toaster })));

// A sibling after the Toaster in one Suspense boundary: it mounts with it, and
// its effect runs after the Toaster's own, once that is listening.
function Listening() {
  useEffect(() => toasterListening(), []);
  return null;
}

export function Toasts() {
  return (
    <Suspense fallback={null}>
      <Toaster position="bottom-right" />
      <Listening />
    </Suspense>
  );
}
