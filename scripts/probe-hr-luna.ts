import { callCodexLuna } from '../src/server/hr/agent-codex';

const result = await callCodexLuna(
  { apiKey: '', model: 'gpt-6-luna' },
  [
    {
      role: 'system',
      content:
        'Answer in Chinese. Query tools are automatic; writing requires prepare_action and human confirmation.',
    },
    { role: 'user', content: '查一下工人王明的资料' },
  ],
  [
    {
      type: 'function',
      function: {
        name: 'query_records',
        description: 'Find workers in the current company',
        parameters: {
          type: 'object',
          properties: {
            entity: { type: 'string', enum: ['people'] },
            search: { type: 'string' },
          },
          required: ['entity', 'search'],
          additionalProperties: false,
        },
      },
    },
  ]
);
console.log(JSON.stringify(result));
