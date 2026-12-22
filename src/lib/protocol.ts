import type { GamePatch } from '../data/patches';

export interface InspectResult {
  gameCode: string;
  gameTitle: string;
  md5: string;
  size: number;
}

export interface PatchResult {
  outputMd5: string;
  outputCrc32: string;
  /** 仅应用主补丁时的校验结果（叠加日文名补丁前） */
  mainMd5: string;
  mainCrc32: string;
  md5Verified: boolean;
  crcVerified: boolean;
  /** 主补丁返回的原始状态 */
  patchStatus: 'SUCCESS' | 'MD5_MISMATCH';
  jpApplied: boolean;
  size: number;
}

export type WorkerRequest =
  | { type: 'inspect'; id: number; file: File }
  | {
      type: 'patch';
      id: number;
      game: GamePatch;
      useJp: boolean;
      patchUrl: string;
      jpPatchUrl: string;
    };

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'inspect-progress'; id: number; percent: number }
  | { type: 'inspect-done'; id: number; result: InspectResult }
  | { type: 'patch-progress'; id: number; stage: string; percent: number }
  | { type: 'patch-done'; id: number; result: PatchResult; buffer: ArrayBuffer; byteOffset: number; byteLength: number }
  | { type: 'error'; id: number; message: string };
