import type { IncomingMessage } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { deployPages } from '../../scripts/deploy-pages.js';
import { withHttpServer } from '../helpers/http-server.js';

const version = 'a'.repeat(40);
const base = '/repos/owner/repo/pages/deployments';
const options = {
  repository: 'owner/repo', token: 'github-secret', idToken: 'oidc-secret',
  artifactId: '16031858825', buildVersion: version, timeoutMs: 2000, pollDelayMs: 1,
};
async function body(request: IncomingMessage) {
  let text = '';
  for await (const chunk of request) text += chunk;
  return JSON.parse(text);
}

describe('Pages deployment by uploaded artifact ID', () => {
  it('deploys the exact uploaded artifact without consulting an empty artifact listing', async () => {
    const requests: string[] = [];
    const logs: string[] = [];
    let payload: unknown;
    let polls = 0;
    const server = await withHttpServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      expect(request.headers.authorization).toBe('Bearer github-secret');
      if (request.url === base && request.method === 'POST') {
        void body(request).then((value) => {
          payload = value;
          response.writeHead(200).end(JSON.stringify({ id: version, page_url: 'https://site.test/' }));
        });
      } else if (request.url === `${base}/${version}`) {
        response.writeHead(200).end(JSON.stringify({ status: ++polls === 1 ? 'syncing_files' : 'succeed' }));
      } else {
        response.writeHead(200).end(JSON.stringify({ total_count: 0, artifacts: [] }));
      }
    });
    try {
      await expect(deployPages({ ...options, apiUrl: server.url, log: (line) => logs.push(line) }))
        .resolves.toMatchObject({ id: version });
      expect(payload).toEqual({ artifact_id: 16031858825, pages_build_version: version, oidc_token: 'oidc-secret' });
      expect(requests).toEqual([`POST ${base}`, `GET ${base}/${version}`, `GET ${base}/${version}`]);
      expect(logs.join('\n')).not.toMatch(/github-secret|oidc-secret/);
    } finally { await server.close(); }
  });

  it('waits through temporarily missing status and server errors without creating another deployment', async () => {
    let creates = 0;
    let polls = 0;
    const server = await withHttpServer((request, response) => {
      if (request.method === 'POST') {
        creates++;
        response.writeHead(200).end(JSON.stringify({ id: version }));
      } else {
        polls++;
        response.writeHead(polls === 1 ? 404 : polls === 2 ? 503 : 200)
          .end(JSON.stringify({ status: 'succeed' }));
      }
    });
    try {
      await expect(deployPages({ ...options, apiUrl: server.url })).resolves.toMatchObject({ id: version });
      expect(creates).toBe(1);
      expect(polls).toBe(3);
    } finally { await server.close(); }
  });

  it.each([401, 403, 422, 503])('reports HTTP %i and request ID without blindly retrying deployment creation', async (status) => {
    let requests = 0;
    const server = await withHttpServer((_request, response) => {
      requests++;
      response.writeHead(status, { 'x-github-request-id': 'REQUEST-123' }).end('{}');
    });
    try {
      await expect(deployPages({ ...options, apiUrl: server.url })).rejects.toThrow(`HTTP ${status}; request ID REQUEST-123`);
      expect(requests).toBe(1);
    } finally { await server.close(); }
  });

  it('keeps terminal deployment failure as failure instead of retrying the release', async () => {
    const server = await withHttpServer((request, response) => {
      response.writeHead(200).end(JSON.stringify(request.method === 'POST'
        ? { id: version } : { status: 'deployment_content_failed' }));
    });
    try {
      await expect(deployPages({ ...options, apiUrl: server.url })).rejects.toThrow(/deployment_content_failed/);
    } finally { await server.close(); }
  });

  it('cancels a pending deployment when its status response stalls past the deadline', async () => {
    let cancelled = false;
    const server = await withHttpServer((request, response) => {
      if (request.url === `${base}/${version}/cancel`) {
        cancelled = true;
        response.writeHead(200).end('{}');
      } else if (request.method === 'POST') {
        response.writeHead(200).end(JSON.stringify({ id: version }));
      } else response.writeHead(200).write('{');
    });
    try {
      await expect(deployPages({ ...options, apiUrl: server.url, timeoutMs: 500 }))
        .rejects.toThrow(/timed out/);
      expect(cancelled).toBe(true);
    } finally { await server.close(); }
  });

  it('cancels by build version when creation succeeds but its response body never finishes', async () => {
    let cancelled = false;
    const server = await withHttpServer((request, response) => {
      if (request.url === `${base}/${version}/cancel`) {
        cancelled = true;
        response.writeHead(200).end('{}');
      } else response.writeHead(200).write('{');
    });
    try {
      await expect(deployPages({ ...options, apiUrl: server.url, timeoutMs: 500 })).rejects.toThrow(/timed out/);
      expect(cancelled).toBe(true);
    } finally { await server.close(); }
  });

  it.each([
    { artifactId: '' }, { artifactId: '0' }, { artifactId: '9007199254740992' },
    { buildVersion: 'main' }, { buildVersion: '' }, { timeoutMs: 0 },
  ])('rejects invalid deployment inputs before sending requests: %j', async (invalid) => {
    await expect(deployPages({ ...options, ...invalid, apiUrl: 'http://127.0.0.1:1' }))
      .rejects.toThrow(/invalid/i);
  });

  it('runs the workflow CLI with OIDC and the uploaded artifact ID and writes the deployment output', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'statusgrid-deploy-cli-'));
    const output = join(directory, 'output');
    let payload: unknown;
    const server = await withHttpServer((request, response) => {
      if (request.url === '/oidc') {
        expect(request.headers.authorization).toBe('Bearer runner-secret');
        response.writeHead(200).end(JSON.stringify({ value: 'oidc-secret' }));
      } else if (request.url === base && request.method === 'POST') {
        void body(request).then((value) => {
          payload = value;
          response.writeHead(200).end(JSON.stringify({ id: version }));
        });
      } else if (request.url === `${base}/${version}`) {
        response.writeHead(200).end(JSON.stringify({ status: 'succeed' }));
      } else response.writeHead(404).end('{}');
    });
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/deploy-pages.ts'], {
        env: { ...process.env, GITHUB_REPOSITORY: 'owner/repo', GITHUB_TOKEN: 'github-secret',
          PAGES_ARTIFACT_ID: '16031858825', PAGES_BUILD_VERSION: version, GITHUB_API_URL: server.url,
          ACTIONS_ID_TOKEN_REQUEST_URL: `${server.url}/oidc`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-secret',
          GITHUB_OUTPUT: output },
      });
      expect(stderr).toBe('');
      expect(stdout).toContain(`Pages deployment ${version}: succeed`);
      expect(stdout).not.toContain('github-secret');
      expect(payload).toEqual({ artifact_id: 16031858825, pages_build_version: version, oidc_token: 'oidc-secret' });
      expect(await readFile(output, 'utf8')).toBe(`deployment_id=${version}\n`);
    } finally { await server.close(); await rm(directory, { recursive: true, force: true }); }
  });
});
