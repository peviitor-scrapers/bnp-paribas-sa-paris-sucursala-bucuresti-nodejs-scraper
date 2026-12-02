/**
 * Scraper for BNP PARIBAS S.A. PARIS SUCURSALA BUCURESTI -> peviitor.ro
 *
 * Source: https://www.romania.bnpparibas.com/en/jobs/
 *         (official jobs sitemap: /jobs-sitemap.xml)
 *
 * GDPR-compliant: extracts ONLY the job title and the canonical employer URL,
 * plus optional non-personal fields that are clearly stated by the source
 * (location, work mode, technology tags). No job description text, no CVs,
 * no candidate personal data.
 */

import fetch from "node-fetch";
import * as cheerio from "cheerio";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { validateAndGetCompany } from "./company.js";
import { querySOLR, upsertJobs, upsertCompany, deleteJobByUrl } from "./api.js";
import { generateJobsMarkdown } from "./markdown-generator.js";
import companyConfig from "./config/company.js";
import scraperConfig from "./config/scraper.js";

const COMPANY_CIF = companyConfig.id;
const JOB_BASE = scraperConfig.apiBase;
const SITEMAP_PATH = scraperConfig.sitemapPath;
const DEFAULT_LOCATION = scraperConfig.defaultLocation || "București";
const TIMEOUT = 15000;
const UA = "job_seeker_ro_spider";

const DRY_RUN =
  process.env.DRY_RUN === "1" || process.argv.includes("--dry-run");
const TEST_ONLY_ONE_PAGE = process.argv.includes("--test");

