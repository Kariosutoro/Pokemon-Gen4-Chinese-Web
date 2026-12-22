import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { marked } from 'marked';
import { VERSIONS, gamesByCode, type GamePatch, type PatchVersion } from './data/patches';
import type { InspectResult, PatchResult, WorkerRequest, WorkerResponse } from './lib/protocol';

type Theme = 'light' | 'dark';

const formatBytes = (n: number) => {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1024 / 1024).toFixed(1)} MiB`;
};

const Icon = ({ name }: { name: 'check' | 'warn' | 'down' | 'moon' | 'sun' | 'arrow' | 'file' }) => {
  const paths: Record<typeof name, ReactNode> = {
    check: <path d="M4 12.5 9.5 18 20 6.5" />,
    warn: <><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 9v5" /><circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none" /></>,
    down: <><path d="M12 3v13" /><path d="m6.5 11.5 5.5 5.5 5.5-5.5" /><path d="M4 21h16" /></>,
    moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />,
    sun: <><circle cx="12" cy="12" r="4.2" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" /></>,
    arrow: <><path d="M4 12h15" /><path d="m13 6 6 6-6 6" /></>,
    file: <><path d="M6 2h8l5 5v15H6z" /><path d="M14 2v5h5" /></>,
  };
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
};

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (percent: number, stage?: string) => void;
}

function usePatchWorker() {
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<number, Pending>());
  const idRef = useRef(0);

  useEffect(() => {
    const worker = new Worker(new URL('./patch.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'ready') return;
      const pending = pendingRef.current.get(msg.id);
      if (!pending) return;
      if (msg.type === 'inspect-progress') {
        pending.onProgress?.(msg.percent);
      } else if (msg.type === 'patch-progress') {
        pending.onProgress?.(msg.percent, msg.stage);
      } else {
        pendingRef.current.delete(msg.id);
        if (msg.type === 'error') pending.reject(new Error(msg.message));
        else if (msg.type === 'inspect-done') pending.resolve(msg.result);
        else if (msg.type === 'patch-done') pending.resolve(msg);
      }
    };
    worker.onerror = (e) => {
      pendingRef.current.forEach((p) => p.reject(new Error(e.message || '补丁引擎启动失败')));
      pendingRef.current.clear();
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const send = useCallback(<T,>(build: (id: number) => WorkerRequest, onProgress?: Pending['onProgress']): Promise<T> => {
    const worker = workerRef.current;
    if (!worker) return Promise.reject(new Error('补丁引擎尚未就绪，请稍候重试。'));
    const id = ++idRef.current;
    return new Promise<T>((resolve, reject) => {
      pendingRef.current.set(id, { resolve: resolve as (value: unknown) => void, reject, onProgress });
      worker.postMessage(build(id));
    });
  }, []);

  return { send };
}

export default function App() {
  const { send } = usePatchWorker();
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem('nds-wizard-theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [file, setFile] = useState<File | null>(null);
  const [inspect, setInspect] = useState<InspectResult | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectPercent, setInspectPercent] = useState(0);
  const [selectedTag, setSelectedTag] = useState<string>(VERSIONS.latest);
  const [useJp, setUseJp] = useState(false);
  const [patching, setPatching] = useState(false);
  const [patchStage, setPatchStage] = useState('');
  const [patchPercent, setPatchPercent] = useState(0);
  const [result, setResult] = useState<PatchResult | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('nds-wizard-theme', theme);
  }, [theme]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const version: PatchVersion = useMemo(
    () => VERSIONS.versions.find((v) => v.tag === selectedTag) ?? VERSIONS.versions[0],
    [selectedTag],
  );
  const game: GamePatch | null = useMemo(
    () => (inspect ? gamesByCode(version).get(inspect.gameCode) ?? null : null),
    [inspect, version],
  );
  const gameFromAnyVersion: GamePatch | undefined = useMemo(
    () => (inspect ? VERSIONS.versions[0].games.find((g) => g.gameCode === inspect.gameCode) : undefined),
    [inspect],
  );
  const sourceVerified = !!game && !!inspect && game.supportedMd5s.includes(inspect.md5);
  const effectiveJp = useJp && !!game?.hasJp;

  const resetOutput = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setDownloadUrl(null);
    setResult(null);
  }, []);

  const onFile = useCallback(async (selected: File | null) => {
    if (!selected) return;
    setError(null);
    resetOutput();
    setInspect(null);
    setFile(selected);
    setInspecting(true);
    setInspectPercent(0);
    setStep(1);
    try {
      const res = await send<InspectResult>((id) => ({ type: 'inspect', id, file: selected }), (p) => setInspectPercent(p));
      setInspect(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setInspecting(false);
    }
  }, [resetOutput, send]);

  const changeVersion = useCallback((tag: string) => {
    setSelectedTag(tag);
    resetOutput();
  }, [resetOutput]);

  const startPatch = useCallback(async () => {
    if (!file || !game) return;
    setError(null);
    resetOutput();
    const applyJp = useJp && game.hasJp;
    setPatching(true);
    setPatchPercent(0);
    setPatchStage('准备中…');
    try {
      const base = document.baseURI;
      const patchUrl = new URL(`patches/${game.patchFile}`, base).href;
      const jpPatchUrl = new URL(`patches/${game.jpPatchFile}`, base).href;
      const reply = await send<{ result: PatchResult; buffer: ArrayBuffer; byteOffset: number; byteLength: number }>(
        (id) => ({ type: 'patch', id, game, useJp: applyJp, patchUrl, jpPatchUrl }),
        (p, stage) => { setPatchPercent(p); if (stage) setPatchStage(stage); },
      );
      // 只取实际 ROM 字节，避免把底层 Buffer 池的多余字节写进下载文件
      const romBytes = new Uint8Array(reply.buffer, reply.byteOffset, reply.byteLength);
      const blob = new Blob([romBytes], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setDownloadUrl(url);
      setResult(reply.result);
      const suffix = applyJp ? '_日文名' : '';
      const a = document.createElement('a');
      a.href = url;
      a.download = `宝可梦${game.shortName}_简中汉化${version.tag}${suffix}.nds`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPatching(false);
    }
  }, [file, game, useJp, version.tag, resetOutput, send]);

  const steps = useMemo(() => [
    { n: 1 as const, label: '选择 ROM', hint: '识别游戏' },
    { n: 2 as const, label: '配置补丁', hint: '版本与选项' },
    { n: 3 as const, label: '生成 ROM', hint: '本地打补丁并下载' },
  ], []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="wrap topbar-inner">
          <div className="brand">
            <span className="brand-mark">NDS</span>
            <div>
              <h1>第四世代汉化补丁 · 一键向导</h1>
              <p className="brand-sub">钻石 / 珍珠 / 白金 / 心金 / 魂银　·　共 {VERSIONS.versions.length} 个补丁版本　·　最新 {VERSIONS.latest}</p>
            </div>
          </div>
          <div className="topbar-actions">
            <a className="btn btn-ghost btn-sm" href={VERSIONS.upstreamRelease} target="_blank" rel="noreferrer">补丁主页</a>
            <button className="btn btn-ghost btn-sm icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="切换深色模式">
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
          </div>
        </div>
      </header>

      <main className="wrap main">
        <div className="steps" role="navigation" aria-label="向导步骤">
          {steps.map((s, i) => (
            <div key={s.n} className="step-item">
              <button
                className={`step-btn ${step === s.n ? 'is-active' : ''} ${step > s.n ? 'is-done' : ''}`}
                disabled={s.n > step || patching || inspecting}
                onClick={() => setStep(s.n)}
              >
                <span className="step-num">{step > s.n ? <Icon name="check" /> : s.n}</span>
                <span className="step-text"><strong>{s.label}</strong><small>{s.hint}</small></span>
              </button>
              {i < steps.length - 1 && <span className="step-line" aria-hidden="true" />}
            </div>
          ))}
        </div>

        {step === 1 && (
          <section className="panel">
            <div className="panel-head">
              <span className="pill pill-blue">第 1 步 / 共 3 步</span>
              <h2>选择原版 ROM</h2>
              <p>把日版原版（或 2.0.0+ 汉化修正版）NDS ROM 拖进来。文件只在你的浏览器里处理，不会上传。</p>
            </div>

            <label
              className={`dropzone ${dragging ? 'is-dragging' : ''} ${inspecting ? 'is-busy' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); void onFile(e.dataTransfer.files[0] ?? null); }}
            >
              <input type="file" accept=".nds,application/octet-stream" onChange={(e) => void onFile(e.target.files?.[0] ?? null)} disabled={inspecting} />
              <span className="drop-icon"><Icon name={inspecting ? 'file' : 'down'} /></span>
              <strong>{inspecting ? '正在读取…' : file ? file.name : '点击选择，或把 .nds 拖到这里'}</strong>
              <small>{inspecting ? `已扫描 ${inspectPercent}%` : file ? `${formatBytes(file.size)}　·　点击可重新选择` : '支持钻石 / 珍珠 / 白金 / 心金 / 魂银（日版）'}</small>
              {inspecting && <span className="progress"><span style={{ width: `${inspectPercent}%` }} /></span>}
            </label>

            {inspect && (
              <div className={`result-card ${gameFromAnyVersion ? 'is-ok' : 'is-bad'}`}>
                <div className="result-title">
                  <span className="result-icon"><Icon name={gameFromAnyVersion ? 'check' : 'warn'} /></span>
                  <div>
                    <strong>{gameFromAnyVersion ? `已识别：${gameFromAnyVersion.name}` : `未识别的游戏（${inspect.gameCode || '未知'}）`}</strong>
                    <small>ROM 标题「{inspect.gameTitle}」　·　{formatBytes(inspect.size)}</small>
                  </div>
                </div>
                <dl className="kv">
                  <div><dt>Game Code</dt><dd><code>{inspect.gameCode || '----'}</code></dd></div>
                  <div><dt>源 ROM MD5</dt><dd><code className="break">{inspect.md5}</code></dd></div>
                  <div><dt>{version.tag} 白名单</dt><dd>{gameFromAnyVersion ? (sourceVerified ? <span className="tag tag-ok">已通过验证</span> : <span className="tag tag-warn">未通过（仍可继续）</span>) : '—'}</dd></div>
                </dl>
                {!gameFromAnyVersion && <p className="hint-text">本工具仅支持 {VERSIONS.versions[0].games.map((g) => g.gameCode).join(' / ')}。请确认选的是日版原版 ROM。</p>}
                {gameFromAnyVersion && !sourceVerified && (
                  <p className="hint-text">该 MD5 不在 {version.tag} 的白名单内，打补丁时可能被官方库判定为 MD5_MISMATCH，生成的 ROM 可能无法正常游戏。可在第 2 步换一个版本试试。</p>
                )}
              </div>
            )}

            <div className="panel-foot">
              <span className="privacy"><Icon name="check" /> ROM 全程留在本机，绝不上传</span>
              <button className="btn btn-primary" disabled={!gameFromAnyVersion || inspecting} onClick={() => setStep(2)}>下一步 <Icon name="arrow" /></button>
            </div>
          </section>
        )}

        {step === 2 && game && (
          <section className="panel">
            <div className="panel-head">
              <span className="pill pill-blue">第 2 步 / 共 3 步</span>
              <h2>配置补丁</h2>
              <p>已为你匹配《{game.name}》。可选择补丁版本（含历史版本），或叠加日文宝可梦名字补丁。</p>
            </div>

            <div className="version-bar">
              <label htmlFor="version-select">补丁版本</label>
              <select id="version-select" value={selectedTag} onChange={(e) => changeVersion(e.target.value)}>
                {VERSIONS.versions.map((v) => (
                  <option key={v.tag} value={v.tag}>
                    {v.tag}　·　{v.releaseDate}{v.tag === VERSIONS.latest ? '　·　（最新）' : ''}
                  </option>
                ))}
              </select>
              <button className="version-link" type="button" onClick={() => setShowNotes(true)}>查看版本说明</button>
            </div>

            <div className="config-grid">
              <div className="config-card" style={{ '--game-color': game.color } as CSSProperties}>
                <span className="config-badge">主补丁</span>
                <h3>{game.name}</h3>
                <p className="config-desc">最新官方译名 · 统一字符码表 · 可联机交换对战</p>
                <ul className="config-meta">
                  <li><span>补丁版本</span><strong>{version.tag}</strong></li>
                  <li><span>发布日期</span><strong>{version.releaseDate}</strong></li>
                  <li><span>作者</span><strong>Xzonn</strong></li>
                  <li><span>Game Code</span><code>{game.gameCode}</code></li>
                </ul>
              </div>

              <label className={`config-card toggle-card ${useJp ? 'is-on' : ''} ${!game.hasJp ? 'is-disabled' : ''}`}>
                <span className="config-badge">可选项</span>
                <div className="toggle-row">
                  <h3>日文宝可梦名字补丁</h3>
                  <input type="checkbox" checked={useJp && game.hasJp} disabled={!game.hasJp} onChange={(e) => setUseJp(e.target.checked)} />
                  <span className="switch" aria-hidden="true" />
                </div>
                {game.hasJp ? (
                  <>
                    <p className="config-desc">在主补丁基础上，把宝可梦的名字恢复为日文，其余汉化内容保持不变。由上游补丁包提供。</p>
                    <p className="hint-text">注意：叠加后将无法与官方基准校验值比对，界面仍会显示实际生成的校验值。</p>
                  </>
                ) : (
                  <p className="config-desc">该历史版本（{version.tag}）的上游压缩包未附带日文名补丁，此选项不可用。</p>
                )}
              </label>
            </div>

            <div className="panel-foot">
              <button className="btn btn-ghost" onClick={() => setStep(1)} disabled={patching}>上一步</button>
              <button className="btn btn-primary" onClick={() => { setError(null); setStep(3); }}>下一步 <Icon name="arrow" /></button>
            </div>
          </section>
        )}

        {step === 3 && game && (
          <section className="panel">
            <div className="panel-head">
              <span className="pill pill-blue">第 3 步 / 共 3 步</span>
              <h2>生成 ROM</h2>
              <p>在后台线程本地打补丁，完成后自动下载。补丁已随网页部署，无需联网查找。</p>
            </div>

            <div className="summary">
              <div><span>游戏</span><strong>{game.name}</strong></div>
              <div><span>补丁版本</span><strong>{version.tag}</strong></div>
              <div><span>ROM</span><strong className="break">{file?.name}</strong></div>
              <div><span>日文名补丁</span><strong>{effectiveJp ? '已启用' : '未启用'}</strong></div>
            </div>

            {!result && !patching && (
              <button className="btn btn-primary btn-huge" onClick={() => void startPatch()}><Icon name="down" /> 开始生成并下载</button>
            )}

            {patching && (
              <div className="working">
                <div className="working-head"><strong>{patchStage}</strong><span>{patchPercent}%</span></div>
                <span className="progress progress-lg"><span style={{ width: `${patchPercent}%` }} /></span>
                <p className="hint-text">NDS ROM 通常 64–128 MiB，请保持页面打开，不要关闭标签页。</p>
              </div>
            )}

            {result && (
              <div className="result-card is-ok done-card">
                <div className="result-title">
                  <span className="result-icon"><Icon name="check" /></span>
                  <div>
                    <strong>生成完成，已开始下载</strong>
                    <small>{formatBytes(result.size)}　·　{effectiveJp ? '含日文名补丁' : '标准汉化版'}</small>
                  </div>
                </div>
                <dl className="kv">
                  <div><dt>输出 MD5</dt><dd><code className="break">{result.outputMd5}</code></dd></div>
                  <div><dt>输出 CRC32</dt><dd><code>{result.outputCrc32}</code></dd></div>
                  {!effectiveJp && (
                    <>
                      <div><dt>与 {version.tag} 官方 MD5 比对</dt><dd>{game.expected.md5 ? (result.md5Verified ? <span className="tag tag-ok">一致 ✓</span> : <span className="tag tag-warn">不一致</span>) : <span className="tag tag-warn">该版本未提供</span>}</dd></div>
                      <div><dt>与 {version.tag} 官方 CRC32 比对</dt><dd>{game.expected.crc32 ? (result.crcVerified ? <span className="tag tag-ok">一致 ✓</span> : <span className="tag tag-warn">不一致</span>) : <span className="tag tag-warn">该版本未提供</span>}</dd></div>
                    </>
                  )}
                </dl>
                {result.patchStatus === 'MD5_MISMATCH' && (
                  <p className="hint-text">官方库提示源 ROM MD5 未命中白名单，请核对输出校验值或换一个补丁版本。</p>
                )}
                {downloadUrl && <a className="btn btn-primary" href={downloadUrl} download={`宝可梦${game.shortName}_简中汉化${version.tag}${effectiveJp ? '_日文名' : ''}.nds`}><Icon name="down" /> 重新下载</a>}
              </div>
            )}

            <div className="panel-foot">
              <button className="btn btn-ghost" onClick={() => { setStep(2); resetOutput(); }} disabled={patching}>上一步</button>
              {result && <button className="btn btn-ghost" onClick={() => { setStep(1); setFile(null); setInspect(null); setUseJp(false); resetOutput(); }}>处理另一个 ROM</button>}
            </div>
          </section>
        )}

        {error && (
          <div className="error-box" role="alert">
            <Icon name="warn" />
            <div><strong>出错了</strong><p>{error}</p></div>
            <button className="btn btn-sm" onClick={() => setError(null)}>关闭</button>
          </div>
        )}
      </main>

      {showNotes && (
        <div className="modal-backdrop" role="presentation" onClick={() => setShowNotes(false)}>
          <div className="notes-modal" role="dialog" aria-modal="true" aria-labelledby="notes-title" onClick={(e) => e.stopPropagation()}>
            <div className="notes-head">
              <div>
                <h2 id="notes-title">版本说明 · {version.tag}</h2>
                <p>{version.releaseDate}　·　发布自上游 Xzonn</p>
              </div>
              <button className="btn btn-sm icon-btn" type="button" onClick={() => setShowNotes(false)} aria-label="关闭窗口">✕</button>
            </div>
            <div
              className="notes-body markdown"
              dangerouslySetInnerHTML={{ __html: marked.parse(version.releaseNotes || '_该版本暂无发布说明。_') as string }}
            />
            <div className="notes-foot">
              <a className="btn btn-ghost btn-sm" href={version.releaseUrl} target="_blank" rel="noreferrer">在 GitHub 查看原文 ↗</a>
              <button className="btn btn-primary btn-sm" type="button" onClick={() => setShowNotes(false)}>关闭</button>
            </div>
          </div>
        </div>
      )}

      <footer className="footer wrap">
        <p>补丁版权归上游作者所有，采用 {VERSIONS.license}。本网页不含任何 ROM，仅提供本地补丁应用。</p>
        <p>补丁数据自动同步自 <a href={VERSIONS.upstreamRelease} target="_blank" rel="noreferrer">{VERSIONS.upstreamRepo}</a>（共 {VERSIONS.versions.length} 个版本，同步于 {VERSIONS.syncedAt}）</p>
      </footer>
    </div>
  );
}
