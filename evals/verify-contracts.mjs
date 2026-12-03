#!/usr/bin/env node
// Compile the shipped examples and exercise their cancellation protocols against
// an existing project pinned to the reference packages. Does not install anything.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const projectFlag = process.argv.indexOf('--project');
if (projectFlag < 0 || !process.argv[projectFlag + 1]) {
  console.error('Usage: node evals/verify-contracts.mjs --project /path/to/installed-solid-project');
  process.exit(2);
}
const project = resolve(process.argv[projectFlag + 1]);
const target = readFileSync(join(root, 'skills/solidjs-v2/SKILL.md'), 'utf8').match(/solid-js@([\d.]+)/)?.[1];
for (const name of ['solid-js', '@solidjs/web', '@solidjs/signals']) {
  const metadata = JSON.parse(readFileSync(join(project, 'node_modules', name, 'package.json'), 'utf8'));
  if (metadata.version !== target) throw new Error(`${name}: expected ${target}, got ${metadata.version}`);
}
const tsc = join(project, 'node_modules/typescript/bin/tsc');
if (!existsSync(tsc)) throw new Error('The project must have TypeScript installed');

function blocks(file) {
  return [...readFileSync(join(root, file), 'utf8').matchAll(/```(?:ts|tsx)\n([\s\S]*?)```/g)].map(match => match[1]);
}
function example(file, marker) {
  const block = blocks(file).find(code => code.includes(marker));
  if (!block) throw new Error(`${file}: example ${marker} not found`);
  return block;
}

const workspace = mkdtempSync(join(project, '.solid-skill-contract-'));
try {
  copyFileSync(join(root, 'skills/solidjs-v2/references/push-source.ts'),
    join(workspace, 'stream-helpers.mts'));
  writeFileSync(join(workspace, 'subscription-example.tsx'),
    example('skills/solidjs-v2/references/subscriptions.md', 'function LatestChannel'));
  writeFileSync(join(workspace, 'feed-example.tsx'),
    example('skills/solidjs-v2/references/subscriptions.md', 'function ChannelView')
      .replaceAll('"./push-source"', '"./stream-helpers.mjs"'));
  writeFileSync(join(workspace, 'feed-consumer.mts'),
    'import { createFeed, type PushSubscribe } from "./feed-example";\n' +
    'export const feed = (key: () => string, subscribe: PushSubscribe<string, string>) => createFeed(key, subscribe);\n');
  writeFileSync(join(workspace, 'socket-example.mts'),
    example('skills/solidjs-v2/references/subscriptions.md', 'function createSocketStream')
      .replaceAll('"./push-source"', '"./stream-helpers.mjs"'));
  writeFileSync(join(workspace, 'mathml-example.tsx'),
    example('skills/solidjs-v2/references/control-flow-and-dom.md', '<math displaystyle='));
  copyFileSync(join(here, 'fixtures/mathml.tsx'), join(workspace, 'mathml-types.tsx'));
  writeFileSync(join(workspace, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      strict: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler',
      jsx: 'preserve', jsxImportSource: '@solidjs/web', skipLibCheck: false, outDir: './out',
    },
    include: ['*.mts', '*.tsx'],
  }));
  execFileSync(process.execPath, [tsc, '-p', join(workspace, 'tsconfig.json')], { stdio: 'inherit' });
  copyFileSync(join(here, 'fixtures/subscriptions.test.mjs'), join(workspace, 'out/subscriptions.test.mjs'));
  for (const development of [true, false]) {
    console.log(`\n${development ? 'Development' : 'Production'} contracts against Solid ${target}`);
    execFileSync(process.execPath, [
      '--conditions=browser', ...(development ? ['--conditions=development'] : []),
      '--test', join(workspace, 'out/subscriptions.test.mjs'),
    ], { cwd: project, stdio: 'inherit' });
  }
} catch (error) {
  console.error(`Verification fixtures retained at ${workspace}`);
  throw error;
}
rmSync(workspace, { recursive: true, force: true });
