# mert.gg Tasarım v2 — Astro Uygulaması — Design

**Date:** 2026-08-10
**Status:** Approved
**Kaynak tasarım:** `design/doc.md` (Tasarım Kılavuzu v2) ve `design/mockup.html` (çalışan prototip) — bu ikisi zaten onaylı ve sabit; bu spec sadece bunların `apps/web` (Astro) projesine nasıl taşınacağını kapsar.

## Amaç

`design/mockup.html`'deki iki görünümü (ana sayfa, örnek yazı sayfası) gerçek Astro
sayfalarına dönüştürmek. Şimdilik tamamen statik: içerik sabit kodlanır, içerik
yönetim sistemi / content collections eklenmez. Bu bir sonraki iterasyonun konusu.

## Kapsam

Kapsamda:
- `src/pages/index.astro` — ana sayfa (mockup `view-home`)
- `src/pages/blog/kv-redis-yerine.astro` — tek örnek yazı sayfası (mockup `view-post`)
- Paylaşılan `BaseLayout` + bileşenler (header, footer, hero, kartlar, akış, TOC,
  verdict kutusu, kod bloğu, tema geçişi, okuma ilerleme çubuğu)
- `src/styles/global.css` — mockup'taki tasarım token'ları ve bileşen stilleri
- Teal marka rengiyle uyumlu `favicon.svg` + `theme-color` meta (doc.md §8.5'teki SVG)

Kapsam dışı (bilinçli olarak ertelendi):
- Content collections / gerçek yazı yönetim sistemi
- Gerçek portre fotoğrafı (mockup'taki kesikli çerçeve placeholder korunur)
- PNG ikon seti (favicon-16/32, apple-touch-icon, icon-192/512) ve OG görsel üretim pipeline'ı
- Gerçek TR/EN i18n (dil düğmesi görsel olarak durur, işlevsiz)
- Diğer nav sayfaları: Yazılar listesi, Konular, Hakkımda, Özgeçmiş (`href="#"` placeholder)
- Mockup'taki demo çubuğu (renk/görünüm switcher) — mockup zaten bunu "gerçek sitede
  olmayacak" diye işaretlemiş, taşınmıyor
- Shiki / gerçek sözdizimi vurgulama entegrasyonu — tek örnek kod bloğu mockup'taki
  gibi elle işaretlenmiş `<span class="k|s|n|c">` ile kalıyor

## Yapı

```
apps/web/src/
├── layouts/
│   └── BaseLayout.astro       # html shell, fontlar, tema-flash-önleme script, Header+Footer+slot
├── components/
│   ├── Header.astro
│   ├── Footer.astro
│   ├── ThemeToggle.astro
│   ├── ReadingProgress.astro
│   ├── Hero.astro
│   ├── IdCard.astro
│   ├── FeaturedCard.astro
│   ├── PostFeedItem.astro
│   ├── NowSection.astro
│   ├── ArticleHead.astro
│   ├── TableOfContents.astro
│   ├── VerdictBox.astro
│   ├── CodeBlock.astro
│   ├── PrevNext.astro
│   └── ShareAside.astro
├── styles/
│   └── global.css
└── pages/
    ├── index.astro
    └── blog/
        └── kv-redis-yerine.astro
```

## Bileşenler

**BaseLayout.astro**
- `<head>`: Google Fonts `<link>`'leri (Inter Tight, Inter, JetBrains Mono — mockup'taki
  gibi CDN üzerinden, self-host yok), `theme-color` meta (`#2dd4bf`), favicon linkleri.
- Tema flaşını önlemek için `<head>` içinde inline `<script>`: `localStorage`'dan
  kayıtlı temayı okuyup `data-theme` attribute'unu paint öncesi set eder (mockup'ta
  bu yoktu, gerçek sitede FOUC olmaması için ekleniyor).
- `Header` + `<slot />` + `Footer` render eder.

**Header.astro**
- Marka logosu (teal kare + "m"), nav linkleri (Anasayfa aktif/Yazılar → sırayla
  `#` veya gerçek route), `ThemeToggle`, arama/RSS ikon butonları (işlevsiz, görsel),
  dil butonu (işlevsiz, görsel).
- Sticky + `backdrop-filter`, scroll'da `is-stuck` sınıfı (vanilla `<script>`).

**ThemeToggle.astro**
- Tıklamada `document.documentElement.dataset.theme` değiştirir, `localStorage`'a yazar.
- `aria-pressed` taşır (doc.md §8 gereği).

**ReadingProgress.astro**
- Sabit üstte 2px çubuk, scroll oranına göre genişler (vanilla `<script>`).

**Hero.astro / IdCard.astro**
- Mockup'taki hero metni + kimlik kartı (portre placeholder, stack listesi, sosyal linkler)
  birebir taşınır.

**FeaturedCard.astro / PostFeedItem.astro**
- Ana sayfadaki 2 öne çıkan kart ve 8 akış öğesi, mockup içeriğiyle sabit kodlanır
  (frontmatter'da basit bir dizi olarak, ayrı bir data dosyasına gerek yok — tek
  sayfada kullanılıyor).

