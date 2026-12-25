import { useEffect, useRef } from "react";
import { api, getToken } from "@/lib/api";

// Calls onChange whenever the server reports new data. Reconnects automatically.
export function useLive(onChange) {
  const callback = useRef(onChange);
  callback.current = onChange;

  useEffect(() => {
    const abort = new AbortController();
    let timer;
    async function connect() {
      try {
        const res = await fetch(`${api.defaults.baseURL}/live`, {
          headers: { Authorization: `Bearer ${getToken()}` },
          signal: abort.signal,
        });
        if (!res.ok) throw new Error("Live updates unavailable");
        callback.current(); // catch up on anything missed while disconnected
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (decoder.decode(value).includes("data:")) callback.current();
        }
      } catch {
        /* retry below */
      }
      if (!abort.signal.aborted) timer = setTimeout(connect, 3000);
    }
    connect();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, []);
}