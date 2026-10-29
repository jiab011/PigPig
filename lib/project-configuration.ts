import type { AsrMode } from './asr';

export type ServiceDefaults = { baseUrl: string; model: string; apiKey?: string };
export type ServerDefaults = { ai?: ServiceDefaults; asr?: ServiceDefaults };
export type ProjectConfiguration = {
  aiReady: boolean;
  asrReady: boolean;
  asrMode: AsrMode | null;
  defaults: ServerDefaults;
};

type Service = { key?: string; base: string; model: string };

// Only return the effective AI/ASR configuration. Account and deployment
// credentials are unrelated to this settings page and are never included.
export function projectConfiguration(ai: Service, speech: Service, mode: AsrMode | null): ProjectConfiguration {
  const fields = (service: Service): ServiceDefaults => ({ baseUrl: service.base, model: service.model, apiKey: service.key || '' });
  return { aiReady: Boolean(ai.key), asrReady: mode !== null, asrMode: mode,
    defaults: { ai: fields(ai), ...(mode ? { asr: fields(speech) } : {}) } };
}
