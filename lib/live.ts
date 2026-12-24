import type { RealtimeClient } from "@supabase/realtime-js";
import type { LiveConfig } from "./types";

const RETRY_MS = 5_000;

/** Listens for "something changed". Reports whether signals can be relied on right now. */
export function listen(config: LiveConfig, onSignal: () => void, onStatus: (live: boolean) => void) {
  let client: RealtimeClient | undefined;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout>;

  const join = () => {
    if (stopped || !client) return;
    const channel = client.channel(config.topic);
    let closed = false;
    channel.on("broadcast", { event: "changed" }, onSignal).subscribe((status) => {
      if (stopped || closed) return;
      onStatus(status === "SUBSCRIBED");
      // The client rejoins after errors by itself, but not after the server closes the channel.
      if (status === "CLOSED") {
        closed = true;
        clearTimeout(retry);
        retry = setTimeout(async () => {
          await client?.removeChannel(channel);
          join();
        }, RETRY_MS);
      }
    });
  };

  const connect = () =>
    import("@supabase/realtime-js")
      .then(({ RealtimeClient }) => {
        if (stopped) return;
        client = new RealtimeClient(`${config.url.replace(/^http/, "ws")}/realtime/v1`, {
          params: { apikey: config.key },
        });
        join();
      })
      .catch(() => {
        if (!stopped) retry = setTimeout(connect, RETRY_MS);
      });
  void connect();

  return () => {
    stopped = true;
    clearTimeout(retry);
    void client?.disconnect();
  };
}
