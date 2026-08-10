# mert.gg Tasarım v2 Uygulaması Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `design/mockup.html`'deki iki görünümü (ana sayfa, örnek yazı sayfası) `apps/web` Astro projesinde gerçek, statik sayfalara dönüştürmek.

**Architecture:** Framework eklenmiyor (React/Vue yok) — mockup'ın vanilla JS yaklaşımı Astro'nun component-scoped `<script>` etiketleriyle korunuyor. Tek bir `global.css` tasarım token'larını ve tüm bileşen stillerini taşıyor. İçerik sabit kodlanmış (content collections yok). Paylaşılan `BaseLayout` + küçük, tek-sorumluluklu `.astro` bileşenleri.

**Tech Stack:** Astro 7 (`apps/web`), `@astrojs/cloudflare` adapter (deploy bu plan kapsamında değil), düz CSS custom properties, Google Fonts CDN.

## Global Constraints

- Statik içerik: content collections veya başka bir CMS eklenmiyor — spec: "İçerik: Sabit kodlanmış... content collections yok".
- Yeni dependency/framework eklenmiyor (React/Vue/Tailwind vb. yok) — spec: "Framework/dependency eklenmiyor".
- Varsayılan tema koyu (`data-theme="dark"`), dil `lang="tr"`.
- `theme-color` meta değeri tam olarak `#2dd4bf` (doc.md §8.5).
- Dil (EN) düğmesi görsel olarak durur, işlevsizdir — tıklanabilir bir hedefi yok.
- Mockup'ın demo-only kısımları (renk/görünüm switcher çubuğu, `.view`/`.view.is-active` görünüm geçişi, `ACCENTS` JS objesi) **taşınmıyor**.
- Henüz inşa edilmeyen sayfalara giden nav linkleri (Yazılar listesi, Konular, Hakkımda, Özgeçmiş, diğer yazılar) `href="#"` kalır.
- Demobar kaldırıldığı için sticky header artık `top:0` (mockup'ta `top:47px` idi, demobar'ın 47px yüksekliğini telafi ediyordu). Bu, TOC/aside sticky offset'lerini ve `IntersectionObserver`/`scroll-margin-top` sabitlerini de etkiler: mockup'ın 130px/140px değerleri yerine 90px/110px/-100px kullanılır (gerekçe: gerçek header yüksekliği 60px + ~24-30px nefes payı, demobarın ~47px'i artık yok). Bu üç değer mockup'taki gibi birbirine eşit değil, bağımsız yuvarlanmış — işlevsel olarak sorun değil: `scroll-margin-top:110px`, `IntersectionObserver`'ın üst sınırı olan `100px`'ten büyük olduğu için bir başlığa tıklanınca hedef her zaman gözlem bandı içinde kalır ve TOC'ta aktif olarak işaretlenir. Bu rasyonel, Task 1'deki CSS yorumlarında ve Task 7'deki `IntersectionObserver` yorumunda tekrarlanır.

---

### Task 1: Global stylesheet + favicon + BaseLayout shell

**Files:**
- Create: `apps/web/src/styles/global.css`
- Modify: `apps/web/public/favicon.svg`
- Create: `apps/web/src/layouts/BaseLayout.astro`
- Modify: `apps/web/src/pages/index.astro` (geçici gövde — Task 3'te Hero ile değiştirilecek)

**Interfaces:**
- Consumes: yok (bu ilk task).
- Produces: `BaseLayout.astro` — `Props: { title: string; description: string; activeNav?: 'home' | 'posts' }`. Sonraki tüm sayfa task'ları bunu import edip kullanır. `global.css` tüm sonraki bileşenlerin kullandığı CSS sınıflarını tanımlar (`.wrap`, `.label`, `.btn`, `.card`, `.feed-item`, `.prose`, `.verdict`, `.codeblock`, vb.).

- [ ] **Step 1: `apps/web/src/styles/global.css` dosyasını oluştur**

```css
/* ==========================================================================
   mert.gg — tasarım sistemi
   Yön: terminal/mono karakteri korunur, ölçek ve kontrast yeniden kurulur
   ========================================================================== */

/* --- 1. TOKEN'LAR ------------------------------------------------------- */
:root{
  /* tipografi */
  --font-display:'Inter Tight',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
  --font-body:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
  --font-mono:'JetBrains Mono',ui-monospace,'SF Mono',Menlo,Consolas,monospace;

  /* ölçek — 1.25 oranlı, akışkan */
  --t-hero:clamp(2.6rem,1.6rem + 3.4vw,4.25rem);
  --t-h1:clamp(2.1rem,1.4rem + 2.4vw,3.25rem);
  --t-h2:clamp(1.5rem,1.25rem + .8vw,1.9rem);
  --t-h3:1.22rem;
  --t-body:1.0625rem;
  --t-lead:1.22rem;
  --t-small:.875rem;
  --t-label:.75rem;

  --lh-tight:1.06;
  --lh-snug:1.32;
  --lh-body:1.72;

  /* boşluk — 4px tabanlı */
  --s1:4px;  --s2:8px;  --s3:12px; --s4:16px; --s5:24px;
  --s6:32px; --s7:48px; --s8:64px; --s9:96px; --s10:128px;

  /* ölçüler */
  --page:1120px;
  --measure:68ch;
  --rail:200px;
  --radius:10px;
  --radius-lg:14px;

  --ease:cubic-bezier(.22,.61,.36,1);
}

/* koyu tema (varsayılan) */
[data-theme=dark]{
  --bg:#0a0a0b;
  --elev:#131316;
  --elev-2:#1a1a1e;
  --border:#26262b;
  --border-strong:#34343a;
  --text:#f2f2f4;
  --body:#c6c6ce;
  --muted:#85858f;
  --accent:#2dd4bf;
  --accent-hover:#5ee7d5;
  --accent-bg:rgba(45,212,191,.12);
  --accent-line:rgba(45,212,191,.34);
  --on-accent:#04211d;
  --ok:#4ade80;
  --no:#f87171;
  --ok-bg:rgba(74,222,128,.09);
  --no-bg:rgba(248,113,113,.09);
  --code-key:#5eead4;
  --code-str:#fbbf24;
  --code-num:#a78bfa;
  --code-com:#82828d;
  --shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.28);
  --header-bg:rgba(10,10,11,.78);
  color-scheme:dark;
}

/* açık tema */
[data-theme=light]{
  --bg:#faf9f7;
  --elev:#ffffff;
  --elev-2:#f4f2ee;
  --border:#e5e1da;
  --border-strong:#d2ccc1;
  --text:#16161a;
  --body:#3d3d45;
  --muted:#63636d;
  --accent:#0f766e;
  --accent-hover:#115e59;
  --accent-bg:rgba(15,118,110,.08);
  --accent-line:rgba(15,118,110,.30);
  --on-accent:#ffffff;
  --ok:#15803d;
  --no:#c81e1e;
  --ok-bg:rgba(21,128,61,.07);
  --no-bg:rgba(200,30,30,.06);
  --code-key:#0f766e;
  --code-str:#a16207;
  --code-num:#6d28d9;
  --code-com:#78787f;
  --shadow:0 1px 2px rgba(20,18,14,.05),0 8px 24px rgba(20,18,14,.06);
  --header-bg:rgba(250,249,247,.8);
  color-scheme:light;
}

/* --- 2. TEMEL ----------------------------------------------------------- */
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth}
body{
  margin:0;background:var(--bg);color:var(--body);
  font-family:var(--font-body);font-size:var(--t-body);line-height:var(--lh-body);
  -webkit-font-smoothing:antialiased;
  transition:background .3s var(--ease),color .3s var(--ease);
}
h1,h2,h3,h4{font-family:var(--font-display);color:var(--text);margin:0;letter-spacing:-.022em}
p{margin:0 0 var(--s5)}
a{color:inherit}
img{max-width:100%;display:block}
::selection{background:var(--accent-bg);color:var(--text)}

.label{
  font-family:var(--font-mono);font-size:var(--t-label);font-weight:500;
  letter-spacing:.11em;text-transform:uppercase;color:var(--muted);
}
.label--accent{color:var(--accent)}

.wrap{max-width:var(--page);margin-inline:auto;padding-inline:var(--s5)}

/* --- 4. ÜST BAR ---------------------------------------------------------- */
.site-header{
  position:sticky;top:0;z-index:100;
  background:var(--header-bg);
  backdrop-filter:saturate(180%) blur(14px);
  -webkit-backdrop-filter:saturate(180%) blur(14px);
  border-bottom:1px solid transparent;
  transition:border-color .25s var(--ease);
}
.site-header.is-stuck{border-bottom-color:var(--border)}
.site-header .wrap{display:flex;align-items:center;gap:var(--s5);
  height:60px;max-width:1280px}
.brand{display:flex;align-items:center;gap:var(--s2);font-family:var(--font-mono);
  font-weight:700;font-size:.95rem;color:var(--text);text-decoration:none;letter-spacing:-.02em}
.brand .dot{width:22px;height:22px;border-radius:6px;background:var(--accent);
  display:grid;place-items:center;color:var(--on-accent);font-size:.7rem;font-weight:700}
.brand span{color:var(--muted);font-weight:400}
.site-nav{display:flex;gap:var(--s5);margin-left:var(--s6);font-size:.9rem}
.site-nav a{color:var(--muted);text-decoration:none;position:relative;padding:4px 0;
  transition:color .18s var(--ease)}
.site-nav a:hover{color:var(--text)}
.site-nav a.active{color:var(--text)}
.site-nav a.active::after{content:'';position:absolute;left:0;right:0;bottom:-2px;
  height:2px;background:var(--accent);border-radius:2px}
.header-tools{margin-left:auto;display:flex;align-items:center;gap:var(--s2)}
.icon-btn{width:34px;height:34px;display:grid;place-items:center;border-radius:8px;
  border:1px solid transparent;background:none;color:var(--muted);cursor:pointer;
  transition:all .18s var(--ease);font-family:var(--font-mono);font-size:.7rem;font-weight:600}
.icon-btn:hover{color:var(--text);background:var(--elev);border-color:var(--border)}

.progress{position:fixed;top:0;left:0;height:2px;background:var(--accent);
  width:0;z-index:300;transition:width .1s linear}

/* --- 5. ANA SAYFA: HERO --------------------------------------------------- */
.hero{padding:var(--s10) 0 var(--s9);border-bottom:1px solid var(--border)}
.hero-grid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,.85fr);
  gap:var(--s8);align-items:start}
.hero h1{font-size:var(--t-hero);line-height:var(--lh-tight);font-weight:700;
  margin:var(--s4) 0 var(--s5);max-width:16ch}
.hero h1 em{font-style:normal;color:var(--accent)}
.hero-lead{font-size:var(--t-lead);line-height:1.6;color:var(--body);max-width:46ch;
  margin-bottom:var(--s6)}
.hero-actions{display:flex;gap:var(--s3);flex-wrap:wrap}

.btn{display:inline-flex;align-items:center;gap:var(--s2);padding:11px 20px;
  border-radius:8px;font-size:.9375rem;font-weight:500;text-decoration:none;
  border:1px solid transparent;cursor:pointer;transition:all .2s var(--ease);
  font-family:var(--font-body)}
.btn--primary{background:var(--accent);color:var(--on-accent);font-weight:600}
.btn--primary:hover{background:var(--accent-hover);transform:translateY(-1px)}
.btn--ghost{border-color:var(--border-strong);color:var(--text);background:transparent}
.btn--ghost:hover{background:var(--elev);border-color:var(--muted)}

.idcard{background:var(--elev);border:1px solid var(--border);border-radius:var(--radius-lg);
  padding:var(--s5);box-shadow:var(--shadow)}
.idcard-top{display:flex;gap:var(--s4);align-items:center;margin-bottom:var(--s5)}
.portrait{width:64px;height:64px;border-radius:12px;flex-shrink:0;
  border:1.5px dashed var(--accent-line);background:var(--accent-bg);
  display:grid;place-items:center;text-align:center;
  font-family:var(--font-mono);font-size:.5rem;line-height:1.3;color:var(--accent);
  letter-spacing:.04em;padding:4px}
.idcard-name{font-family:var(--font-display);font-weight:600;color:var(--text);
  font-size:1.0625rem;letter-spacing:-.02em}
.idcard-role{font-size:.875rem;color:var(--muted);line-height:1.45;margin-top:2px}
.stackrow{display:flex;justify-content:space-between;gap:var(--s4);
  padding:9px 0;border-top:1px solid var(--border);font-size:.8125rem}
.stackrow dt{color:var(--muted)}
.stackrow dd{margin:0;font-family:var(--font-mono);color:var(--text);font-size:.78rem}
.idcard dl{margin:0}
.idlinks{display:flex;gap:var(--s2);margin-top:var(--s5);flex-wrap:wrap}
.idlinks a{font-family:var(--font-mono);font-size:.7rem;letter-spacing:.05em;
  text-transform:uppercase;color:var(--muted);text-decoration:none;
  border:1px solid var(--border);border-radius:6px;padding:5px 9px;
  transition:all .18s var(--ease)}
.idlinks a:hover{color:var(--accent);border-color:var(--accent-line);background:var(--accent-bg)}

/* --- 6. BÖLÜM BAŞLIKLARI --------------------------------------------------- */
.section{padding:var(--s9) 0;border-bottom:1px solid var(--border)}
.section-head{display:flex;align-items:baseline;justify-content:space-between;
  gap:var(--s5);margin-bottom:var(--s6);flex-wrap:wrap}
.section-head h2{font-size:var(--t-h2);font-weight:600;line-height:var(--lh-snug)}
.section-head .label{margin-bottom:var(--s2);display:block}
.link-more{font-size:.875rem;color:var(--accent);text-decoration:none;
  display:inline-flex;align-items:center;gap:6px;transition:gap .2s var(--ease)}
.link-more:hover{gap:11px}

/* --- 7. ÖNE ÇIKAN KARTLAR --------------------------------------------------- */
.featured{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s5)}
.card{
  position:relative;display:flex;flex-direction:column;text-decoration:none;
  background:var(--elev);border:1px solid var(--border);border-radius:var(--radius-lg);
  padding:var(--s6) var(--s5) var(--s5);overflow:hidden;
  transition:border-color .22s var(--ease),transform .22s var(--ease),box-shadow .22s var(--ease);
}
.card::before{content:'';position:absolute;inset:0 0 auto;height:2px;
  background:var(--accent);transform:scaleX(0);transform-origin:left;
  transition:transform .3s var(--ease)}
.card:hover{border-color:var(--border-strong);transform:translateY(-2px);box-shadow:var(--shadow)}
.card:hover::before{transform:scaleX(1)}
.card-idx{position:absolute;top:var(--s4);right:var(--s5);
  font-family:var(--font-mono);font-size:.7rem;color:var(--muted);opacity:.6}
.card h3{font-size:1.28rem;font-weight:600;line-height:1.28;margin-bottom:var(--s3);
  letter-spacing:-.025em}
.card:hover h3{color:var(--accent)}
.card p{font-size:.9375rem;line-height:1.62;color:var(--body);margin-bottom:var(--s5)}
.card-foot{display:flex;align-items:center;justify-content:space-between;gap:var(--s3);
  margin-top:auto;padding-top:var(--s4);border-top:1px solid var(--border)}

.tags{display:flex;gap:6px;flex-wrap:wrap}
.tag{font-family:var(--font-mono);font-size:.68rem;letter-spacing:.05em;
  color:var(--muted);background:var(--elev-2);border:1px solid var(--border);
  border-radius:5px;padding:3px 7px;white-space:nowrap}
.meta{font-family:var(--font-mono);font-size:.72rem;color:var(--muted);white-space:nowrap}

/* --- 8. YAZI AKIŞI ---------------------------------------------------------- */
.feed{border-top:1px solid var(--border)}
.feed-item{
  display:grid;grid-template-columns:44px minmax(0,1fr) auto auto 24px;
  align-items:center;gap:var(--s4);
  padding:var(--s4) var(--s3);border-bottom:1px solid var(--border);
  text-decoration:none;position:relative;
  transition:background .18s var(--ease);
}
.feed-item::after{content:'';position:absolute;left:0;top:0;bottom:0;width:2px;
  background:var(--accent);transform:scaleY(0);transition:transform .22s var(--ease)}
.feed-item:hover{background:var(--elev)}
.feed-item:hover::after{transform:scaleY(1)}
.feed-num{font-family:var(--font-mono);font-size:.72rem;color:var(--muted);opacity:.55}
.feed-title{font-family:var(--font-display);font-weight:500;color:var(--text);
  font-size:1.0625rem;letter-spacing:-.018em;line-height:1.35}
.feed-item:hover .feed-title{color:var(--accent)}
.feed-arrow{font-family:var(--font-mono);color:var(--muted);opacity:0;
  transition:all .22s var(--ease);text-align:right}
.feed-item:hover .feed-arrow{opacity:1;color:var(--accent)}

/* --- 9. ŞU SIRALAR ---------------------------------------------------------- */
.now{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--s7)}
.now-note{font-size:1.0625rem;line-height:1.68}
.now-note h3{font-size:var(--t-h3);font-weight:600;margin-bottom:var(--s3)}

/* --- 10. ALT BİLGİ ---------------------------------------------------------- */
.site-footer{padding:var(--s9) 0 var(--s6);font-size:.9rem}
.footer-grid{display:grid;grid-template-columns:1.4fr repeat(3,1fr);gap:var(--s7);
  margin-bottom:var(--s8)}
.footer-grid h4{font-family:var(--font-mono);font-size:var(--t-label);font-weight:500;
  letter-spacing:.11em;text-transform:uppercase;color:var(--muted);margin-bottom:var(--s4)}
.footer-grid ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.footer-grid a{color:var(--body);text-decoration:none;transition:color .18s var(--ease)}
.footer-grid a:hover{color:var(--accent)}
.footer-bottom{display:flex;justify-content:space-between;gap:var(--s5);flex-wrap:wrap;
  padding-top:var(--s5);border-top:1px solid var(--border);
  font-family:var(--font-mono);font-size:.72rem;color:var(--muted)}

/* --- 11. YAZI SAYFASI -------------------------------------------------------- */
.article-head{padding:var(--s8) 0 var(--s7);border-bottom:1px solid var(--border)}
.article-head .wrap{max-width:calc(var(--measure) + 2 * var(--s5))}
.crumbs{font-family:var(--font-mono);font-size:.72rem;color:var(--muted);
  margin-bottom:var(--s5);letter-spacing:.04em}
.crumbs a{color:var(--muted);text-decoration:none}
.crumbs a:hover{color:var(--accent)}
.article-head h1{font-size:var(--t-h1);line-height:1.08;font-weight:700;
  margin:var(--s4) 0 var(--s5)}
.article-lead{font-size:var(--t-lead);line-height:1.6;color:var(--body);margin-bottom:var(--s6)}
.byline{display:flex;align-items:center;gap:var(--s4);flex-wrap:wrap;
  font-family:var(--font-mono);font-size:.78rem;color:var(--muted)}
.byline .who{display:flex;align-items:center;gap:9px;color:var(--text)}
.byline .avatar{width:28px;height:28px;border-radius:50%;border:1.5px dashed var(--accent-line);
  background:var(--accent-bg);display:grid;place-items:center;font-size:.55rem;color:var(--accent)}

.article-body{
  display:grid;
  grid-template-columns:var(--rail) minmax(0,var(--measure)) var(--rail);
  gap:var(--s8);justify-content:center;
  padding:var(--s8) var(--s5) var(--s10);
  max-width:1240px;margin-inline:auto;
}
/* top/scroll-margin-top/rootMargin offsetleri gerçek header yüksekliğine (60px, demobar yok) göre hesaplandı — bkz. plan Global Constraints */
.toc{position:sticky;top:90px;align-self:start;font-size:.85rem}
.toc h4,.aside h4{font-family:var(--font-mono);font-size:var(--t-label);font-weight:500;
  letter-spacing:.11em;text-transform:uppercase;color:var(--muted);margin-bottom:var(--s4)}
.toc ul{list-style:none;margin:0;padding:0;display:grid;gap:2px;
  border-left:1px solid var(--border)}
.toc a{display:block;padding:6px 0 6px var(--s4);color:var(--muted);text-decoration:none;
  border-left:2px solid transparent;margin-left:-1px;line-height:1.4;
  transition:all .18s var(--ease)}
.toc a:hover{color:var(--text)}
.toc a.active{color:var(--accent);border-left-color:var(--accent)}
.aside{position:sticky;top:90px;align-self:start;font-size:.85rem}
.aside ul{list-style:none;margin:0 0 var(--s6);padding:0;display:grid;gap:9px}
.aside a{color:var(--muted);text-decoration:none;transition:color .18s var(--ease)}
.aside a:hover{color:var(--accent)}

.prose{font-size:var(--t-body);line-height:var(--lh-body);color:var(--body)}
/* scroll-margin-top: gerçek header yüksekliğine göre 110px (bkz. .toc top ve IntersectionObserver notu) */
.prose h2{font-size:var(--t-h2);font-weight:600;line-height:var(--lh-snug);
  margin:var(--s8) 0 var(--s4);scroll-margin-top:110px;position:relative}
.prose h2 .hash{position:absolute;left:-1.4em;color:var(--accent);opacity:0;
  font-family:var(--font-mono);font-weight:400;transition:opacity .18s var(--ease)}
.prose h2:hover .hash{opacity:.55}
.prose h3{font-size:var(--t-h3);font-weight:600;margin:var(--s6) 0 var(--s3)}
.prose ul{padding-left:1.3em;margin:0 0 var(--s5)}
.prose li{margin-bottom:9px}
.prose li::marker{color:var(--accent)}
.prose a{color:var(--text);text-decoration:none;
  background-image:linear-gradient(var(--accent-line),var(--accent-line));
  background-size:100% 1px;background-position:0 100%;background-repeat:no-repeat;
  padding-bottom:1px;transition:background-size .2s var(--ease),color .2s var(--ease)}
.prose a:hover{color:var(--accent);background-size:100% 2px}
.prose strong{color:var(--text);font-weight:600}

code{font-family:var(--font-mono);font-size:.86em;background:var(--elev-2);
  border:1px solid var(--border);border-radius:5px;padding:1px 5px;color:var(--text)}

.codeblock{position:relative;margin:var(--s6) 0;border:1px solid var(--border);
  border-radius:var(--radius);background:var(--elev);overflow:hidden}
.codeblock-bar{display:flex;align-items:center;justify-content:space-between;
  padding:8px var(--s4);border-bottom:1px solid var(--border);background:var(--elev-2)}
.codeblock-lang{font-family:var(--font-mono);font-size:.68rem;letter-spacing:.09em;
  text-transform:uppercase;color:var(--muted)}
.copy-btn{font-family:var(--font-mono);font-size:.68rem;letter-spacing:.06em;
  text-transform:uppercase;background:none;border:1px solid var(--border);
  color:var(--muted);border-radius:5px;padding:3px 9px;cursor:pointer;
  transition:all .18s var(--ease)}
.copy-btn:hover{color:var(--accent);border-color:var(--accent-line);background:var(--accent-bg)}
.codeblock pre{margin:0;padding:var(--s4);overflow-x:auto;
  font-family:var(--font-mono);font-size:.84rem;line-height:1.72;color:var(--text)}
.k{color:var(--code-key)}.s{color:var(--code-str)}.n{color:var(--code-num)}.c{color:var(--code-com)}

.verdict{display:grid;gap:var(--s3);margin:var(--s7) 0;padding:var(--s5);
  border-radius:var(--radius);border:1px solid var(--border);background:var(--elev)}
.verdict h4{font-family:var(--font-mono);font-size:var(--t-label);letter-spacing:.11em;
  text-transform:uppercase;color:var(--muted);font-weight:500;margin:0 0 var(--s2)}
.verdict-row{display:grid;grid-template-columns:22px 1fr;gap:var(--s3);
  align-items:start;font-size:.95rem;line-height:1.6}
.verdict-row .mark{font-family:var(--font-mono);font-weight:700;font-size:.95rem;
  width:22px;height:22px;border-radius:5px;display:grid;place-items:center;margin-top:1px}
.verdict-row.yes .mark{color:var(--ok);background:var(--ok-bg)}
.verdict-row.no .mark{color:var(--no);background:var(--no-bg)}
.verdict-row.yes strong{color:var(--ok)}
.verdict-row.no strong{color:var(--no)}

.article-end{margin-top:var(--s9);padding-top:var(--s6);border-top:1px solid var(--border)}
.prevnext{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s4);
  margin-top:var(--s6)}
.pn{display:block;text-decoration:none;padding:var(--s4) var(--s5);
  border:1px solid var(--border);border-radius:var(--radius);background:var(--elev);
  transition:all .2s var(--ease)}
.pn:hover{border-color:var(--accent-line);background:var(--accent-bg)}
.pn .label{display:block;margin-bottom:6px}
.pn strong{font-family:var(--font-display);font-weight:500;color:var(--text);
  font-size:.95rem;line-height:1.35;letter-spacing:-.018em}
.pn.next{text-align:right}

/* --- 13. RESPONSIVE ---------------------------------------------------------- */
@media (max-width:1100px){
  .article-body{grid-template-columns:var(--rail) minmax(0,1fr);gap:var(--s7)}
  .aside{display:none}
}
@media (max-width:860px){
  :root{--t-body:1.03rem}
  .hero-grid,.now,.featured{grid-template-columns:1fr;gap:var(--s6)}
  .hero{padding:var(--s8) 0 var(--s7)}
  .section{padding:var(--s8) 0}
  .article-body{grid-template-columns:minmax(0,1fr);padding-top:var(--s6)}
  .toc{position:static;margin-bottom:var(--s6);padding:var(--s4);
    border:1px solid var(--border);border-radius:var(--radius);background:var(--elev)}
  .footer-grid{grid-template-columns:repeat(2,1fr);gap:var(--s6)}
  .site-nav{display:none}
  .feed-item{grid-template-columns:34px minmax(0,1fr) auto;row-gap:6px}
  .feed-item .tags,.feed-item .feed-arrow{display:none}
  .prevnext{grid-template-columns:1fr}
  .pn.next{text-align:left}
}
@media (max-width:480px){
  .hero h1{max-width:none}
}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important}
  html{scroll-behavior:auto}
}
```

- [ ] **Step 2: Favicon'u teal marka işaretiyle güncelle**

`apps/web/public/favicon.svg` içeriğini şununla değiştir:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#2dd4bf"/>
  <path d="M14 48 V18 L32 38 L50 18 V48"
        fill="none" stroke="#04211d" stroke-width="6"
        stroke-linecap="round" stroke-linejoin="round"/>
</svg>
```

Ayrıca `apps/web/public/favicon.ico` dosyasını sil — bu dosya hâlâ Astro scaffold'ının jenerik logosunu taşıyor ve yeni teal SVG ile çelişir; bu plan kapsamında yeni bir `.ico` üretecek araç yok (PNG/ICO seti bilinçli olarak kapsam dışı), tarayıcılar SVG favicon'u kullanacak:

```bash
rm apps/web/public/favicon.ico
```

- [ ] **Step 3: `apps/web/src/layouts/BaseLayout.astro` dosyasını oluştur**

```astro
---
import '../styles/global.css';

interface Props {
  title: string;
  description: string;
  activeNav?: 'home' | 'posts';
}

const { title, description, activeNav } = Astro.props;
---
<!DOCTYPE html>
<html lang="tr" data-theme="dark">
  <head>
    <script is:inline>
      (function () {
        try {
          var stored = localStorage.getItem('theme');
          if (stored === 'light' || stored === 'dark') {
            document.documentElement.dataset.theme = stored;
          }
        } catch (e) {}
      })();
    </script>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#2dd4bf" />
    <meta name="description" content={description} />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@400;500;600;700&family=Inter:wght@400;450;500;600&family=JetBrains+Mono:wght@400;500;700&display=swap"
      rel="stylesheet"
    />
    <title>{title}</title>
  </head>
  <body>
    <slot />
  </body>
</html>
```

- [ ] **Step 4: `apps/web/src/pages/index.astro` içeriğini geçici olarak `BaseLayout` kullanacak şekilde değiştir**

Bu geçici gövde Task 2'de header/footer, Task 3'te gerçek Hero içeriğiyle değişecek — burada amaç sadece `BaseLayout`'un çalıştığını doğrulamak.

```astro
---
import BaseLayout from '../layouts/BaseLayout.astro';
---
<BaseLayout title="mert.gg" description="Laravel & Cloudflare edge notları.">
  <main style="padding:64px 24px">
    <h1>mert.gg</h1>
  </main>
</BaseLayout>
```

- [ ] **Step 5: Dev sunucusunu başlat ve doğrula**

```bash
cd apps/web && pnpm exec astro dev --background
```

Bir kaç saniye bekleyip `pnpm exec astro dev status` ile sunucunun ayakta olduğunu doğrula, sonra `pnpm exec astro dev logs` çıktısında derleme hatası olmadığını kontrol et.

- [ ] **Step 6: Tarayıcıda görsel doğrulama**

Playwright browser aracıyla `http://localhost:4321/` adresine git, sayfa görüntüsünü al. Şunları doğrula: arka plan koyu (`#0a0a0b`), "mert.gg" başlığı `Inter Tight` fontuyla açık renkte (`#f2f2f4`) görünüyor, konsolda hata yok.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/styles/global.css apps/web/public/favicon.svg apps/web/public/favicon.ico apps/web/src/layouts/BaseLayout.astro apps/web/src/pages/index.astro
git commit -m "Add global stylesheet, teal favicon, and BaseLayout shell"
```

(`favicon.ico` silindiği için `git add` bu yolu bir silme olarak stage eder.)

---

### Task 2: Header, Footer, ThemeToggle, ReadingProgress

**Files:**
- Create: `apps/web/src/components/ThemeToggle.astro`
- Create: `apps/web/src/components/Header.astro`
- Create: `apps/web/src/components/Footer.astro`
- Create: `apps/web/src/components/ReadingProgress.astro`
- Modify: `apps/web/src/layouts/BaseLayout.astro`

**Interfaces:**
- Consumes: `BaseLayout`'un `Props.activeNav` alanı (Task 1).
- Produces: `Header.astro` — `Props: { active?: 'home' | 'posts' }`. `BaseLayout` artık `<ReadingProgress />`, `<Header active={activeNav} />`, `<slot />`, `<Footer />` sırasıyla render ediyor — sonraki sayfa task'ları bu sarmalamayı miras alır.

- [ ] **Step 1: `apps/web/src/components/ThemeToggle.astro` dosyasını oluştur**

```astro
---
---
<button class="icon-btn" id="theme-toggle" type="button" aria-pressed="true" title="Tema">☾</button>

<script is:inline>
  const btn = document.getElementById('theme-toggle');

  function currentTheme() {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  }

  function reflect() {
    const isDark = currentTheme() === 'dark';
    btn?.setAttribute('aria-pressed', String(isDark));
    if (btn) btn.textContent = isDark ? '☾' : '☀';
  }

  btn?.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch (e) {}
    reflect();
  });

  reflect();
