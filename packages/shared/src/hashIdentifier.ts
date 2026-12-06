import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";

/** Hashes an identifier before it leaves the process, such as in relay push payloads. */
export const hashIdentifier = (value: string): string =>
  Hex.encode(sha256(new TextEncoder().encode(value)));
