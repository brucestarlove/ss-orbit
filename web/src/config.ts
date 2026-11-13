// The edition this build is, and what it can do. The browser edition runs
// Orbit's core in the page: several boards and live updates between tabs,
// and no agents, folder picker or self-update.

export const edition: "full" | "preview" = __ORBIT_EDITION__;
export const version: string = __ORBIT_VERSION__;

export const features = {
  ai: edition === "full",
  attachments: true
} as const;
