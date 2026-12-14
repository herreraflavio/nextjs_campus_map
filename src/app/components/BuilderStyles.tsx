"use client";

import { useState, type ReactNode } from "react";
import { useServerInsertedHTML } from "next/navigation";
import { CacheProvider } from "@emotion/react";
import createCache from "@emotion/cache";

// Stream the builder's MUI styles into the head. Inline style nodes in the
// toolbar would disappear during hydration and force React to rebuild the map.
export default function BuilderStyles({ children }: { children: ReactNode }) {
  const [{ cache, pending }] = useState(() => {
    const cache = createCache({ key: "builder" });
    const pending: string[] = [];
    if (typeof window === "undefined") {
      cache.compat = true;
      const insert = cache.insert;
      cache.insert = (...args) => {
        const { name } = args[1];
        if (cache.inserted[name] === undefined) pending.push(name);
        return insert(...args);
      };
    }
    return { cache, pending };
  });

  useServerInsertedHTML(() => {
    if (!pending.length) return null;
    const names = pending.splice(0);
    const css = names.map(name => cache.inserted[name]).join("");
    return <style data-emotion={cache.key + " " + names.join(" ")} dangerouslySetInnerHTML={{ __html: css }} />;
  });

  return <CacheProvider value={cache}>{children}</CacheProvider>;
}
