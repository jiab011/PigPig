export type Message = { id: string; question: string; answer: string; source: string; time: string };
export type Transcript = {
  id: string;
  text: string;
  speaker: 'me' | 'interviewer' | 'phone' | 'manual';
  time: string;
  originalText?: string;
  correction?: 'pending' | 'corrected' | 'unchanged' | 'failed';
  correctionNote?: string;
};
export type InterviewMethod = 'computer' | 'phone';
export type Session = { id: string; title: string; role: string; company: string; jobDescription?: string; language: string; codingLanguage?: string; mode: 'interview' | 'mock' | 'written'; interviewMethod?: InterviewMethod; resumeId: string; knowledgeIds: string[]; createdAt: string; duration: number; status: 'ready' | 'active' | 'complete'; messages: Message[]; transcripts?: Transcript[] };
export type Document = { id: string; name: string; content: string; kind: 'resume' | 'knowledge'; updatedAt: string; tags: string };
export type AppData = { sessions: Session[]; documents: Document[] };
export type TrashRecord = {
  id: string;
  kind: keyof AppData;
  name: string;
  type: Session['mode'] | Document['kind'];
  deletedAt: string;
};
export const emptyData: AppData = { sessions: [], documents: [] };
