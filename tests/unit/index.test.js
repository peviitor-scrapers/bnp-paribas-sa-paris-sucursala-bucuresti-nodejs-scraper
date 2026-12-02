import { jest } from '@jest/globals';

describe('index.js Component Tests', () => {
  let index;

  beforeAll(async () => {
    index = await import('../../scraper/index.js');
  });

  describe('transformJobsForSOLR', () => {
    it('should keep Romanian locations and fall back to România', () => {
      const payload = {
        jobs: [
          { url: 'https://test.com/1', title: 'Job 1', location: ['România'] },
          { url: 'https://test.com/2', title: 'Job 2', location: ['Bucharest'] },
          { url: 'https://test.com/3', title: 'Job 3', location: ['Bulgaria'] },
          { url: 'https://test.com/4', title: 'Job 4', location: ['București'] },
          { url: 'https://test.com/5', title: 'Job 5', location: [] }
        ]
      };

      const result = index.transformJobsForSOLR(payload);

      expect(result.jobs[0].location).toEqual(['România']);
      expect(result.jobs[1].location).toEqual(['București']);
      expect(result.jobs[2].location).toEqual(['România']);
      expect(result.jobs[3].location).toEqual(['București']);
      expect(result.jobs[4].location).toEqual(['România']);
    });

    it('should keep company uppercase', () => {
      const payload = {
        source: 'www.romania.bnpparibas.com',
        company: 'bnp-paribas romania srl',
        cif: '37928029',
        jobs: [
          { url: 'https://test.com/1', title: 'Job 1', company: 'bnp-paribas', cif: '37928029' }
        ]
      };

      const result = index.transformJobsForSOLR(payload);

      expect(result.company).toBe('BNP-PARIBAS ROMANIA SRL');
    });

    it('should normalize workmode values', () => {
      const payload = {
        jobs: [
          { url: 'https://test.com/1', title: 'Job 1', workmode: 'Remote' },
          { url: 'https://test.com/2', title: 'Job 2', workmode: 'ON-SITE' },
          { url: 'https://test.com/3', title: 'Job 3', workmode: 'Hybrid' },
          { url: 'https://test.com/4', title: 'Job 4', workmode: 'hybrid' }
        ]
      };

      const result = index.transformJobsForSOLR(payload);

      expect(result.jobs[0].workmode).toBe('remote');
      expect(result.jobs[1].workmode).toBe('on-site');
      expect(result.jobs[2].workmode).toBe('hybrid');
      expect(result.jobs[3].workmode).toBe('hybrid');
    });

    it('should normalize tags to lowercase and strip diacritics', () => {
      const payload = {
        jobs: [
          {
            url: 'https://test.com/1',
            title: 'Job 1',
            tags: ['Java', 'C++', 'Testare Automată', 'java']
          }
        ]
      };

      const result = index.transformJobsForSOLR(payload);

      expect(result.jobs[0].tags).toEqual(['java', 'c++', 'testare automata']);
    });

    it('should handle empty jobs array', () => {
      const result = index.transformJobsForSOLR({ jobs: [] });
      expect(result.jobs).toEqual([]);
    });
  });

  describe('mapToJobModel', () => {
    it('should map raw job to job model format', () => {
      const rawJob = {
        url: 'https://www.romania.bnpparibas.com/en/jobs/123/',
        title: 'Senior Developer',
        location: ['București'],
        tags: ['java', 'spring'],
        workmode: 'hybrid'
      };

      const COMPANY_NAME = 'BNP PARIBAS S.A. PARIS SUCURSALA BUCURESTI';
      const COMPANY_CIF = '37928029';

      const result = index.mapToJobModel(rawJob, COMPANY_CIF, COMPANY_NAME);

      expect(result.url).toBe(rawJob.url);
      expect(result.title).toBe(rawJob.title);
      expect(result.company).toBe(COMPANY_NAME);
      expect(result.cif).toBe(COMPANY_CIF);
      expect(result.location).toEqual(rawJob.location);
      expect(result.tags).toEqual(rawJob.tags);
      expect(result.workmode).toBe(rawJob.workmode);
      expect(result.status).toBe('scraped');
      expect(result.date).toBeDefined();
    });

    it('should remove undefined fields', () => {
      const rawJob = {
        url: 'https://test.com/1',
        title: 'Job 1'
      };

      const result = index.mapToJobModel(rawJob, '37928029');

      expect(result.location).toBeUndefined();
      expect(result.tags).toBeUndefined();
      expect(result.workmode).toBeUndefined();
    });

    it('should handle missing title', () => {
      const rawJob = { url: 'https://test.com/1' };

      const result = index.mapToJobModel(rawJob, '37928029');

      expect(result.title).toBeUndefined();
      expect(result.url).toBe('https://test.com/1');
    });
  });

  describe('parseJobListing (jobs sitemap)', () => {
    const xml = (urls) =>
      `<?xml version="1.0" encoding="UTF-8"?><urlset>${urls
        .map((u) => `<url><loc>${u}</loc></url>`)
        .join('')}</urlset>`;

    it('should parse job URLs from the sitemap', () => {
      const jobs = index.parseJobListing(
        xml([
          'https://www.romania.bnpparibas.com/en/jobs/',
          'https://www.romania.bnpparibas.com/en/jobs/performance-testing-engineer/'
        ])
      );

      expect(jobs).toHaveLength(1);
      expect(jobs[0].url).toBe(
        'https://www.romania.bnpparibas.com/en/jobs/performance-testing-engineer/'
      );
    });

    it('should decode HTML entities in URLs', () => {
      const jobs = index.parseJobListing(
        xml(['https://www.romania.bnpparibas.com/en/jobs/full-stack-lead/?a=1&amp;b=2'])
      );

      expect(jobs[0].url).toBe(
        'https://www.romania.bnpparibas.com/en/jobs/full-stack-lead/'
      );
    });

    it('should skip legacy /jobs/ URLs that return 404', () => {
      const jobs = index.parseJobListing(
        xml([
          'https://www.romania.bnpparibas.com/jobs/charge-de-controle-operationnel-permanent/'
        ])
      );

      expect(jobs).toEqual([]);
    });

    it('should deduplicate by canonical URL', () => {
      const jobs = index.parseJobListing(
        xml([
          'https://www.romania.bnpparibas.com/en/jobs/test/',
          'https://www.romania.bnpparibas.com/en/jobs/test/?utm_source=x'
        ])
      );

      expect(jobs).toHaveLength(1);
    });

    it('should skip non-job and empty entries', () => {
      expect(index.parseJobListing('')).toEqual([]);
      expect(index.parseJobListing(null)).toEqual([]);
      expect(
        index.parseJobListing(
          xml([
            'https://www.romania.bnpparibas.com/en/jobs/',
            'https://example.com/en/jobs/foo/'
          ])
        )
      ).toEqual([]);
    });
  });

  describe('extractLocation', () => {
    it('should extract and normalize the location from the detail page', () => {
      const html = `
        <script>
          var bnppJobLocation = {"data":"{\\"latlon\\":[\\"44.4\\",\\"26.1\\"],\\"country\\":\\"RO\\",\\"area\\":\\"Bucureşti\\",\\"city\\":\\"Bucuresti\\",\\"loc\\":\\"RO-Bucureşti-Bucuresti\\"}"};
        </script>`;

      expect(index.extractLocation(html)).toBe('București');
    });

    it('should return undefined for unknown or missing locations', () => {
      expect(index.extractLocation('<html></html>')).toBeUndefined();
      expect(
        index.extractLocation(
          'var bnppJobLocation = {"data":"{\\"city\\":\\"Sofia\\"}"};'
        )
      ).toBeUndefined();
    });
  });

  describe('isValidJobUrl / canonicalUrl', () => {
    it('should accept canonical English job URLs only', () => {
      expect(
        index.isValidJobUrl(
          'https://www.romania.bnpparibas.com/en/jobs/performance-testing-engineer/'
        )
      ).toBe(true);
      expect(
        index.isValidJobUrl('https://www.romania.bnpparibas.com/careers/JobDetail/ROU-Test/1')
      ).toBe(false);
    });

    it('should strip query and hash from canonical URLs', () => {
      expect(
        index.canonicalUrl('https://www.romania.bnpparibas.com/en/jobs/test/?a=1#apply')
      ).toBe('https://www.romania.bnpparibas.com/en/jobs/test/');
    });
  });

  describe('detectWorkmode / extractTags', () => {
    it('should detect workmode from text', () => {
      expect(index.detectWorkmode('This is a hybrid role')).toBe('hybrid');
      expect(index.detectWorkmode('Fully remote position')).toBe('remote');
      expect(index.detectWorkmode('Office based')).toBe('on-site');
      expect(index.detectWorkmode('No work mode mentioned')).toBeUndefined();
    });

    it('should extract known technology tags', () => {
      expect(index.extractTags('Experience with Java, Linux and Docker')).toEqual([
        'java',
        'docker',
        'linux'
      ]);
      expect(index.extractTags('No relevant skills')).toEqual([]);
    });
  });
});
