import { callCodexLuna } from './agent-codex';
import {
  callDeepseek,
  type ModelMessage,
  type ModelTool,
} from './agent-provider';

export function completeAgent(
  config: { apiKey: string; model: string; provider?: string },
  messages: ModelMessage[],
  tools: ModelTool[],
  options: { signal?: AbortSignal } = {}
) {
  return config.provider === 'codex'
    ? callCodexLuna(config, messages, tools, options)
    : callDeepseek(config, messages, tools, options);
}
