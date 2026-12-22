#!/usr/bin/env python3
"""从上游 Release 同步 NDS 第四世代汉化补丁到本静态网页（支持历史版本）。

云端运行（GitHub Actions）与本地运行均可。仅依赖 Python 标准库。

用法：
    python tools/update_patches.py            # 增量同步：只拉取缺失的版本
    python tools/update_patches.py --force    # 强制重新拉取所有版本
    python tools/update_patches.py --latest   # 只确保最新版存在（快速检查）

行为：
  1. 通过 GitHub API 列出上游全部 Release，筛选 v2.x（nitro-patcher 兼容格式）
  2. 逐个版本下载 zip，提取 5 个主补丁 + 3 个日文名补丁到 public/patches/<tag>/
  3. 从 xzp 的 metadata.json / md5.txt 与 Release 说明解析源校验白名单与输出校验值
  4. 生成 src/data/versions.json 与 patches.js（版本清单，不含补丁二进制）
  5. 已存在的版本默认跳过，实现增量；--force 则全部重新提取
"""

from __future__ import annotations

import argparse
import datetime as dt
import io
import json
import re
import ssl
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSIONS_PATH = ROOT / "src" / "data" / "versions.json"
PATCH_ROOT = ROOT / "public" / "patches"
JS_PATH = ROOT / "patches.js"

REPO = "Xzonn/PokemonChineseTranslationRevise"
API_RELEASES = f"https://api.github.com/repos/{REPO}/releases?per_page=100"
UA = "nds-gen4-patch-wizard-sync/2.0"

MAIN_PATTERNS = {
    "diamond": "钻石", "pearl": "珍珠", "platinum": "白金",
    "heartgold": "心金", "soulsilver": "魂银",
}
JP_PATTERNS = {
    "jp-diamond-pearl.xzp": "钻石珍珠",
    "jp-platinum.xzp": "白金",
    "jp-heartgold-soulsilver.xzp": "心金魂银",
}
JP_BY_GAME = {
    "diamond": "jp-diamond-pearl.xzp", "pearl": "jp-diamond-pearl.xzp",
    "platinum": "jp-platinum.xzp", "heartgold": "jp-heartgold-soulsilver.xzp",
    "soulsilver": "jp-heartgold-soulsilver.xzp",
}
CODE_BY_ID = {
    "diamond": "ADAJ", "pearl": "APAJ", "platinum": "CPUJ",
    "heartgold": "IPKJ", "soulsilver": "IPGJ",
}
SHORT_BY_ID = dict(MAIN_PATTERNS)
COLOR_BY_ID = {
    "diamond": "#e63946", "pearl": "#457b9d", "platinum": "#7b6cf0",
    "heartgold": "#e9a100", "soulsilver": "#6c8ea8",
}
PATCH_ID_BY_CODE = {
    "diamond": "xzonn-ADAJ", "pearl": "xzonn-APAJ", "platinum": "xzonn-CPUJ",
    "heartgold": "xzonn-IPKJ", "soulsilver": "xzonn-IPGJ",
}
VERSION_RE = re.compile(r"^v2\.\d+\.\d+")


def _opener(verify: bool = True) -> urllib.request.OpenerDirector:
    ctx = ssl.create_default_context() if verify else ssl._create_unverified_context()  # noqa: SLF001
    return urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))


