/// <reference lib="webworker" />
import { patchBuffer } from 'nitro-patcher/browser';
import SparkMD5 from 'spark-md5';
import { crc32 } from './lib/crc32';
import type {
  InspectResult,
  PatchResult,
  WorkerRequest,
  WorkerResponse,
} from './lib/protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const reply = (message: WorkerResponse, transfer: Transferable[] = []) =>
  ctx.postMessage(message, { transfer });

const MAX_ROM_SIZE = 512 * 1024 * 1024;
const CHUNK_SIZE = 4 * 1024 * 1024;
const PATCH_OPTIONS = { maxOutputSize: 512 * 1024 * 1024 };

/** 缓存最近一次 inspect 的 ROM，避免第二步到第三步重复读取磁盘 */
let cachedRom: Uint8Array<ArrayBuffer> | null = null;

const ascii = (bytes: Uint8Array, start: number, end: number): string => {
  let out = '';
  for (let i = start; i < end; i++) {
    const code = bytes[i] ?? 0;
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out.trim();
};

async function inspect(id: number, file: File): Promise<InspectResult> {
  if (file.size > MAX_ROM_SIZE) throw new Error('ROM 超过 512 MiB 限制，请确认文件是否正确。');
  if (file.size < 0x1000) throw new Error('文件太小，不是有效的 NDS ROM。');

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const gameCode = ascii(head, 0x0c, 0x10).toUpperCase();
  const gameTitle = ascii(head, 0x00, 0x0c) || '未知游戏';

  const md5 = new SparkMD5.ArrayBuffer();
  const rom = new Uint8Array(file.size) as Uint8Array<ArrayBuffer>;
  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(offset + CHUNK_SIZE, file.size);
    const chunk = await file.slice(offset, end).arrayBuffer();
    rom.set(new Uint8Array(chunk), offset);
    md5.append(chunk);
    offset = end;
    reply({ type: 'inspect-progress', id, percent: Math.round((offset / file.size) * 100) });
  }

  cachedRom = rom;

  const digest = md5.end().toLowerCase();
  return {
    gameCode,
    gameTitle,
    md5: digest,
    size: file.size,
  };
}

async function fetchPatch(url: string, label: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${label}下载失败（HTTP ${res.status}）。请刷新页面重试。`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > 64 * 1024 * 1024) throw new Error(`${label}文件异常过大。`);
  return new Uint8Array(buf) as Uint8Array<ArrayBuffer>;
}

async function applyPatch(id: number, req: Extract<WorkerRequest, { type: 'patch' }>): Promise<void> {
  if (!cachedRom) throw new Error('ROM 数据已丢失，请返回第一步重新选择 ROM。');
  const { game, useJp, patchUrl, jpPatchUrl } = req;

  reply({ type: 'patch-progress', id, stage: '读取补丁包…', percent: 5 });
  const patchArchive = await fetchPatch(patchUrl, '汉化补丁');

  reply({ type: 'patch-progress', id, stage: '应用汉化补丁…（大 ROM 可能需要十几秒）', percent: 20 });
  const main = patchBuffer(cachedRom, patchArchive, PATCH_OPTIONS);
  if (main.returnValue === 'MD5_MISMATCH') {
    // 官方库仍会输出 ROM；此处仅记录，由界面提示用户。
    console.warn('源 ROM MD5 未命中补丁白名单，输出可能异常。');
  }
  const mainMd5 = main.outputMd5.toLowerCase();
  const mainCrc32 = crc32(main.buffer);

  let final = main.buffer;
  let finalMd5 = mainMd5;
  let jpApplied = false;
  if (useJp) {
    reply({ type: 'patch-progress', id, stage: '读取日文名补丁…', percent: 55 });
    const jpArchive = await fetchPatch(jpPatchUrl, '日文名补丁');
    reply({ type: 'patch-progress', id, stage: '叠加日文宝可梦名字…', percent: 70 });
    const jp = patchBuffer(main.buffer, jpArchive, PATCH_OPTIONS);
    final = jp.buffer;
    finalMd5 = jp.outputMd5.toLowerCase();
    jpApplied = true;
  }

  reply({ type: 'patch-progress', id, stage: '计算校验值…', percent: 90 });
  const result: PatchResult = {
    outputMd5: finalMd5,
    outputCrc32: jpApplied ? crc32(final) : mainCrc32,
    mainMd5,
    mainCrc32,
    md5Verified: !jpApplied && mainMd5 === game.expected.md5.toLowerCase(),
    crcVerified: !jpApplied && mainCrc32 === game.expected.crc32.toLowerCase(),
    patchStatus: main.returnValue as PatchResult['patchStatus'],
    jpApplied,
    size: final.byteLength,
  };

  reply({ type: 'patch-progress', id, stage: '完成', percent: 100 });
  // 注意：final 可能只是底层 ArrayBuffer 的一段视图（浏览器 Buffer 池），
  // 必须把 offset/length 一起传出去，否则下载会多出无关字节。
  const buffer = final.buffer as ArrayBuffer;
  reply(
    { type: 'patch-done', id, result, buffer, byteOffset: final.byteOffset, byteLength: final.byteLength },
    [buffer],
  );
}

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const { id } = req;
  try {
    if (req.type === 'inspect') {
      const result = await inspect(id, req.file);
      reply({ type: 'inspect-done', id, result });
      return;
    }
    await applyPatch(id, req);
  } catch (error) {
    reply({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
  }
};

// 供主线程确认 worker 已就绪
reply({ type: 'ready' });
