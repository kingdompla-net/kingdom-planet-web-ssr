'use strict';

const { defineString } = require('firebase-functions/params');

const appWebSsrUrlParam = defineString('APP_WEB_SSR_URL');
const kpApiBaseUrlParam = defineString('KP_API_BASE_URL');
const appWebSsrPrdUrlParam = defineString('APP_WEB_SSR_PRD_URL', { default: '' });
const kpApiPrdBaseUrlParam = defineString('KP_API_PRD_BASE_URL', { default: '' });

function readConfiguredValue(parameter) {
  const environmentValue = process.env[parameter.name];
  if (typeof environmentValue === 'string' && environmentValue.trim()) {
    return environmentValue.trim();
  }
  try {
    const parameterValue = parameter.value();
    return typeof parameterValue === 'string' ? parameterValue.trim() : '';
  } catch {
    return '';
  }
}

function getAppWebSsrUrl(environment) {
  return readConfiguredValue(environment === 'prd' ? appWebSsrPrdUrlParam : appWebSsrUrlParam);
}

function getKpApiBaseUrl(environment) {
  return readConfiguredValue(environment === 'prd' ? kpApiPrdBaseUrlParam : kpApiBaseUrlParam);
}

module.exports = { getAppWebSsrUrl, getKpApiBaseUrl };