let COMPANY_NAME = companyConfig.company;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TAG_PATTERNS = [
  [/\bjava\b/i, "java"],
  [/\bjavascript\b/i, "javascript"],
  [/\btypescript\b/i, "typescript"],
  [/\bpython\b/i, "python"],
  [/\bc\+\+/i, "c++"],
  [/\bc#/i, "c#"],
  [/\bgolang\b/i, "go"],
  [/\breact\b/i, "react"],
  [/\bangular\b/i, "angular"],
  [/\bnode(\.js)?\b/i, "node"],
  [/\baws\b/i, "aws"],
  [/\bazure\b/i, "azure"],
  [/\bgcp\b/i, "gcp"],
  [/\bdocker\b/i, "docker"],
  [/\bkubernetes\b/i, "kubernetes"],
  [/\blinux\b/i, "linux"],
  [/\bagile\b/i, "agile"],
  [/\bscrum\b/i, "scrum"],
  [/\brest\s+apis?\b/i, "rest"],
  [/\bsql\b/i, "sql"],
  [/\bmicroservices?\b/i, "microservices"],
  [/\bdevops\b/i, "devops"],
  [/\bci\/cd\b/i, "ci/cd"],
  [/\bgit\b/i, "git"],
  [/\bjenkins\b/i, "jenkins"],
  [/\bansible\b/i, "ansible"],
  [/\bplaywright\b/i, "playwright"],
  [/\bselenium\b/i, "selenium"],
  [/\bjmeter\b/i, "jmeter"],
  [/\bgrafana\b/i, "grafana"],
  [/\bdynatrace\b/i, "dynatrace"]
];

const ROMANIAN_CITIES = [
  "Bucharest", "București", "Bucureşti", "Bucuresti",
  "Cluj-Napoca", "Cluj Napoca", "Cluj", "Timișoara", "Timisoara",
  "Iași", "Iasi", "Brașov", "Braşov", "Brasov", "Constanța", "Constanta",
  "Craiova", "Bacău", "Bacau", "Sibiu", "Târgu Mureș", "Targu Mures",
  "Oradea", "Baia Mare", "Satu Mare", "Ploiești", "Ploiesti",
  "Pitești", "Pitesti", "Arad", "Galați", "Galati", "Brăila", "Braila",
  "Drobeta-Turnu Severin", "Râmnicu Vâlcea", "Ramnicu Valcea", "Buzău",
  "Buzau", "Botoșani", "Botosani", "Zalău", "Zalau", "Hunedoara", "Deva",
  "Suceava", "Bistrița", "Bistrita", "Tulcea", "Călărași", "Calarasi",
  "Giurgiu", "Alba Iulia", "Slatina", "Piatra Neamț", "Piatra Neamt",
  "Roman", "Dumbrăvița", "Dumbravita", "Voluntari", "Popești-Leordeni",
  "Popesti-Leordeni", "Chitila", "Mogoșoaia", "Mogosoaia", "Otopeni"
];

const CITY_SET = new Set(ROMANIAN_CITIES.map((c) => c.toLowerCase()));

function decodeHtml(value) {
  return cheerio.load(`<div>${value || ""}</div>`)("div").text().trim();
}

function canonicalUrl(raw) {
  try {
    const url = new URL(raw);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function isValidJobUrl(url) {
  if (!url) return false;
  if (url.includes("?") || url.includes("&")) return false;

  // The canonical, working English job URLs live under /en/jobs/<slug>/.
  // Some legacy entries in the WordPress API point to /jobs/<slug>/ which
  // currently return 404, so they are intentionally skipped.
  if (!url.startsWith(`${JOB_BASE}/en/jobs/`)) return false;
  return url !== `${JOB_BASE}/en/jobs` && url !== `${JOB_BASE}/en/jobs/`;
}

function normalizeCity(value) {
  const city = String(value || "").trim();
  if (!city) return "";

  const fixes = {
    "bucharest": "București",
    "bucureşti": "București",
    "bucuresti": "București",
    "braşov": "Brașov",
    "brasov": "Brașov",
    "timişoara": "Timișoara",
    "timisoara": "Timișoara",
    "iaşi": "Iași",
    "iasi": "Iași",
    "constanţa": "Constanța",
    "constanta": "Constanța",
    "târgu mureş": "Târgu Mureș",
    "targu mures": "Târgu Mureș"
  };

  return fixes[city.toLowerCase()] || city;
}

/**
 * Extracts the job's own location from a detail page.
 *
 * BNP Paribas embeds:
 *   var bnppJobLocation = {"data":"{\"city\":\"Bucuresti\",\"loc\":\"RO-...\"}"};
 */
export function extractLocation(html) {
  const match = String(html || "").match(
    /var\s+bnppJobLocation\s*=\s*(\{.*?\})\s*;/s
  );
  if (!match) return undefined;

  try {
    const outer = JSON.parse(match[1]);
    const inner = JSON.parse(outer.data || "{}");
    const city = normalizeCity(inner.city || inner.area || "");
    if (!city) return undefined;
    if (!CITY_SET.has(city.toLowerCase())) return undefined;
    return city;
  } catch {
    return undefined;
  }
}

/**
 * Parses the Yoast jobs sitemap XML.
 * Returns canonical employer URLs under /en/jobs/<slug>/.
 */
export function parseJobListing(xml) {
  if (typeof xml !== "string") return [];
  const seen = new Set();
  const jobs = [];
  const locRe = /<loc>([^<]+)<\/loc>/g;
  let m;

  while ((m = locRe.exec(xml))) {
    const url = canonicalUrl(decodeHtml(m[1]));
    if (!isValidJobUrl(url) || seen.has(url)) continue;
    seen.add(url);
    jobs.push({ url });
  }

  return jobs;
}

export function detectWorkmode(text) {
  const t = String(text || "").toLowerCase();
  if (/\bhybrid\b|\bhibrid\b/.test(t)) return "hybrid";
  if (/\bon-?site\b|\bat the office\b|\boffice[- ]based\b/.test(t)) return "on-site";
  if (/\bremote\b|\bwork from home\b/.test(t)) return "remote";
  return undefined;
}

export function extractTags(text) {
  const tags = TAG_PATTERNS.filter(([re]) => re.test(text)).map(([, tag]) => tag);
  return [...new Set(tags)].slice(0, 20);
}

async function fetchJobsSitemap() {
  const url = `${JOB_BASE}${SITEMAP_PATH}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT),
    headers: { "User-Agent": UA, Accept: "application/xml,text/xml,*/*" }
  });
  if (!res.ok) throw new Error(`Jobs sitemap error ${res.status}`);
  return res.text();
}

async function fetchJobDetails(url) {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT),
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" }
    });
    if (!res.ok) return {};

    const html = await res.text();
    const $ = cheerio.load(html);
    const title = decodeHtml($("h1").first().text()) || decodeHtml($("title").text().replace(/\s*-\s*Romania\s*$/, ""));
    const content = $(".jobs__content").text() || $("body").text();
    const tagSource = content.split(/What we offer|Who are we\?/i)[0];
    const location = extractLocation(html);

    return {
      title,
      location: location ? [location] : undefined,
      workmode: detectWorkmode(content),
      tags: extractTags(`${title} ${tagSource}`)
    };
  } catch (err) {
    console.log(`  Warning: could not fetch details for ${url}: ${err.message}`);
    return {};
  }
}

export async function scrapeAllListings(testOnlyOnePage = false) {
  const xml = await fetchJobsSitemap();
  let listings = parseJobListing(xml);
  if (testOnlyOnePage) listings = listings.slice(0, 1);

  const allJobs = [];
  for (const listing of listings) {
    console.log(`  Fetching details: ${listing.url}`);
    const details = await fetchJobDetails(listing.url);
    const title = details.title || listing.url.split("/").filter(Boolean).pop().replace(/-/g, " ");
    if (!title) continue;
    allJobs.push({
      url: listing.url,
      title,
      location: details.location || [DEFAULT_LOCATION],
      workmode: details.workmode,
      tags: details.tags
    });
    await sleep(250);
  }

  console.log(`Total jobs collected: ${allJobs.length}`);
  return allJobs;
}

export function mapToJobModel(rawJob, cif, companyName = COMPANY_NAME) {
  const now = new Date().toISOString();

  const job = {
    url: rawJob.url,
    title: rawJob.title,
    company: companyName,
    cif,
    location: rawJob.location?.length ? rawJob.location : undefined,
    tags: rawJob.tags?.length ? rawJob.tags : undefined,
    workmode: rawJob.workmode || undefined,
    date: now,
    status: "scraped"
  };

  Object.keys(job).forEach((k) => job[k] === undefined && delete job[k]);
  return job;
}

export function transformJobsForSOLR(payload) {
  const normalizeWorkmode = (wm) => {
    if (!wm) return undefined;
    const lower = String(wm).toLowerCase();
    if (lower.includes("remote")) return "remote";
    if (lower.includes("office") || lower.includes("on-site") || lower.includes("site")) {
      return "on-site";
    }
    return "hybrid";
  };

  const normalizeTags = (tags) =>
    [...new Set((tags || [])
      .map((t) => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim())
      .filter(Boolean))].slice(0, 20);

  return {
    ...payload,
    company: payload.company?.toUpperCase(),
    jobs: (payload.jobs || []).map((job) => {
      const validLocations = (job.location || [])
        .map(normalizeCity)
        .filter((loc) => {
          const lower = loc.toLowerCase().trim();
          if (lower === "romania" || lower === "românia") return true;
          return CITY_SET.has(lower);
        })
        .map((loc) => (loc.toLowerCase() === "romania" ? "România" : loc));

      return {
        ...job,
        location: validLocations.length ? validLocations : ["România"],
        tags: job.tags?.length ? normalizeTags(job.tags) : undefined,
        workmode: normalizeWorkmode(job.workmode)
      };
    })
  };
}

function loadState() {
  const file = path.join("data", "state.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return { last_run: null };
  }
}

function saveState(state) {
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(
    path.join("data", "state.json"),
    JSON.stringify(state, null, 2),
    "utf-8"
  );
}

function appendUploaded(urls) {
  if (!urls.length) return;
  fs.mkdirSync("data", { recursive: true });
  fs.appendFileSync(
    path.join("data", "uploaded_urls.txt"),
    urls.map((u) => `${u}\n`).join(""),
    "utf-8"
  );
}

async function main() {
  try {
    const state = loadState();

    console.log("=== Step 1: Get existing jobs from SOLR ===");
    const existingResult = DRY_RUN
      ? { numFound: 0, docs: [] }
      : await querySOLR(COMPANY_CIF);
    const existingUrls = new Set(existingResult.docs.map((d) => d.url).filter(Boolean));
    console.log(`Found ${existingResult.numFound} existing jobs in SOLR`);

    console.log("\n=== Step 2: Validate company via ANAF ===");
    const { company, cif, address, status } = await validateAndGetCompany();
    COMPANY_NAME = company;

    if (status === "inactive") {
      console.log("Company is INACTIVE — stopping without uploading.");
      return;
    }

    if (!DRY_RUN) {
      try {
        await upsertCompany({
          id: cif,
          company,
          brand: companyConfig.brand || undefined,
          status: "activ",
          location: address ? [address] : companyConfig.location,
          website: companyConfig.website,
          career: companyConfig.career,
          lastScraped: new Date().toISOString().split("T")[0]
        });
      } catch (err) {
        console.log(`Note: could not upsert company: ${err.message}`);
      }
    }

    console.log("\n=== Step 3: Scrape BNP Paribas careers ===");
    const rawJobs = await scrapeAllListings(TEST_ONLY_ONE_PAGE);
    const jobs = rawJobs.map((job) => mapToJobModel(job, cif));

    const payload = transformJobsForSOLR({
      source: "www.romania.bnpparibas.com",
      scrapedAt: new Date().toISOString(),
      company: COMPANY_NAME,
      cif,
      jobs
    });

    fs.mkdirSync("scraper", { recursive: true });
    fs.writeFileSync("scraper/jobs.json", JSON.stringify(payload, null, 2), "utf-8");
    console.log(`Saved scraper/jobs.json (${payload.jobs.length} jobs)`);

    const companyData = {
      id: cif,
      company: payload.company,
      brand: companyConfig.brand || undefined,
      status: "activ",
      location: address ? [address] : companyConfig.location,
      website: companyConfig.website,
      career: companyConfig.career,
      lastScraped: new Date().toISOString().split("T")[0]
    };

    const markdown = generateJobsMarkdown(companyData, payload.jobs);
    fs.mkdirSync("docs", { recursive: true });
    fs.writeFileSync("docs/jobs.md", markdown, "utf-8");
    fs.copyFileSync("scraper/config/company.json", "docs/company.json");
    console.log("Saved docs/jobs.md and docs/company.json");

    let uploaded = 0;
    if (DRY_RUN) {
      console.log("\n=== Step 4: DRY RUN — upload skipped ===");
    } else {
      console.log("\n=== Step 4: Upload jobs ===");
      await upsertJobs(payload.jobs);
      uploaded = payload.jobs.length;
      appendUploaded(payload.jobs.map((j) => j.url));

      const scrapedUrls = new Set(payload.jobs.map((j) => j.url));
      const staleUrls = [...existingUrls].filter((url) => !scrapedUrls.has(url));

      if (staleUrls.length) {
        console.log(`\n=== Step 4.5: Delete ${staleUrls.length} stale job(s) ===`);
        for (const url of staleUrls) {
          try {
            console.log(`  Deleting: ${url}`);
            await deleteJobByUrl(url);
          } catch (err) {
            console.warn(`  Failed to delete ${url}: ${err.message}`);
          }
        }
      } else {
        console.log("No stale jobs to delete.");
      }
    }

    console.log("\n=== Step 5: Summary ===");
    const finalResult = DRY_RUN
      ? { numFound: payload.jobs.length }
      : await querySOLR(COMPANY_CIF);
    console.log(`Fetched: ${rawJobs.length}`);
    console.log(`Uploaded: ${uploaded}`);
    console.log(`In SOLR after run: ${finalResult.numFound}`);
    console.log(`Dry run: ${DRY_RUN}`);

    saveState({
      ...state,
      last_run: new Date().toISOString(),
      fetched: rawJobs.length,
      uploaded,
      dry_run: DRY_RUN
    });

    console.log("\n=== DONE ===");
  } catch (err) {
    console.error("Scraper failed:", err);
    process.exit(1);
  }
}

export { fetchJobDetails, isValidJobUrl, canonicalUrl };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