</script>
```

`is:inline` kullanılıyor çünkü bu script senkron çalışmalı: sayfa `<head>`'deki tema-flaş-önleme script'iyle (Task 1) zaten doğru `data-theme`'i set etmiş oluyor, ama normal (deferred/module) bir Astro script'i ilk boyamadan sonra çalışır — bu da açık temada bile düğmenin bir an için ay ikonunu göstermesine (`aria-pressed="true"`) yol açar. `is:inline` bu gecikmeyi ortadan kaldırır.

- [ ] **Step 2: `apps/web/src/components/Header.astro` dosyasını oluştur**

```astro
---
import ThemeToggle from './ThemeToggle.astro';

interface Props {
  active?: 'home' | 'posts';
}

const { active } = Astro.props;
---
<header class="site-header" id="header">
  <div class="wrap">
    <a href="/" class="brand"><span class="dot">m</span>mert<span>.gg</span></a>
    <nav class="site-nav">
      <a href="/" class:list={['nav-home', { active: active === 'home' }]}>Anasayfa</a>
      <a href="#" class:list={['nav-posts', { active: active === 'posts' }]}>Yazılar</a>
      <a href="#">Konular</a>
      <a href="#">Hakkımda</a>
      <a href="#">Özgeçmiş</a>
    </nav>
    <div class="header-tools">
      <button class="icon-btn" title="Ara" type="button">⌘K</button>
      <button class="icon-btn" title="RSS" type="button">RSS</button>
      <button class="icon-btn" title="Dil" type="button">EN</button>
      <ThemeToggle />
    </div>
  </div>
