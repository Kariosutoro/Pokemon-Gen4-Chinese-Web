/**
 * 补丁引擎冒烟测试：不依赖真实 ROM。
 * 验证 versions.json 中全部版本的补丁均可被 nitro-patcher 解析并应用，
 * 且生成的字节与库返回的校验值一致。
 *
 * 运行：node tools/smoke_test.mjs
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { readPatchInfo, patchBuffer, inspectRom } from 'nitro-patcher/browser';
import manifest from '../src/data/versions.json' with { type: 'json' };

const PATCH_ROOT = new URL('../public/patches/', import.meta.url);
const read = (rel) => new Uint8Array(fs.readFileSync(new URL(rel, PATCH_ROOT)));
const md5 = (b) => crypto.createHash('md5').update(Buffer.from(b.buffer, b.byteOffset, b.byteLength)).digest('hex');

// 构造最小合法 NDS ROM（仅验证引擎，不验证游戏功能）
const rom = new Uint8Array(16 * 1024 * 1024);
const dv = new DataView(rom.buffer);
const w32 = (o, v) => dv.setUint32(o, v, true);
const w16 = (o, v) => dv.setUint16(o, v, true);
for (let i = 0; i < 12; i++) rom[i] = 0x20;
'ADAJ'.split('').forEach((c, i) => { rom[0x0c + i] = c.charCodeAt(0); });
w32(0x20, 0x4000); w32(0x24, 0x1000);
w32(0x30, 0x6000); w32(0x34, 0x1000);
w32(0x40, 0x8000); w32(0x44, 0x0010);
w32(0x48, 0x9000); w32(0x4c, 0x0008);
w32(0x68, 0xa000); w32(0x84, 0x4000);
w32(0x8000, 0x08); w16(0x8004, 0); w16(0x8006, 1); rom[0x8008] = 0;
w32(0x9000, 0); w32(0x9004, 0);

let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
};

check('合成 ROM 识别', inspectRom(rom).gameCode === 'ADAJ');

for (const version of manifest.versions) {
  for (const g of version.games) {
    const label = `${version.tag}/${g.id}`;
    try {
      // 早期版本（v2.0.0）的 xzp 无 metadata.json，metadata 为可选
      const meta = readPatchInfo(read(g.patchFile)).metadata;
      check(`${label} metadata`, meta === null || !!meta.id, meta ? `id=${meta.id}` : '无元数据（早期格式）');
      const out = patchBuffer(rom, read(g.patchFile));
      check(`${label} patchBuffer`, out.buffer.byteLength > 0, `${out.buffer.byteLength} bytes`);
      check(`${label} 校验值自洽`, md5(out.buffer) === out.outputMd5.toLowerCase());
      if (g.hasJp) {
        const jp = patchBuffer(rom, read(g.jpPatchFile));
        check(`${label} 日文名补丁`, jp.buffer.byteLength > 0, `${jp.buffer.byteLength} bytes`);
        check(`${label} 日文补丁校验自洽`, md5(jp.buffer) === jp.outputMd5.toLowerCase());
      }
    } catch (e) {
      check(label, false, e.message);
    }
  }
}

console.log(failed === 0 ? '\n全部通过。' : `\n${failed} 项失败。`);
process.exit(failed === 0 ? 0 : 1);
