import { useState } from 'react';
import { unwrap } from '../shared/model';

const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * The local Surfing run log, in the model settings: how big it is, its folder (so a tester can send it to us),
 * and deleting it. Clearing asks once more in place.
 */
export function RunLogSettings() {
  const [info, setInfo] = useState<{ records: number; bytes: number } | null>(null),
    [confirming, setConfirming] = useState(false),
    [note, setNote] = useState('');
  async function refresh() {
    try {
      setInfo(unwrap(await window.enlumor.getRunLog()));
    } catch {
      setNote('读不到运行记录。');
    }
  }
  async function act(run: () => Promise<void>) {
    setNote('');
    try {
      await run();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <details
      className="ai-advanced ai-runlog"
      onToggle={(event) => {
        if ((event.currentTarget as HTMLDetailsElement).open) void refresh();
        else setConfirming(false);
      }}
    >
      <summary>运行记录</summary>
      <p>
        {
          '每次 Surfing 请求在这台电脑上记一行：用了哪个模型、哪些参数、多少用量、花了多久、哪一步出错。不记论文、问题、回答、地址和密钥。'
        }
      </p>
      <p aria-label="运行记录大小">
        {info ? (info.records ? `共 ${info.records} 条，${size(info.bytes)}` : '还没有记录') : '读取中…'}
      </p>
      <div className="ai-runlog-actions">
        <button type="button" onClick={() => void act(async () => unwrap(await window.enlumor.openRunLogFolder()))}>
          打开所在文件夹
        </button>
        {confirming ? (
          <>
            <button
              type="button"
              className="danger"
              onClick={() =>
                void act(async () => {
                  unwrap(await window.enlumor.clearRunLog());
                  setConfirming(false);
                  await refresh();
                  setNote('运行记录已删除');
                })
              }
            >
              确认删除
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              取消
            </button>
          </>
        ) : (
          <button type="button" disabled={!info?.records} onClick={() => setConfirming(true)}>
            清除
          </button>
        )}
      </div>
      {note && <p role="status">{note}</p>}
    </details>
  );
}
