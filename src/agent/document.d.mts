import type { Doc } from "yjs";
import type { OfficeKind } from "../desktop-office/mount.mjs";
export interface Capture { context: unknown; schema: unknown; file: unknown }
export interface Proposal { changes: number; apply(doc: Doc): void }
export function capture(doc: Doc, type: OfficeKind, name: string): Capture;
export function proposal(captured: Capture, operations: unknown[]): Proposal;
export function describe(operations: unknown[]): string;
