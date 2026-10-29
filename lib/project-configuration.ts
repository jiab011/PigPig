import type { AsrMode } from './asr';

export type ServiceDefaults = { baseUrl: string; model: string };
export type ServerDefaults = { ai?: ServiceDefaults; asr?: ServiceDefaults };
export type ProjectConfiguration = {
  aiReady: boolean;
  asrReady: boolean;
  asrMode: AsrMode | null;
  defaults: ServerDefaults;
};

type Service = { key?: string; base: string; model: string };

// Settings only need URLs, model names and readiness. Keep all project keys on
// the server even for authenticated requests.
export function projectConfiguration(ai: Service, speech: Service, mode: AsrMode | null): ProjectConfiguration {
  const fields = (service: Service): ServiceDefaults => ({ baseUrl: service.base, model: service.model });
  return { aiReady: Boolean(ai.key), asrReady: mode !== null, asrMode: mode,
    defaults: { ai: fields(ai), ...(mode ? { asr: fields(speech) } : {}) } };
}
