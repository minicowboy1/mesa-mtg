import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safe-next";

describe("safeNextPath", () => {
  it("deja pasar rutas internas", () => {
    expect(safeNextPath("/room/ABCDEF")).toBe("/room/ABCDEF");
    expect(safeNextPath("/room/ABCDEF?x=1#y")).toBe("/room/ABCDEF?x=1#y");
  });

  it.each(["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "/\\\\evil.com", "https://evil.com", "evil.com", "", null])(
    "rechaza %j",
    (value) => expect(safeNextPath(value)).toBe("/"),
  );
});
