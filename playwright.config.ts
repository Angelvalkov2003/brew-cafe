import { defineConfig } from "@playwright/test";

// Runs on a throwaway in-memory database, never on Supabase.
// Uses the installed Edge, so no browser download is needed.
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  workers: 4,
  timeout: 60_000,
  // The first visit to each page also waits for the dev server to compile it.
  expect: { timeout: 20_000 },
  use: { baseURL: "http://localhost:3100", channel: "msedge", locale: "bg-BG", viewport: { width: 390, height: 844 } },
  projects: [
    { name: "main", testIgnore: /paused|tinder|live/ },
    // Needs a known set of promoted products, so it waits for the admin tests.
    { name: "tinder", testMatch: /tinder/, dependencies: ["main"] },
    // Counts every beep, so no other test may send orders meanwhile.
    { name: "live", testMatch: /live/, dependencies: ["main"] },
    // Pausing stops every order, so it waits for the other tests.
    { name: "paused", testMatch: /paused/, dependencies: ["main", "tinder", "live"] },
  ],
  webServer: {
    command: "npx next dev -p 3100",
    url: "http://localhost:3100/login",
    env: {
      ADMIN_PASSWORD: "e2e-only-password",
      SESSION_SECRET: "e2e-only-secret-that-is-at-least-32-chars",
      SITE_URL: "https://brew.example",
      LOCAL_DB_DIR: "memory://",
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_SECRET_KEY: "",
      CLOUDINARY_URL: "",
      // Nothing listens there: only live.spec.ts answers, the other tests use the regular checks.
      LOCAL_REALTIME_URL: "http://localhost:3999",
      SUPABASE_PUBLISHABLE_KEY: "e2e-only-key",
    },
  },
});
