export type AgentProtocol = 'responses' | 'chat';
export type AgentEntity =
  | 'people'
  | 'applications'
  | 'tasks'
  | 'sites'
  | 'assignments'
  | 'timesheets'
  | 'advances'
  | 'payrolls'
  | 'allocations'
  | 'payments'
  | 'records'
  | 'documents'
  | 'timeline'
  | 'tags'
  | 'members'
  | 'audit';
export type AgentReference = { type: string; id: string; label: string };
export type AgentMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  attachments?: { id: string; filename: string }[];
  references?: AgentReference[];
  toolRuns?: { name: string; label: string; ok: boolean; error?: string }[];
};
export type AgentProposal = {
  id: string;
  conversationId: string;
  action: string;
  status: 'pending' | 'executing' | 'completed' | 'cancelled' | 'failed';
  version: number;
  createdAt: number;
  expiresAt: number;
  preview: {
    actionLabel: string;
    fields: {
      label: string;
      value: string;
      name?: string;
      enumValue?: string;
    }[];
  };
  result?: {
    id?: string;
    reference?: AgentReference;
    notificationBinding?: {
      id: string;
      url: string;
      message: string;
      expiresAt: number;
    };
  };
  error?: string;
};
export type AgentConversation = {
  id: string;
  title: string;
  version: number;
  status: string;
  updatedAt: number;
  messages: AgentMessage[];
  proposals: AgentProposal[];
};
export type AgentStatus = { ready: boolean; enabled: boolean };
