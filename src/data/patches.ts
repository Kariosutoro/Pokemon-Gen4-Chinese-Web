/**
 * 版本清单类型定义与导出。
 * 实际数据位于 versions.json，由 tools/update_patches.py 自动维护。
 */
import raw from './versions.json';

export interface ExpectedOutput {
  crc32: string;
  md5: string;
  sha1: string;
}

export interface GamePatch {
  id: 'diamond' | 'pearl' | 'platinum' | 'heartgold' | 'soulsilver';
  name: string;
  shortName: string;
  gameCode: string;
  /** 相对 public/patches 的路径，含版本目录 */
  patchFile: string;
  jpPatchFile: string;
  /** 该版本是否提供日文名补丁 */
  hasJp: boolean;
  patchId: string;
  sourceMd5: string;
  supportedMd5s: string[];
  expected: ExpectedOutput;
  color: string;
}

export interface PatchVersion {
  tag: string;
  releaseDate: string;
  releaseUrl: string;
  /** 上游 Release 发布说明（Markdown），用于网页内弹窗展示 */
  releaseNotes: string;
  games: GamePatch[];
}

export interface PatchManifest {
  latest: string;
  syncedAt: string;
  upstreamRepo: string;
  upstreamRelease: string;
  upstreamHomepage: string;
  license: string;
  versions: PatchVersion[];
}

export const VERSIONS = raw as PatchManifest;
export const LATEST_VERSION = VERSIONS.versions.find((v) => v.tag === VERSIONS.latest) ?? VERSIONS.versions[0];

export function gamesByCode(version: PatchVersion): Map<string, GamePatch> {
  return new Map(version.games.map((g) => [g.gameCode, g]));
}