</header>

<script>
  const header = document.getElementById('header');

  function onScroll() {
    header?.classList.toggle('is-stuck', window.scrollY > 8);
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
</script>
```

- [ ] **Step 3: `apps/web/src/components/Footer.astro` dosyasını oluştur**

```astro
---
---
<footer class="site-footer">
  <div class="wrap">
    <div class="footer-grid">
      <div>
        <a href="/" class="brand" style="margin-bottom:var(--s4)"><span class="dot">m</span>mert<span>.gg</span></a>
        <p style="color:var(--muted);font-size:.875rem;max-width:34ch;margin-top:var(--s4)">Laravel ve edge üzerine notlar. Ne işe yaradı, ne yaramadı.</p>
      </div>
      <div>
        <h4>Sayfalar</h4>
        <ul>
          <li><a href="#">Yazılar</a></li>
          <li><a href="#">Konular</a></li>
          <li><a href="#">Etiketler</a></li>
          <li><a href="#">Hakkımda</a></li>
          <li><a href="#">Özgeçmiş</a></li>
        </ul>
      </div>
      <div>
        <h4>Konular</h4>
        <ul>
          <li><a href="#">Laravel × edge</a></li>
          <li><a href="#">Workers debug</a></li>
          <li><a href="#">Eloquent performans</a></li>
          <li><a href="#">Astro × Cloudflare</a></li>
          <li><a href="#">PHP runtime</a></li>
        </ul>
      </div>
      <div>
        <h4>Bağlantı</h4>
        <ul>
          <li><a href="#">GitHub</a></li>
          <li><a href="#">LinkedIn</a></li>
          <li><a href="#">X</a></li>
          <li><a href="#">Instagram</a></li>
          <li><a href="mailto:hi@mert.gg">hi@mert.gg</a></li>
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <span>© 2026 mert.gg · Tüm yazılar CC BY 4.0</span>
      <span>RSS · TR / EN</span>
    </div>
  </div>
</footer>
```

- [ ] **Step 4: `apps/web/src/components/ReadingProgress.astro` dosyasını oluştur**

```astro
---
---
<div class="progress" id="progress"></div>

<script>
  const bar = document.getElementById('progress');

  function onScroll() {
    const h = document.documentElement.scrollHeight - window.innerHeight;
    if (bar) bar.style.width = (h > 0 ? (window.scrollY / h) * 100 : 0) + '%';
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
</script>
```

- [ ] **Step 5: `apps/web/src/layouts/BaseLayout.astro` dosyasını header/footer render edecek şekilde güncelle**

`<body>` bloğunu şu şekilde değiştir:

```astro
    <title>{title}</title>
  </head>
  <body>
    <ReadingProgress />
    <Header active={activeNav} />
    <slot />
    <Footer />
  </body>
</html>
```

Frontmatter'a şu importları ekle (mevcut `import '../styles/global.css';` satırının hemen üstüne veya altına):

```astro
import Header from '../components/Header.astro';
import Footer from '../components/Footer.astro';
import ReadingProgress from '../components/ReadingProgress.astro';
```

- [ ] **Step 6: Tarayıcıda doğrula**

Dev sunucusu zaten çalışıyor olmalı (Task 1, Step 5) — değilse `cd apps/web && pnpm exec astro dev --background` ile başlat. `http://localhost:4321/` adresine git ve şunları doğrula:
- Üstte sticky header görünüyor: `mert.gg` logosu, nav linkleri (Anasayfa aktif — alt çizgili), sağda `⌘K`/`RSS`/`EN`/tema butonları.
- Tema butonuna tıklayınca sayfa açık temaya geçiyor (arka plan `#faf9f7` oluyor), tekrar tıklayınca koyuya dönüyor.
- Sayfayı yenile (F5) — son seçilen tema korunuyor (localStorage).
- Altta footer 4 sütun (marka+açıklama, Sayfalar, Konular, Bağlantı) ve alt satırda telif metni görünüyor.
- Konsolda hata yok.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/components/ThemeToggle.astro apps/web/src/components/Header.astro apps/web/src/components/Footer.astro apps/web/src/components/ReadingProgress.astro apps/web/src/layouts/BaseLayout.astro
git commit -m "Add Header, Footer, ThemeToggle, ReadingProgress and wire into BaseLayout"
```

---

### Task 3: Hero + IdCard

**Files:**
- Create: `apps/web/src/components/IdCard.astro`
- Create: `apps/web/src/components/Hero.astro`
- Modify: `apps/web/src/pages/index.astro`

**Interfaces:**
- Consumes: `BaseLayout` (Task 1/2).
- Produces: `IdCard.astro` — slot tabanlı sarmalayıcı (`<div class="idcard"><slot /></div>`), Task 6'da (Now section) tekrar kullanılacak. `Hero.astro` — prop almaz, sabit içerik render eder.

- [ ] **Step 1: `apps/web/src/components/IdCard.astro` dosyasını oluştur**

```astro
---
---
<div class="idcard">
  <slot />
</div>
```

- [ ] **Step 2: `apps/web/src/components/Hero.astro` dosyasını oluştur**

```astro
---
import IdCard from './IdCard.astro';
---
<section class="hero">
  <div class="wrap">
    <div class="hero-grid">
      <div>
        <span class="label label--accent">/index — selam, ben mert</span>
        <h1>Laravel geliştiricisiyim. <em>Edge'e bulaştım.</em> Notlarım burada.</h1>
        <p class="hero-lead">Cloudflare Workers, D1 ve Queues ile production'da ne yaşadığımı yazıyorum. Pazarlama yok, benchmark var: ne işe yaradı, ne yaramadı, neyi ertesi sabah geri aldım.</p>
        <div class="hero-actions">
          <a href="#" class="btn btn--primary">Tüm yazılar →</a>
          <a href="#" class="btn btn--ghost">Hakkımda</a>
        </div>
      </div>

      <IdCard>
        <div class="idcard-top">
          <div class="portrait">PORTRE<br>BURAYA</div>
          <div>
            <div class="idcard-name">mert.gg</div>
            <div class="idcard-role">Laravel &amp; Cloudflare edge<br>geliştiricisi · Adana</div>
          </div>
        </div>
        <dl>
          <div class="stackrow"><dt>Backend</dt><dd>Laravel 13 · PHP 8.4</dd></div>
          <div class="stackrow"><dt>Edge</dt><dd>Workers · D1 · Queues</dd></div>
          <div class="stackrow"><dt>Ayrıca</dt><dd>Rust · TypeScript</dd></div>
          <div class="stackrow"><dt>Yazı</dt><dd>21 · TR + EN</dd></div>
        </dl>
        <div class="idlinks">
          <a href="#">GitHub</a><a href="#">LinkedIn</a><a href="#">X</a>
          <a href="#">Instagram</a><a href="#">E-posta</a>
        </div>
      </IdCard>
    </div>
  </div>
</section>
```

- [ ] **Step 3: `apps/web/src/pages/index.astro` içindeki geçici gövdeyi Hero ile değiştir**

```astro
---
import BaseLayout from '../layouts/BaseLayout.astro';
import Hero from '../components/Hero.astro';
---
<BaseLayout
  title="mert.gg — Laravel & Cloudflare edge notları"
  description="Laravel geliştiricisiyim, Cloudflare Workers'a bulaştım. Production'da ne işe yaradı, ne yaramadı."
  activeNav="home"
>
  <main>
    <Hero />
  </main>
</BaseLayout>
```

- [ ] **Step 4: Tarayıcıda doğrula**

Dev sunucusu çalışmıyorsa `cd apps/web && pnpm exec astro dev --background` ile başlat (durumu `pnpm exec astro dev status` ile kontrol edebilirsin). `http://localhost:4321/` adresini yeniden yükle. Şunları doğrula:
- Sol tarafta "Laravel geliştiricisiyim. **Edge'e bulaştım.** Notlarım burada." başlığı görünüyor; "Edge'e bulaştım." kısmı teal renkte (`#2dd4bf`).
- Altında lead paragrafı ve iki buton ("Tüm yazılar →" dolu teal, "Hakkımda" outline).
- Sağda kimlik kartı: kesikli çerçeveli "PORTRE BURAYA" kutusu, "mert.gg" adı, stack satırları (Backend/Edge/Ayrıca/Yazı), alt kısımda 5 sosyal link.
- `≤860px` genişliğe küçültüldüğünde (Playwright `browser_resize`) hero-grid tek sütuna düşüyor.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/IdCard.astro apps/web/src/components/Hero.astro apps/web/src/pages/index.astro
git commit -m "Add Hero and IdCard components to home page"
```

---

### Task 4: FeaturedCard — "Öne çıkanlar" bölümü

**Files:**
- Create: `apps/web/src/components/FeaturedCard.astro`
- Modify: `apps/web/src/pages/index.astro`

**Interfaces:**
- Consumes: `index.astro`'nun mevcut `<main><Hero /></main>` yapısı (Task 3).
- Produces: `FeaturedCard.astro` — `Props: { index: string; title: string; excerpt: string; tags: string[]; meta: string; href: string }`.

- [ ] **Step 1: `apps/web/src/components/FeaturedCard.astro` dosyasını oluştur**

```astro
---
interface Props {
  index: string;
  title: string;
  excerpt: string;
  tags: string[];
  meta: string;
  href: string;
}

const { index, title, excerpt, tags, meta, href } = Astro.props;
---
<a href={href} class="card">
  <span class="card-idx">{index}</span>
  <h3>{title}</h3>
  <p>{excerpt}</p>
  <div class="card-foot">
    <div class="tags">
      {tags.map((tag) => <span class="tag">{tag}</span>)}
    </div>
    <span class="meta">{meta}</span>
  </div>
</a>
```

- [ ] **Step 2: `apps/web/src/pages/index.astro`'ya "Öne çıkanlar" bölümünü ekle**

`<Hero />` satırından hemen sonra, `</main>` kapanışından önce ekle:

```astro
    <Hero />

    <section class="section">
      <div class="wrap">
        <div class="section-head">
          <div>
            <span class="label">seçkiler</span>
            <h2>Öne çıkanlar</h2>
          </div>
          <a href="#" class="link-more">Hepsini gör →</a>
        </div>
        <div class="featured">
          <FeaturedCard
            index="01 / 02"
            title="Workers KV ne zaman Redis'i yener (ve ne zaman yenmez)"
            excerpt="Feature-flag store'umu Redis'ten Workers KV'ye taşımayı denedim. Yarısı temiz geçti. Diğer yarısını ertesi sabah geri aldım."
            tags={["Cloudflare", "Edge", "Laravel"]}
            meta="17 May · 6 dk"
            href="/blog/kv-redis-yerine/"
          />
          <FeaturedCard
            index="02 / 02"
            title="Cold start ile barıştım"
            excerpt="İlk Worker'ımı deploy ettiğim gün p99'a panikledim. Bir hafta sonra ne ölçtüğümü anladım — ve neyi yanlış ölçtüğümü."
            tags={["Edge", "Performans"]}
            meta="07 May · 5 dk"
            href="#"
          />
        </div>
      </div>
    </section>
```

Frontmatter'a import ekle:

```astro
import FeaturedCard from '../components/FeaturedCard.astro';
```

- [ ] **Step 3: Tarayıcıda doğrula**

Dev sunucusu çalışmıyorsa `cd apps/web && pnpm exec astro dev --background` ile başlat. `http://localhost:4321/` sayfasını yeniden yükle. Şunları doğrula:
- "seçkiler" etiketi ve "Öne çıkanlar" başlığı, sağda "Hepsini gör →" linki.
- İki kart yan yana (`≤860px`'te alt alta), her ikisi de aynı yükseklikte, etiket satırı ve tarih alt kısımda hizalı.
- İlk kartın `href`'i `/blog/kv-redis-yerine/`; karta tıklayınca (henüz sayfa yok, 404 beklenir — bu normal, Task 7'de eklenecek) veya `browser_evaluate` ile `document.querySelectorAll('.card')[0].getAttribute('href')` değerini kontrol et.
- Karta hover yapınca üst kenarda teal çizgi beliriyor, başlık teal renge dönüyor.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/components/FeaturedCard.astro apps/web/src/pages/index.astro
git commit -m "Add FeaturedCard component and featured posts section"
```

---

### Task 5: PostFeedItem — "Son yazılar" bölümü

**Files:**
- Create: `apps/web/src/components/PostFeedItem.astro`
- Modify: `apps/web/src/pages/index.astro`

**Interfaces:**
- Consumes: `index.astro`'nun mevcut yapısı (Task 4).
- Produces: `PostFeedItem.astro` — `Props: { num: string; title: string; tags: string[]; date: string; href: string }`.

- [ ] **Step 1: `apps/web/src/components/PostFeedItem.astro` dosyasını oluştur**

```astro
---
interface Props {
  num: string;
  title: string;
  tags: string[];
  date: string;
  href: string;
}

const { num, title, tags, date, href } = Astro.props;
---
<a href={href} class="feed-item">
  <span class="feed-num">{num}</span>
  <span class="feed-title">{title}</span>
  <span class="tags">
    {tags.map((tag) => <span class="tag">{tag}</span>)}
  </span>
  <span class="meta">{date}</span>
  <span class="feed-arrow">→</span>
</a>
```

- [ ] **Step 2: `apps/web/src/pages/index.astro`'ya "Son yazılar" bölümünü ekle**

Frontmatter'a import ve veri dizisi ekle:

```astro
import PostFeedItem from '../components/PostFeedItem.astro';

const feedItems = [
  { num: "001", title: "Workers KV ne zaman Redis'i yener (ve ne zaman yenmez)", tags: ["Cloudflare", "Edge"], date: "17 May 2026", href: "/blog/kv-redis-yerine/" },
  { num: "002", title: "PHP 8.5 ve pipe operatörü: artık sağdan sola okumuyorum", tags: ["PHP"], date: "17 May 2026", href: "#" },
  { num: "003", title: "Serverless aslında sunucusuz değil", tags: ["Edge", "Mimari"], date: "16 May 2026", href: "#" },
  { num: "004", title: "Cold start ile barıştım", tags: ["Edge", "Performans"], date: "07 May 2026", href: "#" },
  { num: "005", title: "D1 ile bir hafta sonra", tags: ["Veritabanı", "Cloudflare"], date: "03 May 2026", href: "#" },
  { num: "006", title: "N+1 her zaman düşmanın değil", tags: ["Laravel", "Performans"], date: "29 Nis 2026", href: "#" },
  { num: "007", title: "JIT'i açtım, hiçbir şey olmadı", tags: ["PHP", "Performans"], date: "25 Nis 2026", href: "#" },
  { num: "008", title: "Adapter koymadan Astro deploy ettim", tags: ["Edge", "Mimari"], date: "21 Nis 2026", href: "#" },
];
```

Öne çıkanlar bölümünün kapanışı olan `</div>\n    </section>` satırından hemen sonra, `</main>` kapanışından önce ekle:

```astro
    <section class="section">
      <div class="wrap">
        <div class="section-head">
          <div><span class="label">akış</span><h2>Son yazılar</h2></div>
          <a href="#" class="link-more">Arşiv →</a>
        </div>
        <div class="feed">
          {feedItems.map((item) => (
            <PostFeedItem num={item.num} title={item.title} tags={item.tags} date={item.date} href={item.href} />
          ))}
        </div>
      </div>
    </section>
```

- [ ] **Step 3: Tarayıcıda doğrula**

Dev sunucusu çalışmıyorsa `cd apps/web && pnpm exec astro dev --background` ile başlat. `http://localhost:4321/` sayfasını yeniden yükle. Şunları doğrula:
- "akış" etiketi, "Son yazılar" başlığı, sağda "Arşiv →" linki.
- 8 satır, `001`den `008`e sıralı, her satırda başlık + etiketler + tarih + ok ikonu.
- `≤860px`'te etiketler ve ok ikonu gizleniyor (`browser_resize` ile doğrula).
- İlk satıra hover yapınca sol kenarda teal çizgi beliriyor, başlık teal renge dönüyor.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/components/PostFeedItem.astro apps/web/src/pages/index.astro
git commit -m "Add PostFeedItem component and post feed section"
```

---

### Task 6: NowSection — ana sayfayı tamamla

**Files:**
- Create: `apps/web/src/components/NowSection.astro`
- Modify: `apps/web/src/pages/index.astro`

**Interfaces:**
- Consumes: `IdCard.astro` (Task 3), `index.astro`'nun mevcut yapısı (Task 5).
- Produces: `NowSection.astro` — prop almaz. Bu task'tan sonra ana sayfa tamamlanmış olur.

- [ ] **Step 1: `apps/web/src/components/NowSection.astro` dosyasını oluştur**

```astro
---
import IdCard from './IdCard.astro';
---
<section class="section">
  <div class="wrap">
    <div class="now">
      <div class="now-note">
        <span class="label">/şu sıralar</span>
        <h3>Bazı projelerimi edge ile donatıyorum.</h3>
        <p>Workers'ta çalışacak şekilde yeniden yazıyorum. Stateful kalan kısımlar var, onlarla boğuşuyorum. Bir yandan Rust tarafında bir SDK ve bir router üzerinde çalışıyorum.</p>
        <a href="#" class="link-more">Perde arkası →</a>
      </div>
      <IdCard>
        <span class="label" style="display:block;margin-bottom:var(--s4)">/açık kaynak</span>
        <dl>
          <div class="stackrow" style="border-top:0"><dt>jules-sdk</dt><dd>Rust · ★1</dd></div>
          <div class="stackrow"><dt>cashier-iyzico</dt><dd>PHP · Laravel</dd></div>
          <div class="stackrow"><dt>headless-blog</dt><dd>PHP</dd></div>
          <div class="stackrow"><dt>mert-gg</dt><dd>Astro · bu site</dd></div>
        </dl>
        <div class="idlinks"><a href="#">GitHub'da hepsi →</a></div>
      </IdCard>
    </div>
  </div>
</section>
```

- [ ] **Step 2: `apps/web/src/pages/index.astro`'ya NowSection'ı ekle**

Frontmatter'a import ekle:

```astro
import NowSection from '../components/NowSection.astro';
```

Son yazılar bölümünün kapanışı olan `</div>\n    </section>` satırından hemen sonra, `</main>` kapanışından önce ekle:

```astro
    <NowSection />
```

- [ ] **Step 3: Tarayıcıda tam sayfa doğrulaması**

Dev sunucusu çalışmıyorsa `cd apps/web && pnpm exec astro dev --background` ile başlat. `http://localhost:4321/` sayfasını yeniden yükle, tam sayfa ekran görüntüsü al. Şunları doğrula:
- Sayfa sırasıyla şu bölümleri içeriyor: Hero → Öne çıkanlar (2 kart) → Son yazılar (8 satır) → Şu sıralar (not + açık kaynak kartı) → Footer.
- "/şu sıralar" notu solda, açık kaynak `IdCard`'ı sağda (jules-sdk, cashier-iyzico, headless-blog, mert-gg satırları).
- `≤860px`'te `.now` tek sütuna düşüyor.
- Konsolda hata yok, hiçbir bölüm eksik/kesik görünmüyor.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/components/NowSection.astro apps/web/src/pages/index.astro
git commit -m "Add NowSection component, completing the home page"
```

---

### Task 7: Yazı sayfası — `/blog/kv-redis-yerine/`

**Files:**
- Create: `apps/web/src/components/ArticleHead.astro`
- Create: `apps/web/src/components/TableOfContents.astro`
- Create: `apps/web/src/components/VerdictBox.astro`
- Create: `apps/web/src/components/CodeBlock.astro`
- Create: `apps/web/src/components/PrevNext.astro`
- Create: `apps/web/src/components/ShareAside.astro`
- Create: `apps/web/src/pages/blog/kv-redis-yerine.astro`

**Interfaces:**
- Consumes: `BaseLayout` (Task 1/2, `activeNav="posts"`).
- Produces: Hiçbiri başka task'ta kullanılmıyor — bu, tek örnek yazı sayfasının tamamlandığı task.

- [ ] **Step 1: `apps/web/src/components/ArticleHead.astro` dosyasını oluştur**

```astro
---
interface Props {
  title: string;
  lead: string;
  tags: string[];
  date: string;
  readingTime: string;
  topic: string;
}

const { title, lead, tags, date, readingTime, topic } = Astro.props;
---
<div class="article-head">
  <div class="wrap">
    <div class="crumbs"><a href="/">~</a> / <a href="#">blog</a> / kv-redis-yerine</div>
    <div class="tags">
      {tags.map((tag) => <span class="tag">{tag}</span>)}
    </div>
    <h1>{title}</h1>
    <p class="article-lead">{lead}</p>
    <div class="byline">
      <span class="who"><span class="avatar">MD</span> mert.gg</span>
      <span>·</span><span>{date}</span>
      <span>·</span><span>{readingTime}</span>
      <span>·</span><span>Konu: <a href="#" style="color:var(--accent);text-decoration:none">{topic}</a></span>
    </div>
  </div>
</div>
```

- [ ] **Step 2: `apps/web/src/components/TableOfContents.astro` dosyasını oluştur**

```astro
---
interface TocItem {
  id: string;
  label: string;
}

interface Props {
  items: TocItem[];
}

const { items } = Astro.props;
---
<nav class="toc" id="toc">
  <h4>İçindekiler</h4>
  <ul>
    {items.map((item, i) => (
      <li><a href={`#${item.id}`} class:list={{ active: i === 0 }}>{item.label}</a></li>
    ))}
  </ul>
</nav>

<script>
  const links = [...document.querySelectorAll('#toc a')];
  const heads = links
    .map((a) => document.querySelector(a.getAttribute('href') ?? ''))
    .filter((el): el is Element => el !== null);

  if ('IntersectionObserver' in window && heads.length) {
    // rootMargin üst değeri gerçek header yüksekliğine (60px) göre -100px;
    // mockup'ın -130px'i artık kaldırılan demobar'ın ~47px'ini de telafi ediyordu
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            links.forEach((a) =>
              a.classList.toggle('active', a.getAttribute('href') === '#' + entry.target.id)
            );
          }
        });
      },
      { rootMargin: '-100px 0px -70% 0px' }
    );
    heads.forEach((h) => io.observe(h));
  }
