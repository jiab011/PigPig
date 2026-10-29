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
      if (!alive || pending) return;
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
        if (alive) setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : '读取超时，请点击刷新配置重试');
      } finally {
        clearTimeout(timeout);
        if (pending === controller) pending = null;
        if (alive) setSyncing(false);
      }
    };
    refreshRef.current = refresh;
    void refresh();
    return () => {
      alive = false;
      pending?.abort();
      refreshRef.current = async () => {};
    };
  }, [active]);

  return { configuration, syncing, syncedAt, error, refresh: () => refreshRef.current() };
}
