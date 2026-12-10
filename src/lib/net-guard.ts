import dns from "node:dns";
import net from "node:net";

// Defensa SSRF para pedidos a URLs que elige el usuario (tapetes, fotos).
// La IP se valida en el `lookup` del socket, es decir, la misma que se usa para
// conectar: un DNS que responde una IP pública al validar y otra privada al
// conectar (DNS rebinding) no la puede burlar.

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  blocked.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::", 96], // ::, ::1 e IPv4 compatibles (::a.b.c.d)
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32], // Teredo
  ["2001:db8::", 32],
  ["2002::", 16], // 6to4
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(address, prefix, "ipv6");
}

/** IP que no debe alcanzar el servidor: privadas, locales, reservadas o que envuelven una IPv4. */
export function isBlockedAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 0) return true;
  if (family === 4) return blocked.check(address, "ipv4");
  // IPv4 mapeada (::ffff:a.b.c.d o ::ffff:7f00:1): se juzga la IPv4 de adentro.
  // No va como subred en la BlockList: Node también compara ahí las IPv4.
  const mapped = mappedIPv4(address);
  if (mapped !== null) return blocked.check(mapped, "ipv4");
  return blocked.check(address, "ipv6");
}

/** La IPv4 dentro de ::ffff:x (en cualquier notación), o null si no es mapeada. */
function mappedIPv4(address: string): string | null {
  // El parser de URL deja la IPv6 en forma canónica: ::ffff:7f00:1.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!match) return null;
  const [hi, lo] = [match[1], match[2]].map((p) => Number.parseInt(p, 16));
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

export class BlockedAddressError extends Error {
  code = "EBLOCKEDADDRESS";
}

type Address = { address: string; family: number };
type Resolver = (hostname: string, callback: (error: Error | null, addresses: Address[]) => void) => void;

const systemResolver: Resolver = (hostname, callback) =>
  dns.lookup(hostname, { all: true }, (error, addresses) => callback(error, addresses ?? []));

/**
 * `lookup` para http(s).request / net.connect: resuelve y rechaza si alguna IP
 * está bloqueada (un registro mezclado tampoco pasa).
 */
export function guardedLookup(resolve: Resolver = systemResolver) {
  return (
    hostname: string,
    options: { all?: boolean; family?: number | string },
    callback: (error: Error | null, address: string | Address[], family?: number) => void,
  ): void => {
    resolve(hostname, (error, addresses) => {
      if (error) return callback(error, "", 0);
      if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) {
        return callback(new BlockedAddressError("Host no permitido."), "", 0);
      }
      const wanted = options.family === 6 || options.family === "IPv6" ? 6 : options.family === 4 || options.family === "IPv4" ? 4 : 0;
      const usable = wanted ? addresses.filter((a) => a.family === wanted) : addresses;
      if (usable.length === 0) return callback(new BlockedAddressError("Host sin dirección utilizable."), "", 0);
      if (options.all) return callback(null, usable);
      callback(null, usable[0].address, usable[0].family);
    });
  };
}