</script>
```

- [ ] **Step 3: `apps/web/src/components/VerdictBox.astro` dosyasını oluştur**

```astro
---
interface Row {
  ok: boolean;
  strong: string;
  text: string;
}

interface Props {
  rows: Row[];
}

const { rows } = Astro.props;
---
<div class="verdict">
  <h4>Ne işe yaradı, ne yaramadı</h4>
  {rows.map((row) => (
    <div class:list={['verdict-row', row.ok ? 'yes' : 'no']}>
      <span class="mark">{row.ok ? '✓' : '✗'}</span>
      <span><strong>{row.strong}</strong> — {row.text}</span>
    </div>
  ))}
</div>
```

- [ ] **Step 4: `apps/web/src/components/CodeBlock.astro` dosyasını oluştur**

```astro
---
interface Props {
  lang: string;
  code: string;
}

const { lang, code } = Astro.props;
---
<div class="codeblock">
  <div class="codeblock-bar">
    <span class="codeblock-lang">{lang}</span>
    <button class="copy-btn" type="button">Kopyala</button>
  </div>
  <pre><code set:html={code} /></pre>
</div>

<script>
  document.querySelectorAll('.codeblock').forEach((block) => {
    const btn = block.querySelector('.copy-btn');
    const code = block.querySelector<HTMLElement>('code');
    if (!btn || !code) return;

    btn.addEventListener('click', async () => {
      const text = code.innerText;
      const done = () => {
        btn.textContent = 'Kopyalandı';
        setTimeout(() => (btn.textContent = 'Kopyala'), 1600);
      };
      const fallback = () => {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          done();
        } catch (e) {
          btn.textContent = 'Kopyalanamadı';
        }
        ta.remove();
      };

      if (navigator.clipboard && window.isSecureContext) {
        try {
          await navigator.clipboard.writeText(text);
          done();
        } catch (e) {
          fallback();
        }
      } else {
        fallback();
      }
    });
  });