**NowSection.astro**
- "/şu sıralar" notu + açık kaynak repo listesi.

**ArticleHead.astro / TableOfContents.astro / VerdictBox.astro / CodeBlock.astro / PrevNext.astro / ShareAside.astro**
- Yazı sayfasının üç sütunlu düzeni (`--rail` / `--measure` / `--rail`), mockup'taki
  örnek yazı ("Workers KV ne zaman Redis'i yener") tam metniyle.
- `TableOfContents`: `IntersectionObserver` ile aktif başlık takibi (vanilla `<script>`,
  `rootMargin: '-130px 0px -70% 0px'` — mockup'taki gibi).
- `CodeBlock`: dil etiketi + kopyala butonu (`navigator.clipboard`, `execCommand`
  fallback — mockup'taki gibi).
- `≤1100px`'te sağ ray (`ShareAside`) gizlenir, `≤860px`'te tek sütun + TOC üstte kutu.

## CSS Stratejisi

`src/styles/global.css`, mockup'taki `<style>` bloğunun taşınmış hali:
- `:root` (tipografi ölçeği, boşluk sistemi, ölçüler), `[data-theme=dark]` /
  `[data-theme=light]` token blokları — doc.md §1'deki hex değerleriyle birebir.
- Demo çubuğu (`.demobar`, `.switch`, `.accents`) ve görünüm-değiştirme (`.view`,
  `.view.is-active`) stilleri **taşınmıyor** — gerçek sitede tek bir görünüm var,
  görünüm geçişi yok.
- Geri kalan bölümler (header, hero, kartlar, akış, footer, article/prose, verdict,
  codeblock, responsive breakpoint'ler) mockup'taki numaralı yorum yapısıyla aynı
  sırada taşınır.
- Framework/dependency eklenmiyor (Tailwind vb. yok) — düz CSS custom properties.

## JS Stratejisi

Framework bileşeni yok (React/Vue/Svelte eklenmiyor). Mockup zaten vanilla JS
kullanıyor; aynı yaklaşım Astro'nun component-scoped `<script>` etiketleriyle korunuyor:
- `ThemeToggle.astro` → tema geçişi
- `ReadingProgress.astro` → scroll dinleyici
- `TableOfContents.astro` → `IntersectionObserver`
- `CodeBlock.astro` → kopyala butonu
- `Header.astro` → sticky `is-stuck` sınıfı

Accent-renk switcher'ı (mockup'taki `ACCENTS` objesi ve buton grubu) taşınmıyor —
demo-only bir araçtı, gerçek sitede tek vurgu rengi (teal) sabit.

## İçerik

Sabit kodlanmış, content collections yok. Ana sayfa hero metni, kimlik kartı bilgileri,
2 öne çıkan kart, 8 akış öğesi ve örnek yazının tam metni (başlık, lead, 6 `h2` bölümü,
1 kod bloğu, verdict kutusu, prev/next) mockup'tan olduğu gibi taşınır — bunlar
placeholder değil, kullanıcının gerçek bio/içeriği.

## Favicon / Tema Rengi

- `public/favicon.svg` doc.md §8.5'teki SVG ile değiştirilir: teal (`#2dd4bf`) zemin,
  koyu kontur (`#04211d`) "M" işareti. Mevcut favicon jenerik Astro scaffold ikonu
  olduğu için bu bir renk *geçişi* değil, ilk marka kurulumu.
- `<meta name="theme-color">` → `#2dd4bf`.
- PNG türevleri (16/32/apple-touch/192/512) ve `og-default.png` bu spec'in kapsamı
  dışında (yukarıdaki "Kapsam dışı" bölümüne bakın).

## Test / Doğrulama

- `astro dev --background` ile geliştirme sunucusu ayağa kalkar, hata vermez.
- Ana sayfa ve `/blog/kv-redis-yerine/` tarayıcıda mockup ile görsel olarak eşleşir
  (Playwright ile snapshot alınıp mockup'la karşılaştırılır).
- Tema geçişi (koyu/açık) her iki sayfada da çalışır, `localStorage`'da kalıcı.
- TOC aktif başlık takibi, kod kopyalama butonu, okuma ilerleme çubuğu, sticky header
  kenarlığı — dördü de yazı sayfasında manuel test edilir.
- `≤1100px` ve `≤860px` breakpoint'lerinde yatay taşma olmaz (mockup'ta test edilen
  genişliklerle aynı: 1920/1440/1200/1024/860/768/600/390/320).
- `astro check` / build hatasız geçer (`pnpm --filter web build`).

## Open Decisions (deferred, not blocking this implementation)

- Content collections'a ne zaman geçileceği ve yazı verisinin nereden geleceği.
- Gerçek portre fotoğrafı ve beş platformda avatar güncellemesi (doc.md §6, §8.5).
- OG görsel üretim pipeline'ı (satori/@vercel/og) ve PNG ikon seti.
- Gerçek TR/EN i18n routing'i.
- Diğer nav sayfalarının (Yazılar listesi, Konular, Hakkımda, Özgeçmiş) inşası.
