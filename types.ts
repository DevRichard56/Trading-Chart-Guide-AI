
export enum AppMode {
  IDLE = 'IDLE',
  CHAT = 'CHAT',
  LIVE = 'LIVE'
}

export interface AnalysisResult {
  trend: string;
  patterns: string[];
  explanation: string;
  timestamp: number;
}

export interface Message {
  role: 'user' | 'model';
  text: string;
  image?: string;
}
