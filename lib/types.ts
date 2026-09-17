export type Message = { id: string; question: string; answer: string; source: string; time: string };
export type Session = { id: string; title: string; role: string; company: string; language: string; mode: 'interview' | 'mock' | 'written'; resumeId: string; knowledgeIds: string[]; createdAt: string; duration: number; status: 'ready' | 'active' | 'complete'; messages: Message[] };
export type Document = { id: string; name: string; content: string; kind: 'resume' | 'knowledge'; updatedAt: string; tags: string };
export type AppData = { sessions: Session[]; documents: Document[] };
export const emptyData: AppData = { sessions: [], documents: [] };
