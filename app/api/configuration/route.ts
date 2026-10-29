import { asrServerState, configuration, failure, identity, realtimeAsrConfiguration, transcriptionAsrConfiguration } from '@/lib/server';
import { projectConfiguration } from '@/lib/project-configuration';

export async function GET(request: Request) {
  try {
    await identity(request);
    const asr = asrServerState();
    const speech = asr.mode === 'realtime' ? realtimeAsrConfiguration() : transcriptionAsrConfiguration();
    return Response.json(projectConfiguration(configuration(), speech, asr.mode), {
      headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
    });
  } catch (error) { return failure(error); }
}
