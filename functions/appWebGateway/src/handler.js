'use strict';

const {
  getAppWebSsrUrl,
  getKpApiBaseUrl,
} = require('./config');
const {
  createForwardedHeaderSet,
  getRequestBody,
  getRequestTarget,
  normalizeHost,
  parseUpstreamBase,
  readHeader,
} = require('./request');
const { writeUpstreamResponse } = require('./response');

const timeoutMs = 55_000;
const hostingHostPattern = /^(kp-[a-z0-9-]{1,27})\.(?:web\.app|firebaseapp\.com)$/;
const hashedSitePattern = /^kp-[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{6}$/;
const legacySitePattern = /^kp-[a-z0-9]+(?:-[a-z0-9]+)*-poc$/;

function readHostingSite(host) {
  const site = hostingHostPattern.exec(host)?.[1];
  if (!site) return null;
  if (hashedSitePattern.test(site)) return site;
  if (legacySitePattern.test(site)) return site;
  return site === 'kp-green-church' ? site : null;
}

async function resolveEnvironment(host, site, fetchRequest) {
  if (host.endsWith('.app.kingdompla.net')) return 'prd';
  if (!site) return 'dev';

  const metadataUrl = new URL(`https://${site}.web.app/package-release.json`);
  const response = await fetchRequest(metadataUrl, {
    headers: { accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404 && hashedSitePattern.test(site)) return 'dev';
    throw new Error('The customer Hosting release metadata is unavailable.');
  }

  const release = await response.json();
  if (release?.schemaVersion !== 1 || release.project !== 'kp-app-k00001' || release.site !== site) {
    throw new Error('The customer Hosting release metadata is invalid.');
  }
  if (site === 'kp-green-church' && (release.environment !== 'prd' || release.appId !== '3d7cdf13-75be-477b-8c3a-099e71ca67bd')) {
    throw new Error('The Green Church PRD Hosting release metadata is invalid.');
  }
  if (release.environment === undefined) return 'dev';
  if (release.environment === 'dev' || release.environment === 'prd') return release.environment;
  throw new Error('The customer Hosting release environment is invalid.');
}

function createAppWebGatewayHandler(dependencyMap = {}) {
  const readAppWebSsrUrl = dependencyMap.getAppWebSsrUrl ?? getAppWebSsrUrl;
  const readKpApiBaseUrl = dependencyMap.getKpApiBaseUrl ?? getKpApiBaseUrl;
  const fetchRequest = dependencyMap.fetch ?? globalThis.fetch;
  const logError = dependencyMap.logError ?? console.error;

  return async (request, response) => {
    const host = normalizeHost(
      readHeader(request, 'x-forwarded-host') || readHeader(request, 'host'),
    );
    if (!host) return response.status(400).send('Invalid website host.');

    const protocolHeader = readHeader(request, 'x-forwarded-proto');
    const protocol = protocolHeader === 'http' ? 'http' : 'https';
    const method = String(request.method || 'GET').toUpperCase();
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) {
      return response.status(405).set('Allow', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS').send('Method Not Allowed');
    }
    const site = readHostingSite(host);
    if (request.path === '/package-release.json' && site) {
      return response.status(404).send('The customer Hosting release metadata was not found.');
    }

    try {
      const environment = await resolveEnvironment(host, site, fetchRequest);
      const target = getRequestTarget(request, {
        getKpApiBaseUrl: () => {
          const value = readKpApiBaseUrl(environment);
          const label = environment === 'prd' ? 'KP_API_PRD_BASE_URL' : 'KP_API_BASE_URL';
          if (!value) throw new Error(`${label} is not configured.`);
          return parseUpstreamBase(value, label).toString().replace(/\/$/, '');
        },
        getAppWebSsrUrl: () => {
          const value = readAppWebSsrUrl(environment);
          const label = environment === 'prd' ? 'APP_WEB_SSR_PRD_URL' : 'APP_WEB_SSR_URL';
          if (!value) throw new Error(`${label} is not configured.`);
          return parseUpstreamBase(value, label).toString().replace(/\/$/, '');
        },
      });
      if (!target.isApiRequest && method === 'HEAD') {
        return response.status(405).set('Allow', 'GET').send('Method Not Allowed');
      }

      const upstreamResponse = await fetchRequest(target.url, {
        method,
        headers: createForwardedHeaderSet(request, host, protocol, target.isApiRequest),
        body: getRequestBody(request, method),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      return writeUpstreamResponse(upstreamResponse, response, method);
    } catch (error) {
      if (error.status === 405) {
        return response.status(405).set('Allow', 'GET, HEAD').send(error.message);
      }
      logError('appWebGateway upstream request failed.', {
        path: request.path || request.url || '/',
        message: error.message,
      });
      if (response.headersSent) {
        response.destroy(error);
        return undefined;
      }
      return response.status(502).send('The requested KP service is temporarily unavailable.');
    }
  };
}

module.exports = { createAppWebGatewayHandler };
