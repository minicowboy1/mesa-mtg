import { describe, expect, it } from "vitest";
import { normalizePlaymatUrl } from "./playmat";

describe("normalizePlaymatUrl", () => {
  it("convierte links para compartir en links directos", () => {
    expect(normalizePlaymatUrl("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing")).toBe(
      "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOp&sz=w2000",
    );
    expect(normalizePlaymatUrl("https://www.dropbox.com/s/abc/mat.png?dl=0")).toBe("https://www.dropbox.com/s/abc/mat.png?raw=1");
    expect(normalizePlaymatUrl("https://imgur.com/AbC123x")).toBe("https://i.imgur.com/AbC123x.jpg");
  });

  it("acepta links directos y fuerza https", () => {
    expect(normalizePlaymatUrl("i.imgur.com/AbC123x.png")).toBe("https://i.imgur.com/AbC123x.png");
    expect(normalizePlaymatUrl("http://example.com/mat.jpg")).toBe("https://example.com/mat.jpg");
  });

  it("rechaza lo que no es https", () => {
    expect(normalizePlaymatUrl("javascript:alert(1)")).toBeNull();
    expect(normalizePlaymatUrl("")).toBeNull();
  });
});
