import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const configModule = new URL('../packages/contentful-ssg/dist/lib/config.js', import.meta.url).href;
const pluginSource = `
  export default (options) => ({
    config: (config) => ({ ...config, fixtureMarker: options.marker }),
  });
  export const namedMarker = 'named-plugin-export';
`;
const loadPlugin = `
  import assert from 'node:assert/strict';
  import { join } from 'node:path';
  const [configModule, rootDir, pluginName] = process.argv.slice(1);
  const { getConfig } = await import(configModule);
  const { config } = await getConfig({
    rootDir,
    plugins: [[pluginName, { marker: 'plugin-loaded' }]],
    resolvedPlugins: [],
    verbose: true,
  }, { required: [], prompt: [] });
  const [plugin] = config.resolvedPlugins;
  if (pluginName === 'node:path') {
    assert.equal(plugin.join('plugin', 'loaded'), join('plugin', 'loaded'));
  } else {
    assert.equal(config.fixtureMarker, 'plugin-loaded');
    assert.equal(plugin.namedMarker, 'named-plugin-export');
  }
  console.log('plugin-loaded');
`;

async function fixture(run) {
  const directory = await mkdtemp(join(tmpdir(), 'cssg-plugin-loading-'));
  const root = join(directory, 'project with spaces');
  await mkdir(root);
  try {
    await run(root);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function writePlugin(filename) {
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, pluginSource);
}

async function assertPluginLoads(root, pluginName) {
  const { stdout } = await execute(
    process.execPath,
    ['--input-type=module', '--eval', loadPlugin, configModule, root, pluginName],
    { cwd: root, timeout: 20000 },
  );
  assert.equal(stdout.trim().split('\n').at(-1), 'plugin-loaded');
}

test('loads a package plugin through its resolved filesystem path', { timeout: 30000 }, () =>
  fixture(async (root) => {
    const packageRoot = join(root, 'node_modules', 'fixture-plugin');
    await writePlugin(join(packageRoot, 'index.mjs'));
    await writeFile(
      join(packageRoot, 'package.json'),
      JSON.stringify({ name: 'fixture-plugin', type: 'module', main: './index.mjs' }),
    );
    await assertPluginLoads(root, 'fixture-plugin');
  }),
);

test(
  'loads an absolute plugin path containing spaces, hash and percent characters',
  { timeout: 30000 },
  () =>
    fixture(async (root) => {
      const filename = join(root, 'plugin # %.mjs');
      await writePlugin(filename);
      await assertPluginLoads(root, filename);
    }),
);

test('preserves a non-file built-in module resolution', { timeout: 30000 }, () =>
  fixture(async (root) => assertPluginLoads(root, 'node:path')),
);
