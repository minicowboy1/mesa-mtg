import { describe, expect, it } from "vitest";
import { parseYouTube, youtubeEmbedUrl } from "./youtube";

describe("parseYouTube", () => {
  it("entiende los links de siempre", () => {
    expect(parseYouTube("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toEqual({ id: "dQw4w9WgXcQ", start: 0 });
    expect(parseYouTube("youtu.be/dQw4w9WgXcQ?t=90")).toEqual({ id: "dQw4w9WgXcQ", start: 90 });
    expect(parseYouTube("https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s")).toEqual({ id: "dQw4w9WgXcQ", start: 90 });
    expect(parseYouTube("https://youtube.com/shorts/dQw4w9WgXcQ?feature=share")?.id).toBe("dQw4w9WgXcQ");
    expect(parseYouTube("https://www.youtube.com/live/dQw4w9WgXcQ")?.id).toBe("dQw4w9WgXcQ");
    expect(parseYouTube("https://www.youtube.com/embed/dQw4w9WgXcQ?start=12")).toEqual({ id: "dQw4w9WgXcQ", start: 12 });
    expect(parseYouTube("dQw4w9WgXcQ")?.id).toBe("dQw4w9WgXcQ");
  });

  it("rechaza lo que no es un video de YouTube", () => {
    expect(parseYouTube("")).toBeNull();
    expect(parseYouTube("https://vimeo.com/123456")).toBeNull();
    expect(parseYouTube("https://www.youtube.com/@canal")).toBeNull();
    expect(parseYouTube("https://evil.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("arma el embed sin cookies", () => {
    expect(youtubeEmbedUrl({ id: "dQw4w9WgXcQ", start: 5 }, true)).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1&start=5",
    );
  });
});
