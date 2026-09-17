declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    AI_API_KEY?: string;
    AI_BASE_URL?: string;
    AI_MODEL?: string;
    ASR_API_KEY?: string;
    ASR_BASE_URL?: string;
    ASR_MODEL?: string;
    ASR_REALTIME_API_KEY?: string;
    ASR_REALTIME_BASE_URL?: string;
    ASR_REALTIME_MODEL?: string;
  }
}