</script>
```

- [ ] **Step 5: `apps/web/src/components/PrevNext.astro` dosyasını oluştur**

```astro
---
interface Props {
  prevLabel: string;
  prevHref: string;
  nextLabel: string;
  nextHref: string;
}

const { prevLabel, prevHref, nextLabel, nextHref } = Astro.props;
---
<div class="article-end">
  <span class="label">bir sonraki / bir önceki</span>
  <div class="prevnext">
    <a href={prevHref} class="pn"><span class="label">← Önceki</span><strong>{prevLabel}</strong></a>
    <a href={nextHref} class="pn next"><span class="label">Sonraki →</span><strong>{nextLabel}</strong></a>
  </div>
</div>
```

- [ ] **Step 6: `apps/web/src/components/ShareAside.astro` dosyasını oluştur**

```astro
---
---
<aside class="aside">
  <h4>Paylaş</h4>
  <ul>
    <li><a href="#">X'te paylaş</a></li>
    <li><a href="#">LinkedIn'de paylaş</a></li>
    <li><a href="#">Linki kopyala</a></li>
  </ul>
  <h4>Bu konuda</h4>
  <ul>
    <li><a href="#">D1 ile bir hafta sonra</a></li>
    <li><a href="#">Cold start ile barıştım</a></li>
    <li><a href="#">Üç cache, bir byte</a></li>
  </ul>
  <h4>İngilizcesi</h4>
  <ul><li><a href="#">Read in English →</a></li></ul>
