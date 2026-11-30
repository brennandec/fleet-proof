export function reproductionPrompt(failure) {
  return [
    'You are given a failing test record as JSON.',
    'Write a sandbox spec: a JSON object with fields "deps" (array of npm package names),',
    '"command" (the shell command that runs the failing test), and "expect" (the exact',
    'error substring that must appear on stderr/stdout for the run to count as reproducing',
    'the failure). JSON only, no prose.',
    'Failure record:', JSON.stringify(failure, null, 2),
  ].join('\n');
}

export function sourcePromptBlock(answerFile, src) {
  return [
    `Target file: ${answerFile} (${Buffer.byteLength(src)} bytes, ${src.split('\n').length} lines).`,
    'Current source (write hunks against THESE line numbers, unified diff, a/ + b/ prefixes):',
    '```', src, '```',
  ].join('\n');
}

export function candidatePrompt(failure, shrink, sourceBlock, candidate, count, readLimit) {
  return [
    `You are fixer candidate ${candidate} of ${count}, spawned with one bounded task:`,
    'Return JSON {"patch":"..."} or, once, JSON {"read":"relative/path"} to read one repository file',
    `of at most ${readLimit} bytes. A read is served and the next call is the last.`,
    'A third turn is refused. Meta Model API only.',
    'Failure:', JSON.stringify(failure, null, 2),
    'Shrunk reproducer:', String(shrink.shrunk ?? shrink.original).slice(0, 800),
    sourceBlock,
  ].filter(Boolean).join('\n');
}

export function followupPrompt(basePrompt, relativePath, bytes, text) {
  return [basePrompt, `Served file ${relativePath} (${bytes} bytes). This is the last call. Return JSON {"patch":"..."} only.`, text].join('\n');
}

export function verifyPrompt(failure, minProperties) {
  return [
    `Derive ${minProperties} properties from the failure class: each property is a`,
    'sentence describing an invariant the fixed code must hold. Return JSON',
    '{"properties": ["...", "..."]}. Failure:', JSON.stringify(failure, null, 2),
  ].join('\n');
}
