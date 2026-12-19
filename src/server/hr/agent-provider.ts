import { z } from 'zod';

export const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
export const DEEPSEEK_MODELS = ['deepseek-flash', 'deepseek-v4-pro'] as const;
export type ModelMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }[];
  reasoning_content?: string;
};
export type ModelTool = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};
export class AgentError extends Error {
  constructor(
    public key: string,
    public status = 400
  ) {
    super(key);
  }
}
const completion = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().optional(),
        message: z.object({
          role: z.literal('assistant'),
          content: z.string().max(16000).nullable().optional(),
          reasoning_content: z.string().max(64000).nullable().optional(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1).max(128),
                type: z.literal('function'),
                function: z.object({
                  name: z.string().max(128),
                  arguments: z.string().max(32000),
                }),
              })
            )
            .max(6)
            .optional(),
        }),
      })
    )
    .min(1),
});
export async function callDeepseek(
  config: { apiKey: string; model: string },
  messages: ModelMessage[],
  tools: ModelTool[],
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}
): Promise<ModelMessage> {
  if (!config.apiKey) throw new AgentError('notConfigured', 503);
  const signal = AbortSignal.any([
    AbortSignal.timeout(25000),
    ...(options.signal ? [options.signal] : []),
  ]);
  let response: Response;
  try {
    response = await (options.fetcher ?? fetch)(DEEPSEEK_ENDPOINT, {
      method: 'POST',
      // Workers supports manual/follow only. Manual also ensures an upstream
      // redirect never forwards our Authorization header to another host.
      redirect: 'manual',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + config.apiKey,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        tools: tools.length ? tools : undefined,
        tool_choice: tools.length ? 'auto' : undefined,
        thinking: { type: 'disabled' },
        temperature: 0.1,
        max_tokens: 4096,
        stream: false,
      }),
    });
  } catch (error) {
    console.warn('[hr/agent-provider]', {
      event: 'fetch_failed',
      errorName: error instanceof Error ? error.name : 'UnknownError',
      aborted: signal.aborted,
    });
    throw new AgentError(
      signal.aborted ? 'modelTimeout' : 'modelUnavailable',
      503
    );
  }
  if (response.status === 401 || response.status === 403)
    throw new AgentError('invalidKey', 503);
  if (response.status === 429) throw new AgentError('modelRateLimit', 429);
  if (!response.ok) {
    console.warn('[hr/agent-provider]', {
      event: 'http_error',
      status: response.status,
    });
    throw new AgentError('modelUnavailable', 503);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new AgentError('invalidResponse', 502);
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 512 * 1024) {
        await reader.cancel();
        throw new AgentError('invalidResponse', 502);
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const part of chunks) {
    body.set(part, offset);
    offset += part.length;
  }
  let value: z.infer<typeof completion>;
  try {
    value = completion.parse(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    throw new AgentError('invalidResponse', 502);
  }
  const choice = value.choices[0];
  if (choice.finish_reason === 'length')
    throw new AgentError('invalidResponse', 502);
  return {
    role: 'assistant',
    content: choice.message.content ?? null,
    ...(choice.message.tool_calls?.length
      ? { tool_calls: choice.message.tool_calls }
      : {}),
    ...(choice.message.reasoning_content
      ? { reasoning_content: choice.message.reasoning_content }
      : {}),
  };
}
