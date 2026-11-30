// Test preload. Replaces global fetch so a live run.js process never leaves the machine.
const SPEC = JSON.stringify({
  deps: [],
  command: 'node fixtures/fail.js',
  expect: "Cannot read properties of undefined (reading 'name')",
});
const PATCH = JSON.stringify({
  patch: "- return 'Hello, ' + user.name + '!';\n+ return 'Hello, ' + (user && user.name ? user.name : 'stranger') + '!';",
});
const PROPERTIES = JSON.stringify({
  properties: [
    'greet never throws when user is undefined',
    'greet returns a greeting string for any input',
    'greet does not mutate its argument',
    "the fix keeps greet's signature (one argument)",
    'the thrown TypeError path no longer exists on the greet path',
  ],
});

global.fetch = async (url, opts) => {
  const endpoint = String(url || '');
  if (!endpoint.includes('api.meta.ai')) {
    throw new Error('stub-fetch refused a non-meta endpoint');
  }
  const input = JSON.parse(opts.body).input || '';
  let text = '{}';
  if (input.includes('fixer candidate')) text = PATCH;
  else if (input.includes('Write a sandbox spec')) text = SPEC;
  else if (input.includes('Derive ')) text = PROPERTIES;
  return {
    ok: true,
    status: 200,
    json: async () => ({
      output: [{ content: [{ type: 'output_text', text }] }],
      usage: { input_tokens: 20000, output_tokens: 1000 },
    }),
    text: async () => '',
  };
};
