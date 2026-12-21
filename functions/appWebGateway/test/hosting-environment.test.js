'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createAppWebGatewayHandler } = require('../src/handler');

async function requestGateway({ host, path = '/church', metadata, metadataStatus = 200 }) {
  const targets = [];
  const handler = createAppWebGatewayHandler({
    getAppWebSsrUrl: (environment) => `https://${environment}.ssr.example`,
    getKpApiBaseUrl: (environment) => `https://${environment}.api.example`,
    fetch: async (url) => {
      const target = new URL(url);
      targets.push(target.href);
      if (target.pathname === '/package-release.json') {
        return new Response(JSON.stringify(metadata), { status: metadataStatus });
      }
      return new Response(null, { status: 200 });
    },
    logError: () => {},
  });
  const response = {
    status(code) {
      this.code = code;
      return this;
    },
    setHeader() {},
    end() {},
    send() {},
  };
  await handler({
    method: 'GET',
    path,
    url: path,
    headers: { 'x-forwarded-host': host },
  }, response);
  return { code: response.code, targets };
}

const prdSite = 'kp-green-church-u3wdnw';
const devSite = 'kp-green-church-dev-b7d4hs';

function release(site, environment) {
  return { schemaVersion: 1, project: 'kp-app-k00001', site, environment };
}

test('PRD 해시 Hosting의 문서 요청을 PRD SSR로 전달한다', async () => {
  assert.deepEqual(await requestGateway({
    host: prdSite + '.web.app',
    metadata: release(prdSite, 'prd'),
  }), {
    code: 200,
    targets: [`https://${prdSite}.web.app/package-release.json`, 'https://prd.ssr.example/church'],
  });
});

test('DEV 해시 Hosting의 API 요청을 DEV API로 전달한다', async () => {
  assert.deepEqual(await requestGateway({
    host: devSite + '.firebaseapp.com',
    path: '/kp-api/v2/app/host',
    metadata: release(devSite, 'dev'),
  }), {
    code: 200,
    targets: [`https://${devSite}.web.app/package-release.json`, 'https://dev.api.example/v2/app/host'],
  });
});

test('공개 도메인은 기존 환경을 사용한다', async () => {
  for (const [host, environment] of [
    ['green-church.app.kingdompla.net', 'prd'],
    ['green-church-dev.app-dev.kingdompla.net', 'dev'],
  ]) {
    assert.deepEqual(await requestGateway({ host }), {
      code: 200,
      targets: [`https://${environment}.ssr.example/church`],
    });
  }
});

test('게시 파일을 찾지 못한 요청으로 다시 메타데이터를 조회하지 않는다', async () => {
  assert.deepEqual(await requestGateway({
    host: prdSite + '.web.app',
    path: '/package-release.json',
  }), { code: 404, targets: [] });
});

test('메타데이터가 없는 해시 형식 호스트는 기존 DEV 경로를 유지한다', async () => {
  assert.deepEqual(await requestGateway({
    host: prdSite + '.web.app',
    metadataStatus: 404,
  }), {
    code: 200,
    targets: [`https://${prdSite}.web.app/package-release.json`, 'https://dev.ssr.example/church'],
  });
});

test('다른 Hosting 사이트의 메타데이터로 요청을 전달하지 않는다', async () => {
  assert.deepEqual(await requestGateway({
    host: prdSite + '.web.app',
    metadata: release(devSite, 'dev'),
  }), {
    code: 502,
    targets: [`https://${prdSite}.web.app/package-release.json`],
  });
});
