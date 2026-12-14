import { registerSW } from "virtual:pwa-register";

/** Check for a new build on open, when the tab becomes visible, and hourly. A new worker reloads the page. */
export function startUpdateChecks(): void {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      void updateSW(true);
    },
    onRegistered(registration) {
      watchForUpdates(registration);
    },
    onRegisteredSW(_url, registration) {
      watchForUpdates(registration);
    },
  });
}

let watching = false;

function watchForUpdates(registration: ServiceWorkerRegistration | undefined): void {
  if (!registration || watching) return;
  watching = true;
  const check = () => {
    registration.update().catch(() => {
      // Offline or the check was rejected. The last cached shell still runs.
    });
  };
  check();
  window.setInterval(check, 60 * 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
}