</aside>
```

- [ ] **Step 7: `apps/web/src/pages/blog/kv-redis-yerine.astro` dosyasını oluştur**

```astro
---
import BaseLayout from '../../layouts/BaseLayout.astro';
import ArticleHead from '../../components/ArticleHead.astro';
import TableOfContents from '../../components/TableOfContents.astro';
import VerdictBox from '../../components/VerdictBox.astro';
import CodeBlock from '../../components/CodeBlock.astro';
import PrevNext from '../../components/PrevNext.astro';
import ShareAside from '../../components/ShareAside.astro';

const tocItems = [
  { id: "s1", label: "Neden taşımak istedim" },
  { id: "s2", label: "Temiz geçen yarısı" },
  { id: "s3", label: "Duvara çarptığım yer" },
  { id: "s4", label: "Rate limiting" },
  { id: "s5", label: "Session ve eventual consistency" },
  { id: "s6", label: "Sonuç" },
];

const verdictRows = [
  { ok: true, strong: "Uzun TTL'li cache okuma", text: "KV'de kaldı. Ucuz, hızlı, sorunsuz." },
  { ok: true, strong: "Feature flag, statik copy, geo-routing", text: "KV'de kaldı. Asıl kazanç burada." },
  { ok: false, strong: "Atomic sayaç / rate limit", text: "geri aldım. Durable Objects'e taşındı." },
  { ok: false, strong: "Session storage", text: "geri aldım. Eventual consistency pratikte acı verici." },
];

