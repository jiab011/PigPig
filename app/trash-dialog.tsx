"use client";

import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { TrashRecord } from '@/lib/types';

const labels = { interview: '面试', mock: '模拟面试', written: '笔试', resume: '简历', knowledge: '知识资料' };
const deletedDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

export default function TrashDialog({ onRestore }: { onRestore: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogTrigger asChild><button type="button" className="secondary"><Trash2 size={16} />回收站</button></DialogTrigger>
    <DialogContent className="app-dialog" showCloseButton={!busy}>
      <DialogTitle>回收站</DialogTitle>
      <DialogDescription>可逐条恢复或永久删除。</DialogDescription>
      {open && <TrashList busy={busy} onBusy={setBusy} onRestore={onRestore} />}
    </DialogContent>
  </Dialog>;
}

function TrashList({ busy, onBusy, onRestore }: { busy: boolean; onBusy: (value: boolean) => void; onRestore: () => Promise<void> }) {
  const [records, setRecords] = useState<TrashRecord[] | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [confirmKey, setConfirmKey] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/data?trash=1', { cache: 'no-store', signal: controller.signal });
        const result = await response.json() as { records: TrashRecord[]; error?: string };
        if (!response.ok) throw Error(result.error);
        setRecords(result.records);
      } catch {
        if (!controller.signal.aborted) setError('回收站加载失败，请重试。');
      }
    }
    void load();
    return () => controller.abort();
  }, [refresh]);

  async function update(record: TrashRecord, action: 'restore-record' | 'purge-record') {
    onBusy(true);
    try {
      const response = await fetch('/api/data', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, kind: record.kind, id: record.id }),
      });
      if (response.ok || response.status === 404) {
        setRecords(current => current?.filter(item => item.kind !== record.kind || item.id !== record.id) ?? null);
        setConfirmKey('');
      }
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        throw Error(result.error || '操作失败，请重试。');
      }
      if (action === 'restore-record') await onRestore();
      toast.success(action === 'restore-record' ? '已恢复' : '已永久删除');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败，请重试。');
    } finally {
      onBusy(false);
    }
  }

  if (error) return <div className="trash-state">
    <p role="alert">{error}</p>
    <button type="button" className="secondary" onClick={() => { setError(''); setRefresh(value => value + 1); }}>重试</button>
  </div>;
  if (!records) return <p className="trash-state" role="status">正在加载…</p>;
  if (!records.length) return <p className="trash-state" role="status">回收站为空</p>;

  return <ul className="trash-list" aria-busy={busy}>
    {records.map(record => {
      const key = `${record.kind}:${record.id}`;
      return <li key={key} className="trash-row">
        <div className="trash-record">
          <strong>{record.name}</strong>
          <span>{labels[record.type]} · <time dateTime={record.deletedAt}>{deletedDate.format(new Date(record.deletedAt))}</time></span>
        </div>
        {confirmKey === key ? <div className="trash-confirm">
          <p role="status">永久删除后无法恢复。</p>
          <div className="trash-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmKey('')}>取消</button>
            <button type="button" className="secondary danger" disabled={busy} onClick={() => void update(record, 'purge-record')}>确认删除</button>
          </div>
        </div> : <div className="trash-actions">
          <button type="button" className="secondary" disabled={busy} aria-label={`恢复 ${record.name}`} onClick={() => void update(record, 'restore-record')}>恢复</button>
          <button type="button" className="secondary danger" disabled={busy} aria-label={`永久删除 ${record.name}`} onClick={() => setConfirmKey(key)}>永久删除</button>
        </div>}
      </li>;
    })}
  </ul>;
}
