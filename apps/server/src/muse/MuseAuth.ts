// @effect-diagnostics-next-line nodeBuiltinImport:off - Ed25519 verification uses native crypto.
import * as NodeCrypto from "node:crypto";

export const MUSE_DEFAULT_PUBLIC_KEY_X = "WOYVIO-XP5qULY_rY10GzRq2ejXV2FSljQgRsU79wlM";
export const MUSE_DEFAULT_PUBLIC_KEY_FINGERPRINT =
  "9adbd55522e4490d717100705832ed5c1a492ae34eb56194b14aae815a347d0b";
const MUSE_AUTH_WINDOW_MS = 5 * 60_000;

export interface MuseSignedRequest {
  readonly timestamp: string | undefined;
  readonly nonce: string | undefined;
  readonly signature: string | undefined;
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

export type MuseAuthFailure =
  | "missingHeaders"
  | "badTimestamp"
  | "expired"
  | "replay"
  | "badSignature";

export type MuseAuthResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: MuseAuthFailure };

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function museBodySha256(body: string): string {
  return NodeCrypto.createHash("sha256").update(body, "utf8").digest("hex");
}

export function museCanonical(input: {
  readonly timestamp: string;
  readonly method: string;
  readonly path: string;
  readonly bodySha256: string;
}): string {
  return [input.timestamp, input.method.toUpperCase(), input.path, input.bodySha256].join("\n");
}

export function musePublicKeyFingerprint(publicKeyX: string): string {
  const raw = Buffer.from(publicKeyX.replaceAll("-", "+").replaceAll("_", "/"), "base64");
  return NodeCrypto.createHash("sha256").update(raw).digest("hex");
}

function musePublicKeyFromX(publicKeyX: string): NodeCrypto.KeyObject | undefined {
  const raw = Buffer.from(publicKeyX.replaceAll("-", "+").replaceAll("_", "/"), "base64");
  if (raw.length !== 32) return undefined;
  try {
    return NodeCrypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
      format: "der",
      type: "spki",
    });
  } catch {
    return undefined;
  }
}

export function verifyMuseRequest(input: {
  readonly request: MuseSignedRequest;
  readonly publicKeyX: string;
  readonly nowMs: number;
  readonly seenNonces: Map<string, number>;
  readonly windowMs?: number;
}): MuseAuthResult {
  const { timestamp, nonce, signature } = input.request;
  if (!timestamp || !nonce || !signature) return { ok: false, reason: "missingHeaders" };
  if (!/^[0-9]{13}$/u.test(timestamp)) return { ok: false, reason: "badTimestamp" };
  const at = Number(timestamp);
  const windowMs = input.windowMs ?? MUSE_AUTH_WINDOW_MS;
  if (!Number.isSafeInteger(at) || Math.abs(input.nowMs - at) > windowMs) {
    return { ok: false, reason: "expired" };
  }
  for (const [value, expiry] of input.seenNonces) {
    if (expiry <= input.nowMs) input.seenNonces.delete(value);
  }
  if (input.seenNonces.has(nonce)) return { ok: false, reason: "replay" };
  if (!/^[A-Za-z0-9_-]{8,128}$/u.test(nonce)) return { ok: false, reason: "badTimestamp" };
  const publicKey = musePublicKeyFromX(input.publicKeyX);
  if (!publicKey) return { ok: false, reason: "badSignature" };
  const signatureBytes = Buffer.from(signature.replaceAll("-", "+").replaceAll("_", "/"), "base64");
  if (signatureBytes.length !== 64) return { ok: false, reason: "badSignature" };
  const canonical = museCanonical({
    timestamp,
    method: input.request.method,
    path: input.request.path,
    bodySha256: museBodySha256(input.request.body),
  });
  const valid = NodeCrypto.verify(null, Buffer.from(canonical, "utf8"), publicKey, signatureBytes);
  if (!valid) return { ok: false, reason: "badSignature" };
  input.seenNonces.set(nonce, at + windowMs);
  return { ok: true };
}