const codeSample = `<span class="c">// yazma — TTL saniye cinsinden</span>
<span class="k">await</span> env.FLAGS.<span class="k">put</span>(<span class="s">"v3"</span>, <span class="k">JSON</span>.stringify(flags), { expirationTtl: <span class="n">86400</span> });

<span class="c">// okuma — type: "json" parse edilmiş değeri döner</span>
<span class="k">const</span> flags = <span class="k">await</span> env.FLAGS.<span class="k">get</span>(<span class="s">"v3"</span>, <span class="s">"json"</span>);`;
---
<BaseLayout
  title="Workers KV ne zaman Redis'i yener (ve ne zaman yenmez) — mert.gg"
  description="Feature-flag store'umu Redis'ten Workers KV'ye taşımayı denedim. Yarısı temiz geçti. Diğer yarısını ertesi sabah geri aldım."
  activeNav="posts"
>
  <main>
    <ArticleHead
      title="Workers KV ne zaman Redis'i yener (ve ne zaman yenmez)"
      lead="Feature-flag store'umu Redis'ten Workers KV'ye taşımayı denedim. Yarısı temiz geçti. Diğer yarısını ertesi sabah geri aldım."
      tags={["Cloudflare", "Edge Computing", "Laravel", "Veritabanı"]}
      date="17 Mayıs 2026"
      readingTime="6 dk okuma"
      topic="Laravel × edge"
    />

    <div class="article-body">
      <TableOfContents items={tocItems} />

      <article class="prose">
        <h2 id="s1"><span class="hash">#</span>Neden taşımak istedim</h2>
        <p>Pazartesi öğleden sonra feature-flag store'unu Redis'ten Workers KV'ye taşımaya karar verdim. Aynı şekil: çok okunan, az yazılan, key-value. Elimde zaten Workers'ta çalışan bir uygulama vardı ve her flag okuması için origin'e dönmek anlamsız geliyordu.</p>
        <p>Yarısı temiz geçti. Diğer yarısını ertesi sabah geri aldım.</p>

        <h2 id="s2"><span class="hash">#</span>Temiz geçen yarısı</h2>
        <p>Temiz geçen yarısı bariz olanıydı. Feature flag'ler, A/B test copy'si, geo-routing override'ları — bir kez yazıp binlerce kez okuduğun şeyler. Laravel'de <code>Cache::remember('flags:v3', 60, fn() =&gt; DB::table('flags')-&gt;get())</code> yapıyor, Redis'ten çekiyordum.</p>
        <p>KV'de <code>env.FLAGS.get('v3', 'json')</code> — globally dağıtılmış, connection pool yok, sıcak tutulacak Redis box yok. <a href="#">Herhangi bir Cloudflare colo'dan p99 okuma gecikmesi 10ms'nin altında</a>. Bu kullanım için KV daha ucuz, daha hızlı.</p>

        <CodeBlock lang="javascript" code={codeSample} />

        <p>API yüzeyi kasıtlı olarak küçük. Bir değer koy, geri al, opsiyonel olarak süresini belirle. Happy path bu kadar.</p>

        <h2 id="s3"><span class="hash">#</span>Duvara çarptığım yer</h2>
        <p>Duvarla çarptığım yer, Redis'te kolay olan ama KV'nin yapısal olarak destekleyemediği pattern'lar oldu. İkisi de key-value diye aynı işi yapmaları gerekmiyor — bunu ödeyerek öğrendim.</p>

        <h2 id="s4"><span class="hash">#</span>Rate limiting</h2>
        <p>Per-IP rate limit için Redis'te <code>INCR key + EXPIRE key 60</code> yapıyordum. KV'de atomic increment yok. Get-then-put bir read-modify-write race'i — farklı colo'lardan aynı anda gelen iki request aynı sayıyı okur, ikisi de <code>count + 1</code> yazar. Undercount.</p>
        <p>Doğru araç: tek-yazıcı sayaç için <a href="#">Durable Objects</a> ya da Cloudflare'in <a href="#">Rate Limiting binding</a>'i.</p>

        <h2 id="s5"><span class="hash">#</span>Session ve eventual consistency</h2>
        <p>KV <strong>eventually consistent</strong>. Cloudflare'in kendi dokümanları açıkça yazıyor: tüm edge'lere yayılması 60 saniyeye kadar sürebilir. Cache verisi için sorun yok. Login sonrası oturum verisi için sorun.</p>
        <p>Salı günü başıma şu oldu: Worker içinde bir flag güncelledim, hemen ardından aynı request'te geri okudum, sorun yok. Ama 40ms sonra gelen bir sonraki request farklı bir colo'da işlendi ve eski değeri gördü. <em>"Globally distributed"</em> demek <em>"immediately consistent"</em> demek değilmiş.</p>

        <VerdictBox rows={verdictRows} />

        <h2 id="s6"><span class="hash">#</span>Sonuç</h2>
        <p>KV, edge'e yayılmış read-heavy bir key-value store; Redis'in yerine geçmek değil. Birinci şey olarak kullanırsan mükemmel. İkincisini arar gibi bakarsan friction hemen başlıyor.</p>
        <p>Taşımanın yarısını tuttum. Feature flag'ler artık daha hızlı, gerisine dokunmadım, pişmanlığım yok.</p>

        <PrevNext
          prevLabel="N+1 her zaman düşmanın değil"
          prevHref="#"
          nextLabel="PHP 8.5 ve pipe operatörü"
          nextHref="#"
        />
      </article>

      <ShareAside />
    </div>
  </main>
