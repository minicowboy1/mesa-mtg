import { describe, expect, it } from "vitest";
import { BlockedAddressError, guardedLookup, isBlockedAddress } from "./net-guard";

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "0:0:0:0:0:ffff:7f00:1",
    "0000:0000:0000:0000:0000:FFFF:0A00:0001",
    "::ffff:a9fe:a9fe",
    "::127.0.0.1",
    "64:ff9b::a9fe:a9fe",
    "2002:7f00:1::",
    "2001:0:4136:e378::1",
    "fd12:3456::1",
    "fe80::1",
    "fec0::1",
    "ff02::1",
    "no-es-ip",
  ])("bloquea %s", (address) => expect(isBlockedAddress(address)).toBe(true));

  it.each(["8.8.8.8", "104.18.0.1", "2606:4700::6810:1", "::ffff:8.8.8.8"])("deja pasar %s", (address) =>
    expect(isBlockedAddress(address)).toBe(false),
  );
});

describe("guardedLookup", () => {
  const run = (addresses: { address: string; family: number }[], options: { all?: boolean; family?: number } = {}) =>
    new Promise<{ error: Error | null; address: unknown; family?: number }>((resolve) =>
      guardedLookup((_host, cb) => cb(null, addresses))("ejemplo.com", options, (error, address, family) =>
        resolve({ error, address, family }),
      ),
    );

  it("devuelve la IP pública con la que se conecta", async () => {
    expect(await run([{ address: "8.8.8.8", family: 4 }])).toEqual({ error: null, address: "8.8.8.8", family: 4 });
  });

  it("rechaza si alguna IP es privada (DNS rebinding o registros mezclados)", async () => {
    const result = await run([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    expect(result.error).toBeInstanceOf(BlockedAddressError);
  });

  it("con all: true devuelve la lista filtrada por familia", async () => {
    const result = await run(
      [
        { address: "8.8.8.8", family: 4 },
        { address: "2606:4700::6810:1", family: 6 },
      ],
      { all: true, family: 6 },
    );
    expect(result.address).toEqual([{ address: "2606:4700::6810:1", family: 6 }]);
  });
});
