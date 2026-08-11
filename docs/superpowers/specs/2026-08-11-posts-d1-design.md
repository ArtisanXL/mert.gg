# Yazıları Cloudflare D1'e Taşıma (markdown içerik) — Design

**Date:** 2026-08-11
**Status:** Approved

## Amaç

Şu anda `apps/web` sitesindeki tüm yazı içeriği (ana sayfa akışı, tek örnek yazı sayfası)
sabit kodlanmış HTML/veri. Bu, önceki spec'te (`2026-08-10-design-v2-implementation-design.md`)
"Open Decisions" bölümünde bilinçli olarak ertelenmişti: "Content collections'a ne zaman
geçileceği ve yazı verisinin nereden geleceği."

Bu spec, yazıları markdown formatında Cloudflare D1 veritabanında tutan, sayfaları SSR ile
DB'den render eden bir sisteme geçişi kapsar.

## Kapsam

Kapsamda:
- D1 şeması: `posts`, `tags`, `post_tags` tabloları
- `apps/web/content/posts/*.md` klasöründen D1'e yazan seed script'i
- Markdown → HTML render pipeline'ı (marked + github-slugger)
- `/blog/[slug].astro` dinamik route (mevcut `kv-redis-yerine.astro`'nun yerine)
- `index.astro`'nun Featured/Feed bölümlerinin D1'den SSR ile beslenmesi
- Mevcut tek gerçek yazının (`kv-redis-yerine`) markdown'a çevrilip DB'ye seed edilmesi
- `wrangler.jsonc`'e D1 binding eklenmesi, local dev D1 kurulumu

Kapsam dışı:
- Drizzle ORM veya başka bir sorgu builder (saf SQL / `env.DB.prepare()`)
- Gerçek syntax highlighting (Shiki) — kod blokları düz `<pre><code>` kalıyor
- VerdictBox gibi özel markdown bileşenleri (custom syntax) — markdown'a sadeleştirildi
- Admin UI / yazı oluşturma formu — içerik yönetimi seed script + elle düzenlenen `.md`
  dosyaları üzerinden
- Taslak önizleme sayfası, RSS, arama, tag'e göre filtreleme sayfası (Konular navı hâlâ
  placeholder) — şema bunlara izin veriyor ama sayfalar bu spec'in kapsamında değil
- PNG ikon seti, i18n, diğer nav sayfaları — önceki spec'te olduğu gibi ertelendi

## Veri Modeli

```sql
CREATE TABLE posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  content_md TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  is_featured INTEGER NOT NULL DEFAULT 0,
  topic TEXT NOT NULL,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE
);

CREATE TABLE post_tags (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, tag_id)
);
```

Notlar:
- `topic`, ArticleHead'deki tekil "Konu: Laravel × edge" alanı — `tags`'ten ayrı.
- `reading_time` kolonu yok; render anında `content_md`'nin kelime sayısından hesaplanır
  (~200 kelime/dk).
- `is_featured`, ana sayfadaki Featured bölümünü elle kontrol etmek için (otomatik "en son N"
  değil — kullanıcı kararı).
- `status`, SSR'da anında yayına çıkma riskine karşı draft/published ayrımı sağlar; sorgular
  `status='published'` filtreler.

Migration dosyası: `apps/web/migrations/0001_init.sql`, `wrangler d1 migrations apply` ile
uygulanır.

## İçerik ve Seed İş Akışı

Yazılar `apps/web/content/posts/*.md` altında frontmatter + markdown body olarak tutulur:

```md
---
slug: kv-redis-yerine
title: "Workers KV ne zaman Redis'i yener (ve ne zaman yenmez)"
excerpt: "Feature-flag store'umu Redis'ten Workers KV'ye taşımayı denedim..."
topic: "Laravel × edge"
tags: ["Cloudflare", "Edge Computing", "Laravel", "Veritabanı"]
status: published
is_featured: true
published_at: "2026-05-17"
---

## Neden taşımak istedim
...
```

`scripts/seed-posts.mjs`:
- `content/posts/*.md` dosyalarını okur, frontmatter'ı `gray-matter` ile parse eder
- Her post için `tags`/`post_tags` tablolarına upsert yapar
- `posts` tablosuna slug'a göre upsert yapar (`INSERT ... ON CONFLICT(slug) DO UPDATE`)
- Geçersiz `status` gibi frontmatter hatalarında script hata verip durur (sessiz yanlış veri
  yazmaz)
