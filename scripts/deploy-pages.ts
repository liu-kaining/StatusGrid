import { appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

interface DeployOptions {
  repository: string; token: string; idToken: string; artifactId: string; buildVersion: string;
  apiUrl?: string; timeoutMs?: number; pollDelayMs?: number; signal?: AbortSignal;
  log?: (message: string) => void;
}
const deploymentSchema = z.object({ id: z.union([z.string().min(1), z.number().int().positive()]) });
const terminal = new Set(['deployment_failed', 'deployment_content_failed', 'deployment_cancelled', 'deployment_lost']);

export async function deployPages(options: DeployOptions): Promise<{ id: string }> {
  const { repository, token, idToken, artifactId, buildVersion, apiUrl = 'https://api.github.com',
    timeoutMs = 600_000, pollDelayMs = 5_000, signal, log = () => {} } = options;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !token || !idToken
    || !/^[1-9]\d*$/.test(artifactId) || !Number.isSafeInteger(Number(artifactId))
    || !/^[0-9a-f]{40}$/.test(buildVersion) || !Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 600_000
    || !Number.isInteger(pollDelayMs) || pollDelayMs <= 0) throw new Error('Invalid Pages deployment inputs');
  const deadline = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  const base = `/repos/${repository}/pages/deployments`;
  const request = async (method: string, path: string, body?: unknown, abort = deadline) => {
    return fetch(new URL(path, apiUrl), {
      method, redirect: 'error',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
        'content-type': 'application/json', 'x-github-api-version': '2026-03-10' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([abort, AbortSignal.timeout(15_000)]),
    });
  };
  const httpError = (response: Response) => new Error(
    `Pages API HTTP ${response.status}; request ID ${response.headers.get('x-github-request-id') ?? 'unknown'}`,
  );
  let id: string | undefined;
  let pending = false;
  try {
    log(`Deploying uploaded artifact ${artifactId}; Pages build version ${buildVersion}`);
    // Upload already returned the exact artifact ID. Listing by name races artifact indexing.
    // Never blindly repeat this POST: a lost response may still have created a deployment.
    const created = await request('POST', base, {
      artifact_id: Number(artifactId), pages_build_version: buildVersion, oidc_token: idToken,
    });
    if (!created.ok) throw httpError(created);
    // GitHub also accepts the build SHA as the deployment ID. It lets cancellation
    // clean up an accepted deployment even when the response body stalls.
    id = buildVersion;
    pending = true;
    id = String(deploymentSchema.parse(await created.json()).id);
    log(`Created Pages deployment ${id}`);
    while (true) {
      deadline.throwIfAborted();
      const response = await request('GET', `${base}/${encodeURIComponent(id)}`);
      if (!response.ok) {
        if (response.status !== 404 && response.status !== 429 && response.status < 500) throw httpError(response);
        log(`${httpError(response).message}; waiting for deployment status`);
        await response.body?.cancel();
      } else {
        const { status } = z.object({ status: z.string() }).parse(await response.json());
        log(`Pages deployment ${id}: ${status}`);
        if (status === 'succeed') { pending = false; return { id }; }
        if (terminal.has(status)) { pending = false; throw new Error(`Pages deployment ${id}: ${status}`); }
      }
      await setTimeout(pollDelayMs, undefined, { signal: deadline });
    }
  } catch (cause) {
    if (pending && id) {
      try {
        const response = await request('POST', `${base}/${encodeURIComponent(id)}/cancel`, undefined, AbortSignal.timeout(10_000));
        log(response.ok ? `Cancelled pending Pages deployment ${id}` : `Could not cancel Pages deployment ${id}: ${httpError(response).message}`);
        await response.body?.cancel();
      } catch { log(`Could not cancel pending Pages deployment ${id}; check its status before retrying`); }
    }
    if (deadline.aborted) throw new Error(
      signal?.aborted ? 'Pages deployment cancelled' : `Pages deployment timed out after ${timeoutMs} ms`, { cause },
    );
    throw cause;
  }
}

export async function main(): Promise<void> {
  const env = process.env;
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    throw new Error('Pages deployment requires id-token: write');
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const response = await fetch(env.ACTIONS_ID_TOKEN_REQUEST_URL, {
      redirect: 'error', headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    });
    if (!response.ok) throw new Error(`Cannot obtain Pages OIDC token: HTTP ${response.status}`);
    const { value } = z.object({ value: z.string().min(1) }).parse(await response.json());
    console.log(`::add-mask::${value}`);
    const result = await deployPages({
      repository: env.GITHUB_REPOSITORY ?? '', token: env.GITHUB_TOKEN ?? '', idToken: value,
      artifactId: env.PAGES_ARTIFACT_ID ?? '', buildVersion: env.PAGES_BUILD_VERSION ?? '',
      apiUrl: env.GITHUB_API_URL, signal: controller.signal, log: console.log,
    });
    if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `deployment_id=${result.id}\n`);
  } finally {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Pages deployment failed');
    process.exitCode = 2;
  });
}
