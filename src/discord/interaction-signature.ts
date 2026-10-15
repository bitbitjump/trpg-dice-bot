// Portable Web Crypto: shared by Node and the Cloudflare interaction entry point.
export async function verifyDiscordSignature(
  body: string, publicKeyHex: string, signatureHex: string | null, timestamp: string | null,
  now = Date.now(),
): Promise<boolean> {
  if (!timestamp || !/^\d{10,12}$/u.test(timestamp) || Math.abs(now - Number(timestamp) * 1_000) > 5 * 60_000
    || !/^[0-9a-f]{64}$/iu.test(publicKeyHex) || !signatureHex || !/^[0-9a-f]{128}$/iu.test(signatureHex)) return false;
  try {
    const key = await crypto.subtle.importKey("raw", hexBytes(publicKeyHex), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, hexBytes(signatureHex), new TextEncoder().encode(`${timestamp}${body}`));
  } catch { return false; }
}

export function interactionCreatedAt(id: string): number {
  if (!/^\d{17,20}$/u.test(id)) return Number.NaN;
  return Number((BigInt(id) >> 22n) + 1_420_070_400_000n);
}

function hexBytes(value: string): Uint8Array {
  return Uint8Array.from(value.match(/../gu) ?? [], (byte) => Number.parseInt(byte, 16));
}
