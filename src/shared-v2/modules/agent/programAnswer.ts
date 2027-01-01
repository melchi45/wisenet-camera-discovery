// What nn_mcp answers (docs/ai-requests/ FR-4), checked. DOM-free.

export type RequestKind = 'none' | 'find' | 'count' | 'loiter' | 'same';

export interface ProgramMatch {
  type: string;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  seconds: number;
  isNew: boolean;
  likeness: number;
  /** Camera where somebody looks alike; empty if not about that. */
  like: string;
}

export interface ProgramAnswer {
  kind: RequestKind;
  object: string;
  /** For `loiter`. */
  seconds: number;
  /** To go on with; empty when it is done. */
  session: string;
  needsVectors: boolean;
  cameras: { id: string; count: number; matches: ProgramMatch[] }[];
}

const KINDS: readonly string[] = ['find', 'count', 'loiter', 'same'];
const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const part = (value: unknown): number => Math.min(1, Math.max(0, number(value)));

export function readAnswer(raw: any): ProgramAnswer {
  const kind = KINDS.includes(raw?.understood?.kind) ? raw.understood.kind as RequestKind : 'none';
  return {
    kind,
    object: String(raw?.understood?.object ?? ''),
    seconds: number(raw?.understood?.seconds),
    session: raw?.continues === true && typeof raw.session === 'string' ? raw.session : '',
    needsVectors: raw?.needsVectors === true,
    cameras: (Array.isArray(raw?.cameras) ? raw.cameras : []).map((camera: any) => ({
      id: String(camera?.id ?? ''),
      count: number(camera?.count),
      matches: (Array.isArray(camera?.matches) ? camera.matches : []).map((match: any) => ({
        type: String(match?.type ?? ''), confidence: part(match?.confidence), x: part(match?.x), y: part(match?.y), width: part(match?.width), height: part(match?.height),
        seconds: number(match?.seconds), isNew: match?.new === true, likeness: part(match?.likeness), like: String(match?.like?.camera ?? ''),
      })),
    })),
  };
}
