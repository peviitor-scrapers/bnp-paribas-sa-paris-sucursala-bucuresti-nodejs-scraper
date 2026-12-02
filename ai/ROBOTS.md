# Robots.txt Analysis — BNP Paribas Careers

Sursa: https://www.romania.bnpparibas.com/robots.txt

## Reguli relevante

```
User-agent: *
Disallow: /wp-admin/
Allow: /wp-admin/admin-ajax.php
Disallow: /*?
Disallow: /wp-login.php
Allow: /*css?*
Allow: /*js?*
Sitemap: https://www.romania.bnpparibas.com/sitemap_index.xml
```

## Interpretare

| Cale | Accesibil? | Ce conține |
|---|---|---|
| `/jobs-sitemap.xml` | ✅ Allowed | Sitemap-ul oficial cu toate job-urile |
| `/en/jobs/<slug>/` | ✅ Allowed | Pagina unui job |
| `/wp-json/wp/v2/jobs?per_page=...` | ❌ Disallowed | API WordPress cu query string (`Disallow: /*?`) |
| `/wp-admin/` | ❌ Disallowed | Administrare WordPress |

## Recomandare

Scraper-ul citește doar `/jobs-sitemap.xml` și paginile `/en/jobs/<slug>/`, cu 250 ms delay între cereri și User-Agent `job_seeker_ro_spider`. Nu folosește API-ul WordPress cu query string, tocmai pentru a respecta `Disallow: /*?`.

**Concluzie**: Risc minim — căile folosite sunt permise explicit sau implicit.
