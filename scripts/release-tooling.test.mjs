import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const releaseEntry = import.meta.resolve('@lerna-lite/publish');
const requireRelease = createRequire(releaseEntry);
const pacote = requireRelease('pacote');
const Arborist = requireRelease('@npmcli/arborist');
const tar = requireRelease('tar');
const requireRunScript = createRequire(requireRelease.resolve('@npmcli/run-script'));
const nodeGyp = requireRunScript.resolve('node-gyp/bin/node-gyp.js');
const execute = promisify(execFile);

async function fixture(run) {
  const directory = await mkdtemp(join(tmpdir(), 'cssg-release-test-'));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function packageFixture(directory) {
  const source = join(directory, 'source');
  await mkdir(source);
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      name: 'cssg-release-fixture',
      version: '1.0.0',
      bin: { fixture: 'cli.js' },
    }),
  );
  await writeFile(join(source, 'cli.js'), '#!/usr/bin/env node\nconsole.log("fixture");\n');
  return source;
}

test('pacote packs and extracts a local package with executable bins', { timeout: 30000 }, () =>
  fixture(async (directory) => {
    const source = await packageFixture(directory);
    const archive = join(directory, 'package.tgz');
    await pacote.tarball.file(source, archive, {
      Arborist,
      ignoreScripts: true,
      cache: join(directory, 'cache'),
    });
    const destination = join(directory, 'extracted');
    await pacote.extract(archive, destination, {
      ignoreScripts: true,
      cache: join(directory, 'cache'),
    });
    assert.equal(
      await readFile(join(destination, 'cli.js'), 'utf8'),
      await readFile(join(source, 'cli.js'), 'utf8'),
    );
    assert.ok((await stat(join(destination, 'cli.js'))).mode & 0o111);
  }),
);

test('Lerna packs and lists a package using the patched tar API', { timeout: 30000 }, () =>
  fixture(async (directory) => {
    const source = await packageFixture(directory);
    const { packDirectory } = await import(new URL('./lib/pack-directory.js', releaseEntry));
    const packed = await packDirectory(
      JSON.parse(await readFile(join(source, 'package.json'), 'utf8')),
      source,
      { ignoreScripts: true },
    );
    try {
      assert.ok(packed.files.some((file) => file.path === 'cli.js'));
      assert.ok(packed.size > 0);
    } finally {
      await rm(packed.tarFilePath, { force: true });
    }
  }),
);

test('node-gyp downloads, verifies and extracts Node headers', { timeout: 30000 }, () =>
  fixture(async (directory) => {
    const version = '22.22.3';
    const root = `node-v${version}`;
    const archiveName = `${root}-headers.tar.gz`;
    const headers = join(directory, root, 'include', 'node');
    await mkdir(headers, { recursive: true });
    await writeFile(join(headers, 'node.h'), '#define CSSG_FIXTURE 1\n');
    await writeFile(join(headers, 'config.gypi'), '{}\n');
    const archivePath = join(directory, archiveName);
    await tar.create({ cwd: directory, file: archivePath, gzip: true }, [root]);
    const archive = await readFile(archivePath);
    const checksum = createHash('sha256').update(archive).digest('hex');
    const server = createServer((request, response) => {
      if (request.url === `/v${version}/${archiveName}`) response.end(archive);
      else if (request.url === `/v${version}/SHASUMS256.txt`)
        response.end(`${checksum}  ${archiveName}\n`);
      else {
        response.statusCode = 404;
        response.end();
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const destination = join(directory, 'installed');
      await execute(
        process.execPath,
        [
          nodeGyp,
          'install',
          version,
          `--devdir=${destination}`,
          `--dist-url=http://127.0.0.1:${server.address().port}`,
        ],
        { timeout: 20000 },
      );
      assert.equal(
        await readFile(join(destination, version, 'include', 'node', 'node.h'), 'utf8'),
        '#define CSSG_FIXTURE 1\n',
      );
      assert.match(await readFile(join(destination, version, 'installVersion'), 'utf8'), /^\d+\n$/);
    } finally {
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }),
);
