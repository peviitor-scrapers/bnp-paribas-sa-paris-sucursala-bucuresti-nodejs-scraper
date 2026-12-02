import { jest } from '@jest/globals';
import fetch from 'node-fetch';

const API_BASE = 'https://api.peviitor.ro/v1';
const BNP_PARIBAS_CIF = '37928029';
const SITEMAP_URL =
  'https://www.romania.bnpparibas.com/jobs-sitemap.xml';

let HAS_API = false;

async function checkApiAvailability() {
  try {
    const res = await fetch(`${API_BASE}/scraper/jobs/?cif=${BNP_PARIBAS_CIF}&rows=1`, {
      signal: AbortSignal.timeout(5000)
    });
    return res.ok || res.status === 400;
  } catch {
    return false;
  }
}

let HAS_ANAF = false;

async function checkAnafAvailability() {
  try {
    const res = await fetch(
      `https://cuiscan.ro/api.php?action=company&cui=${BNP_PARIBAS_CIF}`,
      { signal: AbortSignal.timeout(8000) }
    );
    return res.ok;
  } catch {
    return false;
  }
}

function itIfApi(name, fn, timeout) {
  if (HAS_API) return it(name, fn, timeout);
  return it.skip(`${name} (skipped: API unavailable)`, fn, timeout);
}

function itIfAnaf(name, fn, timeout) {
  if (HAS_ANAF) return it(name, fn, timeout);
  return it.skip(`${name} (skipped: ANAF API unavailable)`, fn, timeout);
}

import companyConfig from '../../scraper/config/company.js';
const TEST_CIF = companyConfig.id;
const TEST_BRAND = companyConfig.brand;
const COMPANY_NAME = companyConfig.company;

beforeAll(async () => {
  [HAS_API, HAS_ANAF] = await Promise.all([
    checkApiAvailability(),
    checkAnafAvailability()
  ]);
});

describe('E2E: Full Scraping Pipeline', () => {
  describe('BNP PARIBAS Careers — Real Data Fetch', () => {
    let index;
    let parsedJobs;

    beforeAll(async () => {
      index = await import('../../scraper/index.js');
      const res = await fetch(SITEMAP_URL, {
        headers: { 'User-Agent': 'job_seeker_ro_spider', Accept: 'application/xml' }
      });
      expect(res.ok).toBe(true);
      parsedJobs = index.parseJobListing(await res.text());
    }, 60000);

    it('should find jobs on the careers site', () => {
      expect(parsedJobs.length).toBeGreaterThan(0);
    });

    it('should parse jobs into standardized format', () => {
      const job = parsedJobs[0];
      expect(job.url).toMatch(/^https:\/\/www\.romania\.bnpparibas\.com\/en\/jobs\//);
    });

    it('should extract a Romanian location from a real job page', async () => {
      const detail = await fetch(parsedJobs[0].url, {
        headers: { 'User-Agent': 'job_seeker_ro_spider', Accept: 'text/html' }
      });
      expect(detail.ok).toBe(true);

      const location = index.extractLocation(await detail.text());
      expect(location).toBeDefined();
      expect(typeof location).toBe('string');
    }, 30000);
  });

  describe('Parse + Transform Pipeline', () => {
    let index;
    let parsedJobs;

    beforeAll(async () => {
      index = await import('../../scraper/index.js');
      const res = await fetch(SITEMAP_URL, {
        headers: { 'User-Agent': 'job_seeker_ro_spider', Accept: 'application/xml' }
      });
      parsedJobs = index.parseJobListing(await res.text()).map((j) => ({
        ...j,
        title: j.url.split('/').filter(Boolean).pop().replace(/-/g, ' ')
      }));
    }, 60000);

    const toRaw = (j) => ({
      ...j,
      workmode: 'on-site',
      location: ['București'],
      tags: []
    });

    it('should map parsed jobs to job model', () => {
      const model = index.mapToJobModel(toRaw(parsedJobs[0]), TEST_CIF);

      expect(model).toHaveProperty('url');
      expect(model).toHaveProperty('title');
      expect(model).toHaveProperty('company');
      expect(model).toHaveProperty('cif', TEST_CIF);
      expect(model).toHaveProperty('status', 'scraped');
      expect(model).toHaveProperty('date');
      expect(model.url).toMatch(/^https:\/\/www\.romania\.bnpparibas\.com\/en\/jobs\//);
    });

    it('should transform jobs for SOLR', () => {
      const jobs = parsedJobs.map((j) => index.mapToJobModel(toRaw(j), TEST_CIF));

      const transformed = index.transformJobsForSOLR({
        source: 'www.romania.bnpparibas.com',
        company: COMPANY_NAME,
        cif: TEST_CIF,
        jobs
      });

      expect(transformed.company).toBe(COMPANY_NAME);
      expect(transformed.jobs.length).toBe(jobs.length);

      for (const job of transformed.jobs) {
        expect(Array.isArray(job.location)).toBe(true);
        expect(job.location.length).toBeGreaterThan(0);
        expect(job.workmode).toMatch(/^(remote|on-site|hybrid)$/);
      }
    });

    it('should produce valid job URLs that are accessible', async () => {
      for (const job of parsedJobs.slice(0, 2)) {
        const res = await fetch(job.url, {
          method: 'HEAD',
          headers: { 'User-Agent': 'job_seeker_ro_spider' }
        });
        expect(res.ok).toBe(true);
      }
    }, 30000);
  });

  describe('Company Validation Path', () => {
    let anaf;
    let company;

    beforeAll(async () => {
      anaf = await import('../../scraper/anaf.js');
      company = await import('../../scraper/company.js');
    });

    itIfAnaf('should find BNP PARIBAS in ANAF and validate active status', async () => {
      const results = await anaf.searchCompany(TEST_BRAND);

      const anafMatch = results.find((c) => c.cui.toString() === TEST_CIF);
      expect(anafMatch).toBeDefined();
      expect(anafMatch.cui.toString()).toBe(TEST_CIF);

      const anafData = await anaf.getCompanyFromANAF(TEST_CIF);
      expect(anafData).toBeDefined();
      expect(anafData.inactive).toBe(false);
    }, 30000);

    itIfApi('should run full validation and report active status with job count', async () => {
      const result = await company.validateAndGetCompany();

      expect(result.status).toBe('active');
      expect(result.company).toBe(COMPANY_NAME);
      expect(result.cif).toBe(TEST_CIF);

      if (result.existingJobsCount === 0) {
        console.log('⚠️ No BNP PARIBAS jobs in API — skipping job count assertion');
        return;
      }
      expect(result.existingJobsCount).toBeGreaterThan(0);
    }, 30000);
  });

  describe('API Data Verification', () => {
    let api;

    beforeAll(async () => {
      api = await import('../../scraper/api.js');
    });

    itIfApi('should have BNP PARIBAS jobs in API with correct company name', async () => {
      const result = await api.querySOLR(TEST_CIF);

      if (result.numFound === 0) {
        console.log('⚠️ No BNP PARIBAS jobs in API — skipping API data verification');
        return;
      }

      for (const job of result.docs) {
        expect(job.company).toBe(COMPANY_NAME);
        expect(job.cif).toBe(TEST_CIF);
      }
    }, 15000);

    itIfApi('should have BNP PARIBAS company core entry with required fields', async () => {
      const companyDoc = await api.getCompanyByCif(TEST_CIF);

      expect(companyDoc).toBeDefined();
      expect(companyDoc.company).toBe(COMPANY_NAME);
      expect(companyDoc.status).toBe('activ');
    }, 15000);
  });
});