def _fetch(url: str, label: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with _opener().open(req, timeout=180) as res:
            return res.read()
    except ssl.SSLError:
        with _opener(verify=False).open(req, timeout=180) as res:
            print(f"[warn] {label} 使用跳过证书校验的方式下载", file=sys.stderr)
            return res.read()


def _fetch_json(url: str, label: str):
    return json.loads(_fetch(url, label).decode("utf-8"))


def _read_xzp_text(data: bytes, suffix: str) -> str | None:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            for name in zf.namelist():
                if name.endswith(suffix):
                    return zf.read(name).decode("utf-8", "replace")
    except zipfile.BadZipFile:
        pass
    return None


def _parse_checksums(body: str) -> dict[str, dict[str, str]]:
    """解析 Release 说明里的输出校验值，兼容表格与列表两种格式。"""
    out: dict[str, dict[str, str]] = {}
    table = re.compile(
        r"\|\s*《([^》]+)》\s*\|\s*`?([0-9a-fA-F]{8})`?\s*\|\s*`?([0-9a-fA-F]{32})`?\s*\|\s*`?([0-9a-fA-F]{40})`?"
    )
    for m in table.finditer(body):
        out[m.group(1)] = {"crc32": m.group(2).lower(), "md5": m.group(3).lower(), "sha1": m.group(4).lower()}
    lines = body.splitlines()
    for i, line in enumerate(lines):
        m = re.match(r"\s*-\s*《([^》]+)》\s*[：:]", line)
        if not m:
            continue
        block = "\n".join(lines[i : i + 5])
        crc = re.search(r"CRC32[：:]?\s*`?([0-9a-fA-F]{8})`?", block, re.I)
        md5 = re.search(r"MD5[：:]?\s*`?([0-9a-fA-F]{32})`?", block, re.I)
        sha = re.search(r"SHA-1[：:]?\s*`?([0-9a-fA-F]{40})`?", block, re.I)
        if crc and md5:
            entry = {"crc32": crc.group(1).lower(), "md5": md5.group(1).lower()}
            if sha:
                entry["sha1"] = sha.group(1).lower()
            out.setdefault(m.group(1), entry)
    return out


def _parse_source_md5(body: str) -> dict[str, str]:
    """解析日版原版 ROM MD5（仅匹配列表行，避开输出校验表格）。"""
    out: dict[str, str] = {}
    for line in body.splitlines():
        if not line.lstrip().startswith("-") or "](" not in line:
            continue
        m = re.search(r"《([^》]+)》[^\n]*?`([0-9a-fA-F]{32})`", line)
        if m:
            out[m.group(1)] = m.group(2).lower()
    return out


def _parse_release_notes(body: str, tag: str) -> str:
    """从 Release 说明的『版本发布说明』章节提取当前版本对应的更新条目。

    只保留该版本自身的子项（如 v2.2.1 的「修复拼音输入法的光标处理…」），
    不照搬整篇发布说明，避免网页弹窗内容冗长。上游格式变化时返回空串。
    """
    if not body:
        return ""
    m = re.search(r"##\s*版本发布说明\s*\n(.*?)(?=\n##\s|\Z)", body, re.S)
    if not m:
        return ""
    ver = re.sub(r"^v", "", tag)
    items: list[str] = []
    collecting = False
    for line in m.group(1).splitlines():
        top = re.match(r"^-\s*(\d+(?:\.\d+)+)\s*[（(]", line)
        if top:
            collecting = top.group(1) == ver
            continue
        if collecting:
            sub = re.match(r"^\s{2,}-\s+(.*)$", line)
            if sub:
                items.append(sub.group(1).strip())
            elif line.strip():
                break
    return "\n".join(f"- {x}" for x in items)


def _version_key(tag: str) -> tuple[int, ...]:
    return tuple(int(n) for n in re.findall(r"\d+", tag)[:3])


def _list_releases() -> list[dict]:
    all_releases: list[dict] = []
    page = 1
    while True:
        batch = _fetch_json(f"{API_RELEASES}&page={page}", "Release 列表")
        if not isinstance(batch, list) or not batch:
            break
        all_releases.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    return all_releases


def _compatible_releases(releases: list[dict], latest_only: bool = False) -> list[dict]:
    """筛选 v2.x 且带完整 zip 的 Release；按版本号降序。"""
    out = []
    for r in releases:
        tag = r.get("tag_name", "")
        if not VERSION_RE.match(tag) or r.get("draft"):
            continue
        if not any(a["name"].startswith("PokemonChineseTranslationRevise") and a["name"].endswith(".zip")
                   for a in r.get("assets", [])):
            continue
        out.append(r)
    out.sort(key=lambda r: _version_key(r["tag_name"]), reverse=True)
    return out[:1] if latest_only else out


def _version_complete(tag: str) -> bool:
    d = PATCH_ROOT / tag
    if not d.is_dir():
        return False
    # 日文名补丁在部分历史版本（如 v2.0.0）中不存在，仅主补丁为必需
    needed = [f"{gid}.xzp" for gid in MAIN_PATTERNS]
    return all((d / n).is_file() and (d / n).stat().st_size > 0 for n in needed)


def _extract_release(release: dict) -> list[dict]:
    """下载并提取一个版本的补丁，返回该版本的游戏元数据列表。"""
    tag = release["tag_name"]
    d = PATCH_ROOT / tag
    d.mkdir(parents=True, exist_ok=True)
    asset = next(a for a in release["assets"]
                 if a["name"].startswith("PokemonChineseTranslationRevise") and a["name"].endswith(".zip"))
    print(f"  下载 {asset['name']}（{asset['size']/1024/1024:.1f} MiB）")
    archive = _fetch(asset["browser_download_url"], asset["name"])
    with zipfile.ZipFile(io.BytesIO(archive)) as zf:
        names = zf.namelist()
        for gid, keyword in MAIN_PATTERNS.items():
            src = next((n for n in names if n.endswith(".xzp") and keyword in n and "_J" not in n), None)
            if not src:
                raise RuntimeError(f"{tag}: 找不到《{keyword}》主补丁")
            (d / f"{gid}.xzp").write_bytes(zf.read(src))
        jp_zip = next((n for n in names if "日文" in n and n.endswith(".zip")), None)
        if jp_zip:
            with zipfile.ZipFile(io.BytesIO(zf.read(jp_zip))) as jzf:
                for target, keyword in JP_PATTERNS.items():
                    src = next((n for n in jzf.namelist() if n.endswith(".xzp") and keyword in n), None)
                    if not src:
                        print(f"  [warn] {tag}: 日文包中缺少 {keyword}，该游戏将不可叠加日文名补丁", file=sys.stderr)
                        continue
                    (d / target).write_bytes(jzf.read(src))
        else:
            print(f"  [warn] {tag}: 该版本未提供日文名补丁", file=sys.stderr)

    body = release.get("body") or ""
    checksums = _parse_checksums(body)
    source_md5 = _parse_source_md5(body)

    games = []
    for gid, keyword in MAIN_PATTERNS.items():
        has_jp = (d / JP_BY_GAME[gid]).is_file()
        data = (d / f"{gid}.xzp").read_bytes()
        md5_txt = _read_xzp_text(data, "md5.txt") or ""
        whitelist = [
            line.strip().lower()
            for line in md5_txt.splitlines()
            if line.strip() and not line.strip().startswith("#")
            and re.fullmatch(r"[0-9a-fA-F]{32}", line.strip())
        ]
        meta_txt = _read_xzp_text(data, "metadata.json")
        patch_id = PATCH_ID_BY_CODE[gid]
        if meta_txt:
            try:
                patch_id = json.loads(meta_txt).get("id") or patch_id
            except json.JSONDecodeError:
                pass
        expected = checksums.get(keyword, {})
        if not expected:
            print(f"  [warn] {tag}《{keyword}》未解析到输出校验值，比对该版本将跳过", file=sys.stderr)
        games.append({
            "id": gid,
            "name": f"宝可梦 {keyword}",
            "shortName": SHORT_BY_ID[gid],
            "gameCode": CODE_BY_ID[gid],
            "patchFile": f"{tag}/{gid}.xzp",
            "jpPatchFile": f"{tag}/{JP_BY_GAME[gid]}",
            "hasJp": has_jp,
            "patchId": patch_id,
            "sourceMd5": source_md5.get(keyword, whitelist[0] if whitelist else ""),
            "supportedMd5s": whitelist,
            "expected": {
                "crc32": expected.get("crc32", ""),
                "md5": expected.get("md5", ""),
                "sha1": expected.get("sha1", ""),
            },
            "color": COLOR_BY_ID[gid],
        })
    return games


def _load_existing() -> dict[str, list[dict]]:
    if not VERSIONS_PATH.exists():
        return {}
    try:
        data = json.loads(VERSIONS_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    return {v["tag"]: v.get("games", []) for v in data.get("versions", [])}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="强制重新拉取所有版本")
    ap.add_argument("--latest", action="store_true", help="只确保最新版存在")
    args = ap.parse_args()

    print("[1/4] 列出上游 Release")
    releases = _compatible_releases(_list_releases(), latest_only=args.latest)
    print(f"  兼容版本（v2.x）：{[r['tag_name'] for r in releases]}")

    existing = {} if args.force else _load_existing()
    print("[2/4] 提取补丁")
    games_by_tag: dict[str, list[dict]] = {}
    for r in releases:
        tag = r["tag_name"]
        if tag in existing and _version_complete(tag):
            print(f"  {tag} 已存在，跳过")
            games_by_tag[tag] = existing[tag]
        else:
            print(f"  {tag} 需要提取")
            games_by_tag[tag] = _extract_release(r)

    print("[3/4] 生成版本清单")
    versions = []
    for r in releases:
        tag = r["tag_name"]
        versions.append({
            "tag": tag,
            "releaseDate": (r.get("published_at") or "")[:10],
            "releaseUrl": f"https://github.com/{REPO}/releases/tag/{tag}",
            "releaseNotes": _parse_release_notes(r.get("body") or "", tag),
            "games": games_by_tag[tag],
        })
    manifest = {
        "latest": versions[0]["tag"] if versions else "",
        "syncedAt": dt.date.today().isoformat(),
        "upstreamRepo": REPO,
        "upstreamRelease": f"https://github.com/{REPO}/releases/latest",
        "upstreamHomepage": "https://xzonn.top/PokemonChineseTranslationRevise/",
        "license": "CC BY-NC-SA 3.0（补丁本体） / GPLv3（构建代码）",
        "versions": versions,
    }
    text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    VERSIONS_PATH.parent.mkdir(parents=True, exist_ok=True)
    VERSIONS_PATH.write_text(text, encoding="utf-8")
    JS_PATH.write_text(
        "// 自动生成，请勿手动修改；由 tools/update_patches.py 维护。\n"
        "export const VERSIONS = " + text + "\n",
        encoding="utf-8",
    )

    print("[4/4] 完成")
    print(f"  版本数：{len(versions)}，最新版：{manifest['latest']}")
    print(f"  补丁目录：{PATCH_ROOT}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001
        print(f"[error] 同步失败：{exc}", file=sys.stderr)
        raise SystemExit(1)
