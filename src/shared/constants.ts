import type { ProtocolVersion } from './protocol.js';

/** See `ProtocolVersion`; kept apart because protocol.ts is types only. */
export const PROTOCOL: ProtocolVersion = 1;

/** Minimum length of a run's description (the agents read it). */
export const MIN_DESCRIPTION = 10;
