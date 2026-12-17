export interface Profile {
  name: string;
  branch: string;
  updatedAt?: string;
}

export interface Exam {
  date: string;
  name: string;
  course: string;
  time: string;
}

export interface MissionTask {
  id: string;
  title: string;
  subject: string;
  date: string;
  stage: string;
  mins: number;
  done: boolean;
  generated: boolean;
  resourceIds?: string[];
  updatedAt?: string;
}

export interface Integrations {
  calendar: boolean;
  ai: boolean;
  reminders: boolean;
}

export interface ChatMessage {
  id: string;
  who: 'user' | 'bot';
  text: string;
  createdAt: string;
}

export interface ArchiveFileMeta {
  id: string;
  name: string;
  subject: string;
  module: string;
  topic: string;
  mimeType: string;
  size: number;
  description: string;
  tags: string[];
  uploadedAt: string;
  notes: string;
  revised: boolean;
  revisedAt?: string;
  sha256?: string;
}

export interface StudySession {
  id: string;
  date: string;
  subject: string;
  mins: number;
  startedAt: string;
  endedAt: string;
  notes?: string;
}

export interface StudyNote {
  id: string;
  date: string;
  subject: string;
  title: string;
  content: string;
  updatedAt: string;
}

export interface MissionState {
  profile: Profile | null;
  exams: Exam[];
  tasks: MissionTask[];
  protocol: 'default' | 'custom';
  prepStart: string;
  dailyHours: number;
  integrations: Integrations;
  chat: ChatMessage[];
  tarsIntroCompleted?: boolean;
  tarsHumour?: number;
  tarsHonesty?: number;
  /** Study material pinned to a calendar day (ISO date → material refs). */
  dayMaterials?: Record<string, string[]>;
  /** What you call your companion. */
  companionName?: string;
  /** The first-run tour has been shown (or skipped). */
  tourDone?: boolean;
  /** Days reserved on the plan (ISO date → what they are blocked for). */
  blocked?: Record<string, string>;
}

export interface LegacyStateV1 {
  profile?: { name?: string; branch?: string } | null;
  exams?: Array<{ date: string; name: string; course?: string; time?: string }>;
  tasks?: Array<{
    id: string;
    title: string;
    subject?: string;
    date: string;
    stage?: string;
    mins?: number;
    done?: boolean;
    generated?: boolean;
  }>;
  protocol?: string;
  prepStart?: string;
  dailyHours?: number;
  integrations?: Partial<Integrations>;
  chat?: unknown[];
}
