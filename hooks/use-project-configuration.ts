"use client";

import { useEffect, useRef, useState } from 'react';
import type { ProjectConfiguration } from '@/lib/project-configuration';

export function useProjectConfiguration(active: boolean) {
  const [configuration, setConfiguration] = useState<ProjectConfiguration | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncedAt, setSyncedAt] = useState(0);
  const [error, setError] = useState('');
  const refreshRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!active) return;
    let alive = true;
    let pending: AbortController | null = null;
    const refresh = async () => {
      if (!alive || pending || document.visibilityState === 'hidden') return;
      const controller = new AbortController();
      pending = controller;
      setSyncing(true);
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch('/api/configuration', { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
        const body = await response.json() as ProjectConfiguration & { error?: string };
        if (!response.ok) throw Error(body.error || '无法读取项目配置');
        if (!alive) return;
        setConfiguration(body);
        setSyncedAt(Date.now());
        setError('');
      } catch (cause) {
        if (alive) setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : '同步超时，稍后将自动重试');
      } finally {
        clearTimeout(timeout);
        if (pending === controller) pending = null;
        if (alive) setSyncing(false);
      }
    };
    refreshRef.current = refresh;
    void refresh();
    const interval = setInterval(() => void refresh(), 5000);
    const visible = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    window.addEventListener('focus', visible);
    window.addEventListener('online', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      alive = false;
      pending?.abort();
      clearInterval(interval);
      refreshRef.current = async () => {};
      window.removeEventListener('focus', visible);
      window.removeEventListener('online', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [active]);

  return { configuration, syncing, syncedAt, error, refresh: () => refreshRef.current() };
}
