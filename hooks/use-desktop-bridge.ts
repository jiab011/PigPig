"use client";

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const getSnapshot = () => window.pigDesktop;
const getServerSnapshot = () => undefined;

export function useDesktopBridge() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