</BaseLayout>
```

- [ ] **Step 8: Tarayıcıda doğrula**

Dev sunucusu çalışmıyorsa `cd apps/web && pnpm exec astro dev --background` ile başlat. `http://localhost:4321/blog/kv-redis-yerine/` adresine git ve şunları doğrula:
- Üç sütunlu düzen: solda İçindekiler (6 madde, ilk madde teal/aktif), ortada makale metni, sağda "Paylaş / Bu konuda / İngilizcesi" kutuları.
- Sayfayı aşağı kaydır — İçindekiler'de aktif başlık, görünen `h2`'ye göre değişiyor (`browser_evaluate` ile `window.scrollTo` çağırıp `#toc a.active` metnini kontrol et).
- Kod bloğunda dil etiketi "javascript" ve "Kopyala" butonu görünüyor; butona tıklayınca metin "Kopyalandı" oluyor.
- "Ne işe yaradı, ne yaramadı" kutusunda 2 yeşil ✓ satırı ve 2 kırmızı ✗ satırı var.
- Altta "← Önceki / Sonraki →" kutuları görünüyor.
- `h2` üzerine hover yapınca solunda `#` çapa işareti beliriyor.
- `≤1100px`'te sağ ray (`ShareAside`) gizleniyor; `≤860px`'te İçindekiler makale üstünde kutu haline geliyor.
- Header'daki "Yazılar" nav linki aktif (alt çizgili) görünüyor (`activeNav="posts"`).
- Konsolda hata yok.

- [ ] **Step 9: Commit**

```bash
git add apps/web/src/components/ArticleHead.astro apps/web/src/components/TableOfContents.astro apps/web/src/components/VerdictBox.astro apps/web/src/components/CodeBlock.astro apps/web/src/components/PrevNext.astro apps/web/src/components/ShareAside.astro apps/web/src/pages/blog/kv-redis-yerine.astro
git commit -m "Add blog post page with TOC, verdict box, and code block"
```

---

### Task 8: Responsive & çapraz-sayfa QA geçişi

**Files:**
- Değişiklik yok (bu task saf doğrulama; herhangi bir hata bulunursa ilgili dosya düzeltilir).

**Interfaces:**
- Consumes: Task 1–7'de tamamlanan tüm sayfa ve bileşenler.
- Produces: Bu plan için nihai kabul kanıtı.

- [ ] **Step 1: `pnpm --filter web build` ile production build'i doğrula**

```bash
cd /home/user/workspace/mert.gg && pnpm --filter web build
```

Beklenen: hatasız tamamlanır. `@astrojs/cloudflare` statik çıktıyı `dist/client/` altına yazar, `dist/` köküne değil — bu yüzden `apps/web/dist/client/index.html` ve `apps/web/dist/client/blog/kv-redis-yerine/index.html` üretildiğini kontrol et (`apps/web/dist/index.html` diye bir dosya OLMAYACAK, bu beklenen davranış).

- [ ] **Step 2: Ana sayfada breakpoint taraması**

Dev sunucusu çalışmıyorsa `cd apps/web && pnpm exec astro dev --background` ile başlat. Playwright ile `http://localhost:4321/` adresini aç. Sırasıyla genişlikleri 1920, 1440, 1200, 1024, 860, 768, 600, 390, 320 olacak şekilde `browser_resize` çağır, her birinde ekran görüntüsü al. Şunları doğrula: hiçbir genişlikte yatay scroll bar / taşma yok (`document.documentElement.scrollWidth <= window.innerWidth` — `browser_evaluate` ile kontrol edilebilir), `≤860px`'te nav gizleniyor ve hero/featured/now tek sütuna düşüyor.

- [ ] **Step 3: Yazı sayfasında breakpoint taraması**

Aynı genişlik listesiyle `http://localhost:4321/blog/kv-redis-yerine/` sayfasında tekrarla. `≤1100px`'te sağ ray kayboluyor, `≤860px`'te İçindekiler makale üstünde statik kutuya dönüşüyor, hiçbir genişlikte yatay taşma olmadığını doğrula.

- [ ] **Step 4: Tema kalıcılığını sayfalar arası doğrula**

Ana sayfada header'daki tema butonuna (`#theme-toggle`, ay/güneş ikonu — `⌘K`/`RSS`/`EN` butonlarının hemen sağında) tıklayıp açık temaya geç. `/blog/kv-redis-yerine/` sayfasına git (link tıklayarak veya doğrudan navigate ile) — sayfa açık temada yükleniyor mu kontrol et (localStorage üzerinden kalıcılık, FOUC yok). Tekrar koyuya çevirip aynı kontrolü yap.

- [ ] **Step 5: `prefers-reduced-motion` doğrulaması**

Bu ortamdaki Playwright MCP araç setinde `prefers-reduced-motion` emülasyonu yok, bu yüzden bu kural tarayıcıda değil dosya üzerinde statik olarak doğrulanır. `apps/web/src/styles/global.css` içinde aşağıdaki bloğun eksiksiz mevcut olduğunu kontrol et:

```bash
grep -A3 "prefers-reduced-motion" apps/web/src/styles/global.css
```

Beklenen çıktı, `animation-duration:.01ms!important`, `transition-duration:.01ms!important` ve `html{scroll-behavior:auto}` satırlarını içermeli.

- [ ] **Step 6: Bulunan sorunları düzelt**

Yukarıdaki adımlardan herhangi biri beklenmeyen bir sonuç verirse (taşma, kırık layout, tema kalıcılığı çalışmıyor vb.), ilgili `.astro`/`.css` dosyasını düzelt ve Step 1–5'i tekrar çalıştır.

- [ ] **Step 7: Commit (yalnızca düzeltme yapıldıysa)**

`git add -A` KULLANMA — repo kökünde henüz commit edilmemiş `design/` klasörü (mockup.html, doc.md) var ve `-A` bunu da bu commit'e dahil eder. Sadece değiştirdiğin dosyaları ekle:

```bash
git add apps/web/src apps/web/public
git commit -m "Fix responsive/QA issues found in cross-page verification"
```

Düzeltme gerekmediyse bu adım atlanır — commit oluşturulmaz.

---

## Self-Review Notu

- **Spec coverage:** Design spec'in tüm "Kapsamda" maddeleri (index.astro, blog/kv-redis-yerine.astro, tüm bileşenler, global.css, favicon/theme-color) Task 1–7'de karşılanıyor; "Test/Doğrulama" maddeleri Task 8'de karşılanıyor.
- **Placeholder taraması:** Plan içinde "TBD"/"sonra eklenir" yok; Task 1 Step 4'teki geçici `<h1>mert.gg</h1>` gövdesi açıkça "Task 3'te değişecek" diye işaretli ve gerçekten bir sonraki task'ta değiştiriliyor (bkz. Task 3 Step 3) — plan yazımı placeholder'ı değil, kademeli sayfa inşası.
- **Tip/isim tutarlılığı:** `Header` `Props.active`, `BaseLayout` `Props.activeNav`, `TableOfContents` `Props.items[].id/label`, `VerdictBox` `Props.rows[].ok/strong/text`, `CodeBlock` `Props.lang/code`, `FeaturedCard`/`PostFeedItem` prop adları tüm kullanım yerlerinde (Task 4/5/6/7) birebir eşleşiyor.

## Bağımsız İnceleme (3× Opus subagent)

Bu plan, uygulamaya geçilmeden önce üç ayrı Opus subagent tarafından bağımsız olarak incelendi: (1) Astro/TypeScript teknik doğruluk — gerçekten derleyerek doğrulandı, (2) mockup/design spec'e sadakat — satır satır karşılaştırma, (3) task decomposition ve subagent-executability. Bulunan gerçek hatalar plana işlendi:

- Task 8 build çıktı yolu düzeltildi (`dist/client/`, `dist/` değil — `@astrojs/cloudflare` özelinde).
- Task 8 `git add -A` → açık path listesi (repo kökündeki commit'lenmemiş `design/` klasörünü yanlışlıkla stage etmesin diye).
- `TableOfContents.astro` ve `CodeBlock.astro`'daki TS strict hataları (`querySelector` dönüş tipi, `.innerText` için `HTMLElement` daraltması) düzeltildi.
- `prefers-reduced-motion` doğrulama adımı, mevcut Playwright MCP araç setiyle emüle edilemediği için statik `grep` kontrolüne çevrildi.
- Task 3–8'deki her "tarayıcıda doğrula" adımına dev sunucusunu başlatma komutu eklendi (her task izole bir subagent'ta çalışabileceği için).
- Eski Astro scaffold'ının `favicon.ico`'su siliniyor ve `BaseLayout`'taki referansı kaldırıldı (teal SVG ile çelişmesin diye).
- `ThemeToggle`'ın script'i `is:inline` yapıldı (ilk render'da yanlış ikon/aria-pressed flaşını önlemek için).
- 90px/110px/-100px offset sabitlerinin gerekçesi hem Global Constraints'te hem ilgili CSS/script satırlarında yorum olarak tekrarlandı (önceki haliyle birbirini işaret edip bulunamıyorlardı).

Bilinçli olarak düzeltilmeyen, düşük etkili bulgular:
- Footer'daki e-posta linki `mailto:hi@mert.gg` (mockup'ta `href="#"`) — gerçek bir işlevsel link, "inşa edilmemiş sayfa" kategorisine girmiyor, bilinçli iyileştirme olarak kalıyor.
- `IdCard` bileşeni `<aside>` yerine `<div>` render ediyor — Now section'daki ikinci kullanımda semantik olarak "aside" olmadığı için tek bir paylaşılan bileşen `<div>` ile daha doğru; hero'daki a11y kaybı kozmetik.
- `astro check` bu projede kurulu değil (`typescript`/`@astrojs/check` yok) — yeni dependency eklememe kısıtı gereği Task 8 sadece `build` çalıştırıyor; TS strict hataları yine de derlemeyi kırar durumda değiller ama editörde görünür.
