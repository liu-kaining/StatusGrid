import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, open, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { readBranch } from '../../scripts/update-snapshot.js';

const execute = promisify(execFile);
const exec = (command: 'git', args: string[]) => execute(command, ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args]);
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true, maxRetries: 3 })));
});

async function repository() {
  const directory = await mkdtemp(join(tmpdir(), 'statusgrid-branch-read-'));
  roots.push(directory);
  const remote = join(directory, 'remote.git');
  const repo = join(directory, 'repo');
  await exec('git', ['init', '--bare', remote]);
  await exec('git', ['init', repo]);
  await exec('git', ['-C', repo, 'config', 'user.name', 'Test']);
  await exec('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
  await exec('git', ['-C', repo, 'remote', 'add', 'origin', remote]);
  return { directory, repo };
}
async function publish(repo: string) {
  await exec('git', ['-C', repo, 'add', '.']);
  await exec('git', ['-C', repo, 'commit', '-m', 'snapshot']);
  await exec('git', ['-C', repo, 'push', 'origin', 'HEAD:refs/heads/gh-pages']);
  return (await exec('git', ['-C', repo, 'rev-parse', 'HEAD'])).stdout.trim();
}

describe('snapshot branch extraction', () => {
  it('reads an archive larger than 128 MiB without truncating its first or last bytes', async () => {
    const { directory, repo } = await repository();
    const bytes = 129 * 1024 * 1024;
    const source = await open(join(repo, 'large.bin'), 'w');
    try {
      // Sparse fixture keeps the test's Node heap small while exercising a real large Git archive.
      await source.truncate(bytes);
      await source.write(Buffer.from('head'), 0, 4, 0);
      await source.write(Buffer.from('tail'), 0, 4, bytes - 4);
    } finally { await source.close(); }
    await mkdir(join(repo, 'nested'));
    await writeFile(join(repo, 'nested/marker.json'), '{"complete":true}');
    const sha = await publish(repo);
    const snapshot = await readBranch(repo, 'gh-pages', join(directory, 'restored'));
    expect(snapshot.sha).toBe(sha);
    const path = join(snapshot.directory, 'large.bin');
    expect((await stat(path)).size).toBe(bytes);
    const restored = await open(path, 'r');
    try {
      const head = Buffer.alloc(4);
      const tail = Buffer.alloc(4);
      await restored.read(head, 0, 4, 0);
      await restored.read(tail, 0, 4, bytes - 4);
      expect(head.toString()).toBe('head');
      expect(tail.toString()).toBe('tail');
    } finally { await restored.close(); }
    const marker = await open(join(snapshot.directory, 'nested/marker.json'), 'r');
    try { expect(await marker.readFile('utf8')).toBe('{"complete":true}'); }
    finally { await marker.close(); }
  }, 30_000);

  it('continues rejecting symbolic links in a fetched snapshot', async () => {
    const { directory, repo } = await repository();
    await writeFile(join(repo, 'target.json'), '{}');
    await symlink('target.json', join(repo, 'link.json'));
    await publish(repo);
    await expect(readBranch(repo, 'gh-pages', join(directory, 'restored'))).rejects.toThrow(/Unsafe state shard/);
  });
});
