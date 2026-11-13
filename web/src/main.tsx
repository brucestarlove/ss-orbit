// The web app's entry: preferences and the starfield first, then the client
// this edition uses, then the board view.

import { createRoot } from "react-dom/client";
import { openClient } from "#orbit-client";
import { OrbitBoardView } from "./OrbitBoardView.tsx";
import { OrbitApp } from "./orbit/app.ts";
import { startStarscape } from "./ui/background.ts";
import { startPreferences } from "./ui/preferences.ts";
import { toast, errorMessage } from "./ui/toast.ts";

startPreferences();
startStarscape();

const root = document.getElementById("root");
if (root) {
  openClient().then(
    (client) => {
      // The board's first read starts now, beside React's first render.
      const app = new OrbitApp(client);
      app.prime();
      createRoot(root).render(<OrbitBoardView client={client} app={app} />);
    },
    (error: unknown) => toast.error(`Orbit could not start: ${errorMessage(error)}`)
  );
}
