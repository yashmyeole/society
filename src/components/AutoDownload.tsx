"use client";

import { useEffect, useRef } from "react";

/**
 * The Reports page's "Word file" buttons open a report with ?download=word:
 * this starts that download once, when the report has loaded (it renders
 * after the page's data is in), and takes the word off the address.
 */
export function AutoDownload({ run }: { run: () => unknown }) {
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("download") !== "word") return;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      params.delete("download");
      const query = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
      void runRef.current();
    }, 300);
    return () => window.clearTimeout(timer);
  }, []);
  return null;
}
