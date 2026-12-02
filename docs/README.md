# job_seeker_ro_spider

**job_seeker_ro_spider** — scraper pentru job-urile BNP PARIBAS S.A. PARIS SUCURSALA BUCURESTI din România.

Extrage anunțurile din sitemap-ul oficial [BNP PARIBAS Careers](https://www.romania.bnpparibas.com/en/jobs/) (`/jobs-sitemap.xml`) și le publică în [peviitor.ro](https://peviitor.ro) prin API-ul Peviitor.

> **🌱 Derived scraper.** Acest repo a fost derivat din [EPAM template](https://github.com/sebiboga/epam-systems-international-srl-nodejs-scraper). Identitatea companiei trăiește în `scraper/config/company.json`.

## Identificare

Toate request-urile HTTP folosesc User-Agent-ul:

```
job_seeker_ro_spider
```

## Ce face

1. **Validează compania** — interoghează API-ul public ANAF ([demoanaf.ro](https://demoanaf.ro), cu fallback pe [cuiscan.ro](https://cuiscan.ro)) după CIF-ul BNP PARIBAS (37928029) și verifică:
   - Denumirea oficială: BNP PARIBAS S.A. PARIS SUCURSALA BUCURESTI
   - Status: activ/inactiv/radiat
   - Adresa completă din registrul comerțului
2. **Cross-validează cu Peviitor** — verifică existența companiei în API-ul Peviitor
3. **Scrape-uiește job-urile** — citește `/jobs-sitemap.xml`, apoi extrage din fiecare pagină `/en/jobs/<slug>/` titlul, locația, workmode-ul și tag-urile tehnice
4. **Transformă datele** — normalizează locațiile (doar orașe românești), tag-urile (lowercase), workmode-ul (remote/on-site/hybrid)
5. **Stochează în Peviitor** — upsert prin API-ul Peviitor (job-uri și date companie)
6. **Generează jobs.md** — fișier markdown cu informații companie + toate job-urile curente

## API-uri folosite

| API | URL | Autentificare |
|---|---|---|
| BNP Paribas jobs sitemap | `https://www.romania.bnpparibas.com/jobs-sitemap.xml` | Public (XML) |
| BNP Paribas job pages | `https://www.romania.bnpparibas.com/en/jobs/<slug>/` | Public (HTML) |
| ANAF (demoanaf) | `https://demoanaf.ro/api/...` | Public |
| ANAF fallback (CUIScan) | `https://cuiscan.ro/api.php?action=company&cui=CIF` | Public |
| Peviitor | `https://api.peviitor.ro/v1/` | Public |

## Robots.txt

BNP PARIBAS [robots.txt](https://www.romania.bnpparibas.com/robots.txt) permite sitemap-ul și paginile `/en/jobs/...`, dar interzice URL-urile cu query string (`Disallow: /*?`). De aceea scraperul folosește sitemap-ul, nu API-ul WordPress cu parametri.

Scraper-ul folosește rate limiting (250 ms între paginile de job), un singur User-Agent identificabil și cere doar URL-uri fără query string.

Pentru analiza completă, vezi [ai/ROBOTS.md](../ai/ROBOTS.md).

## Testare

```bash
# Toate testele
npm test

# Doar unitare
npm run test:unit

# Doar integrare (necesită ANAF live, Peviitor API conditional)
npm run test:integration

# Doar E2E (site real BNP PARIBAS + ANAF + Peviitor)
npm run test:e2e
```

Testele Peviitor API folosesc `itIfApi` — se auto-skip dacă API-ul Peviitor nu e disponibil.