- Statement'ları geçici bir `.sql` dosyasına yazıp `wrangler d1 execute --file` ile çalıştırır
  (tek tek `execute` çağrısı yerine — D1 CLI'de daha güvenilir ve hızlı)
- İki mod: `pnpm --filter web seed:posts` (local D1), `pnpm --filter web seed:posts:remote`
  (prod D1)

Akış: `.md` dosyasını düzenle → seed script'i çalıştır → DB güncellenir. Yeni yazı eklemek de
aynı şekilde: yeni `.md` dosyası + seed.

## Render Pipeline

- **Markdown → HTML:** `marked` + `github-slugger` (başlıklara TOC ile eşleşen `id` üretmek
  için `marked`'ın heading renderer'ı override edilir). Çıktı: `{ html, headings: [{id,
  label}] }`.
- Kod blokları düz `<pre><code>` — syntax highlighting yok (bilinçli olarak kapsam dışı
  bırakıldı).
- VerdictBox gibi özel bileşenler markdown'a sadeleştirildi (düz tablo/liste, prose CSS'iyle
  stilleniyor) — render pipeline'ında özel bir custom-syntax işlemi yok.

## Sayfa Değişiklikleri

**`apps/web/src/pages/blog/[slug].astro`** (yeni, `kv-redis-yerine.astro`'nun yerine):
- `export const prerender = false`
- `env.DB`'den slug'a göre `status='published'` post + tag'lerini çeker; bulunamazsa 404
- Markdown render edilir; `headings` → `TableOfContents`, `html` → `<article class="prose"
  set:html={html}>`
- `ArticleHead`'e title/excerpt/tags/topic/published_at/hesaplanan reading time geçer
- `VerdictBox` bileşeni kullanılmıyor (kaldırıldı, markdown içeriğe taşındı)
- `PrevNext`, aynı sorgudan `published_at`'e göre önceki/sonraki post ile doldurulur (yoksa
  ilgili link gizlenir)

**`apps/web/src/pages/index.astro`:**
- `export const prerender = false`
- Featured: `is_featured=1 AND status='published' ORDER BY published_at DESC`
- Feed: `status='published' ORDER BY published_at DESC LIMIT 8`
- Placeholder (`href="#"`) öğeler kalkar; şu an tek gerçek post olduğu için Featured 1 kart,
  Feed 1 öğe gösterir

`CodeBlock.astro` bileşeni değişmiyor; `code` prop'u artık marked'ın ürettiği kaçışlanmış düz
`<code>` içeriğini alıyor (önceden elle işaretlenmiş renkli span'lar yerine).

## Local Dev / Altyapı

- `wrangler.jsonc`'e `d1_databases: [{ binding: "DB", database_name: "mert-gg-posts",
  database_id: "<create sonrası doldurulur>" }]` eklenir
- `wrangler d1 create mert-gg-posts` ile prod DB oluşturulur — bu, kalıcı bir Cloudflare
  kaynağı yarattığı için kullanıcı onayı ile çalıştırılır
- `astro dev`, Cloudflare adapter'ın platform proxy'si üzerinden local D1'e (miniflare/sqlite,
  `.wrangler/state` altında) otomatik bağlanır, ekstra config gerekmez
- `wrangler types` (mevcut `generate-types` script'i) `env.DB` için tip üretir

## Hata Yönetimi

- Slug bulunamazsa veya `status != 'published'` ise `/blog/[slug].astro` 404 döner
- Featured/feed sorguları boş dönerse ilgili bölüm boş liste ile render edilir, crash olmaz
- Seed script'te geçersiz frontmatter alanı varsa script hata verip durur

## Test / Doğrulama

- `pnpm --filter web seed:posts` sonrası `wrangler d1 execute --local --command "SELECT
  slug,status FROM posts"` ile satırların doğru geldiği kontrol edilir
- `astro dev --background` ile ana sayfa ve `/blog/kv-redis-yerine/` tarayıcıda kontrol edilir
  — görsel olarak öncekiyle (VerdictBox dışında) eşleşmeli
- `astro check` ve `pnpm --filter web build` hatasız geçmeli
- TOC aktif başlık takibi, kod kopyalama, tema geçişi, sticky header — değişmeyen bileşenler,
  regresyon olmadığı manuel kontrol edilir

## Open Decisions (deferred, not blocking this implementation)

- Admin UI / yazı oluşturma-düzenleme formu
- Gerçek syntax highlighting (Shiki)
- Tag'e göre filtreleme sayfası (Konular navı)
- RSS, arama
