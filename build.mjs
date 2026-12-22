#!/usr/bin/env node
// Static site generator for ahia-cars.co.il
//
//   src/pages/*.html   one file per page: a JSON meta block + the page body
//   source/styles.css  -> dist/styles.css   (minified with esbuild)
//   source/script.js   -> dist/script.js    (minified with esbuild)
//
// Everything shared between pages lives here: <head>, structured data, header,
// footer, guide chrome (hero, table of contents, FAQ, sources, author box,
// call to action, related guides), sitemap.xml, llms.txt and _redirects.
// Run:  node build.mjs      (or ./build.sh, which also minifies CSS/JS)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, "src", "pages");
const DIST = path.join(ROOT, "dist");

const SITE = {
  origin: "https://ahia-cars.co.il",
  name: "אחיה אילון — ייעוץ וליווי לרכישת רכב",
  person: "אחיה אילון",
  jobTitle: "יועץ רכב אישי — ליווי לקניית רכב יד 2",
  slogan: "רכב קונים בביטחון. לא במזל.",
  phoneDisplay: "058-530-8645",
  phoneTel: "0585308645",
  phoneIntl: "+972-58-530-8645",
  email: "ahiaaylon.car@gmail.com",
  facebook: "https://www.facebook.com/profile.php?id=61591644610089",
  whatsapp:
    "https://wa.me/972585308645?text=" +
    encodeURIComponent("היי אחיה, הגעתי דרך האתר ואשמח לשמוע על ליווי לרכישת רכב."),
  price: "1,800",
  locality: "ירושלים",
};

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const hebDate = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ב${MONTHS[m - 1]} ${y}`;
};
// Google requires a full datetime (with timezone) for datePublished/dateModified
// in structured data; a date-only value is flagged as invalid. Page meta keeps
// the plain date, and this expands it to noon Israel time on that date.
const isoDateTime = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${value}T12:00:00Z`))
    .find((part) => part.type === "timeZoneName")
    .value.replace("GMT", "");
  return `${value}T12:00:00${offset}`;
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const stripTags = (s) => String(s).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const urlOf = (slug) => SITE.origin + "/" + slug;
const hrefOf = (slug) => "/" + slug;

// ---------- load pages ----------

const pages = fs
  .readdirSync(SRC)
  .filter((f) => f.endsWith(".html"))
  .map((file) => {
    const raw = fs.readFileSync(path.join(SRC, file), "utf8");
    const match = raw.match(/^<!--meta\s*([\s\S]*?)\s*-->\s*/);
    if (!match) throw new Error(`${file}: missing <!--meta ... --> block`);
    let meta;
    try {
      meta = JSON.parse(match[1]);
    } catch (error) {
      throw new Error(`${file}: meta is not valid JSON — ${error.message}`);
    }
    return { ...meta, file, body: raw.slice(match[0].length) };
  });

const bySlug = new Map(pages.map((p) => [p.slug, p]));
const guides = pages.filter((p) => p.type === "guide").sort((a, b) => (a.order ?? 99) - (b.order ?? 99));

// ---------- images ----------

// Dimensions are read straight from the .webp headers in dist/assets, so there is
// no manifest to maintain: drop NAME.webp (+ optional NAME-800.webp) there and go.
const webpSize = (file) => {
  const b = fs.readFileSync(file).subarray(0, 32);
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
  }
  throw new Error("Unknown WebP format: " + file);
};
const ASSETS = path.join(DIST, "assets");
const IMAGES = {};
for (const file of fs.readdirSync(ASSETS)) {
  if (!file.endsWith(".webp") || /-\d+\.webp$/.test(file)) continue;
  const name = file.slice(0, -5);
  const info = webpSize(path.join(ASSETS, file));
  const small = [800, 480].find((size) => fs.existsSync(path.join(ASSETS, `${name}-${size}.webp`)));
  IMAGES[name] = { ...info, small };
}

// Fill width/height/srcset on every <img src="/assets/NAME.webp"> from the manifest
const enhanceImages = (html) =>
  html.replace(/<img\b[^>]*>/g, (tag) => {
    const src = tag.match(/\ssrc="\/assets\/([^"]+)\.webp"/);
    if (!src) return tag;
    const info = IMAGES[src[1]];
    if (!info) return tag;
    let out = tag.replace(/\s(width|height)="[^"]*"/g, "");
    const attrs = [`width="${info.w}"`, `height="${info.h}"`];
    if (info.small && !/\ssrcset=/.test(out)) {
      attrs.push(`srcset="/assets/${src[1]}-${info.small}.webp ${info.small}w, /assets/${src[1]}.webp ${info.w}w"`);
      if (!/\ssizes=/.test(out)) attrs.push(`sizes="(max-width: 760px) 100vw, 760px"`);
    }
    return out.replace(/\s*\/?>$/, " " + attrs.join(" ") + " />");
  });

// Phones show each table row as a card: copy the column headings onto the cells
const labelTables = (html) =>
  html.replace(/<table class="guide-table">[\s\S]*?<\/table>/g, (table) => {
    const head = table.match(/<thead>([\s\S]*?)<\/thead>/);
    if (!head) return table;
    const labels = [...head[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => stripTags(m[1]));
    // Explicit roles: the phone layout sets display:block on table parts, which
    // would otherwise strip the table semantics from the accessibility tree
    return table
      .replace(/<tbody>[\s\S]*?<\/tbody>/, (body) =>
        body.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/g, (row) => {
          let column = -1;
          return row.replace(/<(th|td)\b([^>]*)>/g, (cell, tag, attrs) => {
            column += 1;
            if (tag === "th") return `<th${attrs} role="rowheader">`;
            const label = /data-label=/.test(attrs) || !labels[column] ? "" : ` data-label="${esc(labels[column])}"`;
            return `<td${attrs}${label} role="cell">`;
          });
        })
      )
      .replace('<table class="guide-table">', '<table class="guide-table" role="table">')
      .replace(/<(thead|tbody)>/g, '<$1 role="rowgroup">')
      .replace(/<tr>/g, '<tr role="row">')
      .replace(/<th scope="col">/g, '<th scope="col" role="columnheader">');
  });

// Links that open a new tab say so to screen-reader users (WCAG 3.2.5 advisory)
const hintNewTabs = (html) =>
  html.replace(/<a\b([^>]*\btarget="_blank"[^>]*)>([\s\S]*?)<\/a>/g, (link, attrs, inner) =>
    /aria-label=/.test(attrs) || inner.includes("נפתח בלשונית חדשה")
      ? link
      : `<a${attrs}>${inner}<span class="sr-only"> (נפתח בלשונית חדשה)</span></a>`
  );

// ---------- shared chrome ----------

const ICON = {
  phone:
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.78 19.78 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.78 19.78 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.69 2.8a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.33 1.85.56 2.81.69A2 2 0 0 1 22 16.92Z"/></svg>',
  chevron: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>',
  whatsapp:
    '<svg viewBox="0 0 32 32"><path d="M27.3 4.7A15.8 15.8 0 0 0 2.4 23.8L.2 32l8.4-2.2A15.8 15.8 0 0 0 27.3 4.7Zm-11.2 24a13 13 0 0 1-6.6-1.8l-.5-.3-5 1.3 1.3-4.9-.3-.5a13 13 0 1 1 11.1 6.2Zm7.1-9.7c-.4-.2-2.3-1.1-2.7-1.2-.4-.1-.6-.2-.9.2-.3.4-1 1.2-1.2 1.5-.2.3-.5.3-.9.1-2.3-1.1-3.8-2-5.3-4.6-.4-.7.4-.7 1.1-2.2.1-.3.1-.5 0-.7l-1.2-2.9c-.3-.8-.7-.7-.9-.7h-.8c-.3 0-.7.1-1.1.5-.4.4-1.4 1.4-1.4 3.4s1.5 4 1.7 4.2c.2.3 2.9 4.4 7 6.2 2.6 1.1 3.6 1.2 4.9 1 .8-.1 2.3-.9 2.6-1.8.3-.9.3-1.7.2-1.8-.2-.1-.5-.3-.9-.5Z"/></svg>',
  facebook:
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M14 8.5V6.8c0-.8.2-1.3 1.4-1.3H17V2.6c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1v1.9H8v3.2h2.6V21H14v-9.3h2.7l.4-3.2H14Z"/></svg>',
};

const NAV = [
  { label: "איך זה עובד", home: "#process", slug: "" },
  { label: "לקוחות מספרים", home: "#stories", slug: "" },
  { label: "מחיר", slug: "car-consultant-cost" },
  { label: "מדריכים", slug: "guides" },
  { label: "אודות", slug: "about" },
  { label: "יצירת קשר", home: "#contact", slug: "" },
];

const brand = (page, extraClass = "") => {
  const isHome = page.type === "home";
  return `<a class="brand${extraClass}" href="${isHome ? "#top" : "/"}" aria-label="אחיה אילון, ייעוץ וליווי לרכישת רכב — ${isHome ? "חזרה לראש העמוד" : "חזרה לדף הבית"}">
        <span class="brand-mark" aria-hidden="true"><img src="/assets/ahia-aylon-logo-192.webp" alt="" width="192" height="192" /></span>
        <span class="brand-copy">
          <strong>אחיה אילון</strong>
          <small>ייעוץ וליווי לרכישת רכב</small>
        </span>
      </a>`;
};

const header = (page) => {
  const isHome = page.type === "home";
  const links = NAV.map((item) => {
    const href = item.home ? (isHome ? item.home : "/" + item.home) : hrefOf(item.slug);
    const current = !item.home && (page.slug === item.slug || (item.slug === "guides" && page.type === "guide"));
    return `<a href="${href}"${current ? ' class="is-active" aria-current="page"' : ""}>${item.label}</a>`;
  }).join("\n        ");
  return `<header class="site-header" data-header>
      ${brand(page)}

      <button class="menu-toggle" type="button" aria-label="פתיחת תפריט" aria-expanded="false" aria-controls="main-nav">
        <span></span><span></span>
      </button>

      <nav class="main-nav" id="main-nav" aria-label="ניווט ראשי">
        ${links}
      </nav>

      <a class="header-cta" href="tel:${SITE.phoneTel}">
        ${ICON.phone}
        <span>דברו איתי</span>
      </a>
    </header>`;
};

const footer = (page) => {
  const guideLinks = guides
    .map((g) => `<li><a href="${hrefOf(g.slug)}"${g.slug === page.slug ? ' aria-current="page"' : ""}>${g.short}</a></li>`)
    .join("\n            ");
  const current = (slug) => (slug === page.slug ? ' aria-current="page"' : "");
  const home = page.type === "home" ? "" : "/";
  return `<footer class="site-footer">
      <div class="footer-grid">
        <div class="footer-about">
          ${brand(page, " footer-brand")}
          <p class="footer-tagline">יועץ רכב אישי — ייעוץ וליווי בקניית רכב יד 2, מהשיחה הראשונה ועד המפתח. פועל מירושלים, מלווה קונים בכל הארץ.</p>
          <ul class="footer-contact">
            <li><a href="tel:${SITE.phoneTel}" dir="ltr">${SITE.phoneDisplay}</a></li>
            <li><a href="mailto:${SITE.email}" dir="ltr">${SITE.email}</a></li>
          </ul>
          <div class="footer-social">
            <a class="social-button social-button--facebook" href="${SITE.facebook}" target="_blank" rel="noopener">
              ${ICON.facebook}
              <span>פייסבוק</span>
            </a>
            <a class="social-button social-button--whatsapp" href="${SITE.whatsapp}" target="_blank" rel="noopener">
              ${ICON.whatsapp.replace("<svg ", '<svg aria-hidden="true" ')}
              <span>וואטסאפ</span>
            </a>
          </div>
        </div>
        <nav class="footer-col" aria-label="השירות">
          <strong>השירות</strong>
          <ul>
            <li><a href="${home}#process">איך עובד הליווי</a></li>
            <li><a href="${home}#stories">לקוחות מספרים</a></li>
            <li><a href="/car-consultant-cost"${current("car-consultant-cost")}>כמה עולה יועץ רכב</a></li>
            <li><a href="/about"${current("about")}>אודות אחיה אילון</a></li>
            <li><a href="${home}#contact">יצירת קשר</a></li>
          </ul>
        </nav>
        <nav class="footer-col footer-col--wide" aria-label="מדריכים לקניית רכב">
          <strong><a href="/guides"${current("guides")}>מדריכים לקניית רכב יד 2</a></strong>
          <ul>
            ${guideLinks}
          </ul>
        </nav>
      </div>
      <div class="footer-meta">
        <span>© <span id="current-year">2026</span> אחיה אילון · כל הזכויות שמורות</span>
        <nav class="footer-legal" aria-label="מידע משפטי ונגישות">
          <a href="/privacy"${current("privacy")}>מדיניות פרטיות</a>
          <a href="/accessibility"${current("accessibility")}>הצהרת נגישות</a>
        </nav>
        <p class="credit">
          האתר נבנה ופותח על ידי
          <a href="https://zstore-ai.co.il/" target="_blank" rel="noopener" aria-label="Zstore AI - מעבר לאתר">
            <img src="/assets/zstore-ai-logo.webp" alt="Zstore AI" width="240" height="80" loading="lazy" decoding="async" />
          </a>
        </p>
        <a class="back-to-top" href="#top">חזרה למעלה ↑</a>
      </div>
    </footer>`;
};

const facebookButton = `<a class="button button-facebook" href="${SITE.facebook}" target="_blank" rel="noopener">
              ${ICON.facebook}
              <span>לעמוד הפייסבוק של אחיה</span>
            </a>`;

const whatsappFloat = `<aside aria-label="יצירת קשר מהירה">
      <a class="whatsapp-float" href="${SITE.whatsapp}" target="_blank" rel="noopener" aria-label="שליחת הודעה לאחיה בוואטסאפ">
        <span class="whatsapp-label" aria-hidden="true"><small>יש שאלה?</small><strong>דברו איתי בוואטסאפ</strong></span>
        <span class="whatsapp-icon" aria-hidden="true">
          ${ICON.whatsapp}
        </span>
      </a>
    </aside>`;

// ---------- structured data ----------

const personNode = () => ({
  "@type": "Person",
  "@id": SITE.origin + "/#ahia",
  name: SITE.person,
  jobTitle: SITE.jobTitle,
  url: urlOf("about"),
  image: SITE.origin + "/assets/ahia-aylon-portrait.webp",
  worksFor: { "@id": SITE.origin + "/#business" },
});

const businessRef = () => ({
  "@type": "ProfessionalService",
  "@id": SITE.origin + "/#business",
  name: SITE.name,
  url: SITE.origin + "/",
  logo: { "@type": "ImageObject", url: SITE.origin + "/assets/ahia-aylon-logo-192.png", width: 192, height: 192 },
});

const businessFull = () => ({
  "@type": "ProfessionalService",
  "@id": SITE.origin + "/#business",
  name: SITE.name,
  alternateName: ["אחיה אילון — יועץ רכב", "אחיה יועץ לרכישת רכב", "יועץ רכב אחיה אילון"],
  slogan: SITE.slogan,
  description:
    "יועץ רכב אישי לקניית רכב יד 2: אפיון הצורך והתקציב, איתור רכב לפי הדרישה (מאנשים פרטיים, סוחרים, סוכנויות וחברות ליסינג והשכרה), בדיקת רכב לפני קנייה ונסיעת מבחן, משא ומתן וליווי עד העברת הבעלות וקבלת המפתח. פועל מירושלים ומלווה קונים בכל הארץ.",
  knowsAbout: [
    "ליווי לקניית רכב יד 2",
    "ייעוץ בקניית רכב יד שנייה",
    "איתור רכב יד 2 לפי דרישה",
    "בדיקת רכב לפני קנייה",
    "קניית רכב מליסינג ומהשכרה",
    "משא ומתן על מחיר רכב",
    "העברת בעלות רכב",
  ],
  url: SITE.origin + "/",
  telephone: SITE.phoneIntl,
  email: SITE.email,
  image: SITE.origin + "/assets/og-share.jpg",
  logo: SITE.origin + "/assets/ahia-aylon-logo-192.png",
  priceRange: "₪" + SITE.price,
  currenciesAccepted: "ILS",
  address: { "@type": "PostalAddress", addressLocality: SITE.locality, addressCountry: "IL" },
  areaServed: [
    { "@type": "City", name: "ירושלים" },
    { "@type": "Country", name: "ישראל" },
  ],
  knowsLanguage: "he",
  sameAs: [SITE.facebook, "https://wa.me/972585308645"],
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "customer service",
    telephone: SITE.phoneIntl,
    email: SITE.email,
    availableLanguage: ["he"],
  },
  founder: {
    ...personNode(),
    telephone: SITE.phoneIntl,
    email: SITE.email,
    sameAs: [SITE.facebook],
    knowsAbout: ["קניית רכב יד 2", "בדיקת רכב לפני קנייה", "משא ומתן על מחיר רכב"],
  },
});

const breadcrumbTrail = (page) => {
  const trail = [{ name: "דף הבית", slug: "" }];
  if (page.type === "guide") trail.push({ name: "מדריכים לקניית רכב", slug: "guides" });
  if (page.type !== "home") trail.push({ name: page.short || page.h1, slug: page.slug });
  return trail;
};

const faqNode = (page) => ({
  "@type": "FAQPage",
  "@id": urlOf(page.slug) + "#faq",
  inLanguage: "he",
  mainEntity: page.faq.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: { "@type": "Answer", text: stripTags(item.a) },
  })),
});

const structuredData = (page) => {
  const url = urlOf(page.slug);
  const imageUrl = page.image ? SITE.origin + "/assets/" + page.image.file + ".webp" : SITE.origin + "/assets/og-share.jpg";
  const graph = [
    {
      "@type": "WebSite",
      "@id": SITE.origin + "/#website",
      url: SITE.origin + "/",
      name: SITE.name,
      inLanguage: "he",
      publisher: { "@id": SITE.origin + "/#business" },
    },
  ];

  const webPage = {
    "@type": page.type === "about" ? "ProfilePage" : page.type === "hub" ? "CollectionPage" : "WebPage",
    "@id": url + (page.type === "home" ? "#webpage" : ""),
    url,
    name: page.title,
    description: page.description,
    inLanguage: "he",
    isPartOf: { "@id": SITE.origin + "/#website" },
    primaryImageOfPage: imageUrl,
  };
  if (page.published) webPage.datePublished = isoDateTime(page.published);
  if (page.modified) webPage.dateModified = isoDateTime(page.modified);
  if (page.type !== "home") webPage.breadcrumb = { "@id": url + "#breadcrumb" };
  if (page.type === "home") webPage.about = { "@id": SITE.origin + "/#business" };
  if (page.type === "about") webPage.mainEntity = { "@id": SITE.origin + "/#ahia" };
  graph.push(webPage);

  if (page.type === "home" || page.type === "about") {
    graph.push(businessFull());
  }

  if (page.type === "home" || page.type === "service") {
    graph.push({
      "@type": "Service",
      "@id": SITE.origin + "/#service",
      name: "ייעוץ וליווי בקניית רכב יד 2",
      serviceType: "יועץ רכב — ליווי לקניית רכב יד 2",
      description:
        "ליווי מלא ואישי לאורך כל תהליך קניית רכב יד 2: שיחת ייעוץ ואפיון, איתור וסינון רכבים מכל מקור, בדיקת רכב לפני קנייה ונסיעת מבחן, משא ומתן, העברת בעלות וקבלת הרכב.",
      provider: { "@id": SITE.origin + "/#business" },
      areaServed: { "@type": "Country", name: "ישראל" },
      inLanguage: "he",
      offers: {
        "@type": "Offer",
        price: SITE.price.replace(",", ""),
        priceCurrency: "ILS",
        description: "מחיר קבוע לכל תהליך הליווי — מהשיחה הראשונה ועד סגירת העסקה.",
        availability: "https://schema.org/InStock",
        url: SITE.origin + "/#price",
      },
    });
  }

  if (page.type === "guide" || page.type === "service") {
    graph.push({
      "@type": "Article",
      "@id": url + "#article",
      headline: page.h1,
      description: page.description,
      inLanguage: "he",
      datePublished: isoDateTime(page.published),
      dateModified: isoDateTime(page.modified),
      image: [imageUrl],
      mainEntityOfPage: { "@id": url },
      author: personNode(),
      publisher: businessRef(),
      about: (page.about || []).map((name) => ({ "@type": "Thing", name })),
      ...(page.sources ? { citation: page.sources.map((s) => s.url) } : {}),
    });
  }

  if (page.type === "hub") {
    graph.push({
      "@type": "ItemList",
      "@id": url + "#list",
      name: "מדריכים לקניית רכב יד 2",
      numberOfItems: guides.length,
      itemListElement: guides.map((g, i) => ({ "@type": "ListItem", position: i + 1, name: g.h1, url: urlOf(g.slug) })),
    });
  }

  if (page.type !== "home") {
    graph.push({
      "@type": "BreadcrumbList",
      "@id": url + "#breadcrumb",
      itemListElement: breadcrumbTrail(page).map((item, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: item.name,
        item: urlOf(item.slug),
      })),
    });
  }

  if (page.schema) graph.push(...page.schema);
  if (page.faq?.length) graph.push(faqNode(page));

  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2).replace(/</g, "\\u003c");
};

// ---------- <head> ----------

const head = (page) => {
  const url = urlOf(page.slug);
  const ogImage = SITE.origin + "/assets/" + (page.ogImage || "og-share.jpg");
  const isArticle = page.type === "guide" || page.type === "service";
  const noindex = page.type === "error";
  const lines = [
    `<meta charset="UTF-8" />`,
    `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`,
    `<meta name="theme-color" content="#080808" />`,
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}" />`,
    `<meta name="robots" content="${noindex ? "noindex" : "index, follow, max-image-preview:large, max-snippet:-1"}" />`,
  ];
  if (!noindex) {
    if (isArticle || page.type === "about") lines.push(`<meta name="author" content="${SITE.person}" />`);
    lines.push(
      `<meta property="og:type" content="${isArticle ? "article" : page.type === "about" ? "profile" : "website"}" />`,
      `<meta property="og:locale" content="he_IL" />`,
      `<meta property="og:site_name" content="${esc(SITE.name)}" />`,
      `<meta property="og:title" content="${esc(page.ogTitle || page.h1 || page.title)}" />`,
      `<meta property="og:description" content="${esc(page.description)}" />`,
      `<meta property="og:url" content="${url}" />`,
      `<meta property="og:image" content="${ogImage}" />`,
      `<meta property="og:image:type" content="image/jpeg" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:alt" content="${esc(page.image?.alt || "אחיה אילון — יועץ ומלווה אישי לרכישת רכב")}" />`
    );
    if (isArticle) {
      lines.push(
        `<meta property="article:published_time" content="${isoDateTime(page.published)}" />`,
        `<meta property="article:modified_time" content="${isoDateTime(page.modified)}" />`,
        `<meta property="article:author" content="${SITE.facebook}" />`
      );
    }
    lines.push(
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:image" content="${ogImage}" />`,
      `<link rel="canonical" href="${url}" />`,
      `<meta name="geo.region" content="IL-JM" />`,
      `<meta name="geo.placename" content="${SITE.locality}" />`,
      `<script type="application/ld+json">\n${structuredData(page)}\n    </script>`
    );
  }
  lines.push(
    `<link rel="preload" href="/assets/fonts/heebo-var-hebrew.woff2" as="font" type="font/woff2" crossorigin />`,
    `<link rel="preload" href="/assets/fonts/heebo-var-latin.woff2" as="font" type="font/woff2" crossorigin />`,
    `<link rel="icon" type="image/png" href="/assets/ahia-aylon-logo-192.png" />`,
    `<link rel="apple-touch-icon" href="/assets/ahia-aylon-logo-192.png" />`,
    // The inline script below is allow-listed by hash in dist/_headers (CSP) — keep it byte-identical
    `<script>document.documentElement.classList.add("js");</script>`,
    `<link rel="stylesheet" href="/styles.css" />`,
    `<script src="/script.js" defer></script>`
  );
  return lines.join("\n    ");
};

// ---------- guide chrome ----------

const breadcrumbsHtml = (page) => {
  const trail = breadcrumbTrail(page);
  return `<nav aria-label="פירורי לחם">
              <ol class="breadcrumbs">
                ${trail
                  .map((item, i) =>
                    i === trail.length - 1
                      ? `<li><span aria-current="page">${item.name}</span></li>`
                      : `<li><a href="${hrefOf(item.slug)}">${item.slug === "guides" ? "מדריכים" : item.name}</a></li>`
                  )
                  .join("\n                ")}
              </ol>
            </nav>`;
};

const guideCard = (g, delay = 0) => `<a class="guide-card reveal" href="${hrefOf(g.slug)}"${delay ? ` style="--delay: ${delay}s"` : ""}>
            <div class="guide-card-media"><img src="/assets/${g.image.file}.webp" alt="" loading="lazy" decoding="async" /></div>
            <div class="guide-card-body">
              <span class="guide-card-tag">${g.card.tag}</span>
              <h3>${g.card.title}</h3>
              <p class="guide-card-text">${g.card.text}</p>
              <span class="guide-card-more">לקריאת המדריך <span aria-hidden="true">←</span></span>
            </div>
          </a>`;

const faqHtml = (page, extraClass = "guide-faq") => `<div class="faq-list ${extraClass}">
            ${page.faq
              .map(
                (item) => `<details>
              <summary>${item.q}<span aria-hidden="true"></span></summary>
              <p>${item.a}</p>
            </details>`
              )
              .join("\n            ")}
          </div>`;

const authorBox = () => `<div class="guide-author">
            <img src="/assets/ahia-aylon-portrait.webp" alt="אחיה אילון" loading="lazy" decoding="async" />
            <div>
              <small>על הכותב</small>
              <strong>אחיה אילון — יועץ רכב אישי</strong>
              <p>מלווה קונים בקניית רכב יד 2: איתור לפי הדרישה, בדיקה מעמיקה ונסיעת מבחן, משא ומתן וליווי עד העברת הבעלות. פועל מירושלים ומלווה בכל הארץ. <a href="/about">עוד על אחיה</a> · <a href="/#process">איך עובד הליווי</a></p>
            </div>
          </div>`;

const renderGuide = (page) => {
  const toc = [...page.body.matchAll(/<h2\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => ({ id: m[1], text: stripTags(m[2]) }));
  if (page.faq?.length) toc.push({ id: "faq", text: "שאלות נפוצות" });
  if (page.sources?.length) toc.push({ id: "sources", text: "מקורות" });
  const related = (page.related || []).map((slug) => {
    const g = bySlug.get(slug);
    if (!g) throw new Error(`${page.file}: related guide "${slug}" does not exist`);
    return g;
  });
  const notes = page.notes || [];
  const cta = page.cta;

  return `<section class="legal-hero guide-hero" aria-labelledby="page-title">
        <div class="legal-hero-inner guide-hero-grid">
          <div class="guide-hero-copy">
            ${breadcrumbsHtml(page)}
            <span class="section-kicker section-kicker-dark">${page.kicker}</span>
            <h1 id="page-title">${page.h1}</h1>
            <p class="guide-lead">${page.lead}</p>
            <ul class="guide-meta">
              <li>מאת <a href="/about">אחיה אילון</a>, יועץ רכב אישי</li>
              <li>עודכן: <time datetime="${page.modified}">${hebDate(page.modified)}</time></li>
              <li>זמן קריאה: כ־${page.readMinutes} דקות</li>
            </ul>
          </div>
          <div class="guide-hero-visual">
            <div class="guide-hero-frame"><img src="/assets/${page.image.file}.webp" alt="${esc(page.image.alt)}" fetchpriority="high" decoding="async" sizes="(max-width: 900px) 92vw, 560px"${page.image.pos ? ` style="--pos: ${page.image.pos}"` : ""} /></div>
            ${notes[0] ? `<div class="floating-note guide-note guide-note-a">
              <span class="pulse-dot" aria-hidden="true"></span>
              <span><small>${notes[0].small}</small><strong>${notes[0].strong}</strong></span>
            </div>` : ""}
            ${notes[1] ? `<div class="floating-note guide-note guide-note-b">
              <span><small>${notes[1].small}</small><strong>${notes[1].strong}</strong></span>
            </div>` : ""}
          </div>
        </div>
      </section>

      <div class="legal-body">
        <div class="guide-layout">
          <nav class="guide-toc" aria-label="תוכן העניינים">
            <strong>בעמוד הזה</strong>
            <ol>
              ${toc.map((item) => `<li><a href="#${item.id}">${item.text}</a></li>`).join("\n              ")}
            </ol>
          </nav>

          <article class="legal-prose guide-prose">
${page.body.trim()}
${page.faq?.length ? `
          <h2 id="faq">שאלות נפוצות</h2>
          ${faqHtml(page)}` : ""}
${page.sources?.length ? `
          <h2 id="sources">מקורות</h2>
          <ul class="guide-sources">
            ${page.sources.map((s) => `<li><a href="${s.url}" target="_blank" rel="noopener nofollow">${s.label}</a></li>`).join("\n            ")}
          </ul>
          <p class="guide-disclaimer">המידע במדריך כללי ונכון למועד העדכון. אגרות, נהלים ומחירים משתנים — לפני עסקה בדקו את הנתונים העדכניים במקורות הרשמיים. המדריך אינו ייעוץ משפטי.</p>` : ""}

          ${authorBox()}
          </article>
        </div>
      </div>

      <section class="guide-cta" aria-labelledby="cta-title">
        <div class="guide-cta-inner">
          <div class="guide-cta-copy">
            <span class="section-kicker section-kicker-dark">${cta.kicker || "ליווי לקניית רכב יד 2 · בכל הארץ"}</span>
            <h2 id="cta-title">${cta.title}</h2>
            <p>${cta.text}</p>
          </div>
          <div class="guide-cta-actions">
            <a class="button button-primary magnetic" href="${SITE.whatsapp}" target="_blank" rel="noopener">
              דברו איתי בוואטסאפ
              ${ICON.chevron}
            </a>
            <a class="button button-glass magnetic" href="/#price">ליווי מלא ב־${SITE.price} ₪ <span aria-hidden="true">←</span></a>
          </div>
        </div>
      </section>
${related.length ? `
      <section class="guides guides--related" aria-labelledby="related-title">
        <div class="guides-heading reveal">
          <span class="section-kicker">ממשיכים לקרוא</span>
          <h2 id="related-title">עוד מדריכים<br /><em>לפני שקונים.</em></h2>
        </div>
        <div class="guides-grid${related.length === 2 ? " guides-grid--two" : ""}">
          ${related.map((g, i) => guideCard(g, i * 0.08)).join("\n          ")}
        </div>
      </section>` : ""}`;
};

// Placeholders any page body may use
const expand = (page, html) =>
  html
    .replaceAll("{{whatsapp}}", SITE.whatsapp)
    .replaceAll("{{facebook-button}}", facebookButton)
    .replaceAll("{{facebook}}", SITE.facebook)
    .replaceAll("{{price}}", SITE.price)
    .replaceAll("{{phone}}", SITE.phoneDisplay)
    .replaceAll("{{tel}}", SITE.phoneTel)
    .replaceAll("{{email}}", SITE.email)
    .replaceAll("{{breadcrumbs}}", breadcrumbsHtml(page))
    .replaceAll("{{faq}}", page.faq?.length ? faqHtml(page, "") : "")
    .replaceAll("{{guide-cards}}", guides.map((g, i) => guideCard(g, (i % 3) * 0.08)).join("\n          "))
    .replaceAll("{{guide-cards-featured}}", guides.filter((g) => g.featured).map((g, i) => guideCard(g, i * 0.08)).join("\n          "))
    .replaceAll("{{guide-count}}", String(guides.length))
    .replaceAll("{{modified}}", page.modified ? `<time datetime="${page.modified}">${hebDate(page.modified)}</time>` : "");

const renderPage = (page) => {
  const main = page.type === "guide" || page.type === "service" ? renderGuide(page) : page.body.trim();
  const html = `<!doctype html>
<html lang="he" dir="rtl">
  <head>
    ${head(page)}
  </head>
  <body${page.bodyClass ? ` class="${page.bodyClass}"` : ""}>
    <a class="skip-link" href="#top">דילוג לתוכן המרכזי</a>

    <div class="scroll-progress" aria-hidden="true"><span></span></div>

    ${header(page)}

    <main id="top" tabindex="-1">
      ${main}
    </main>

    ${footer(page)}

    ${whatsappFloat}
${page.type === "home" ? "\n    " + fs.readFileSync(path.join(ROOT, "src", "success-modal.html"), "utf8").trim() + "\n" : ""}  </body>
</html>
`;
  return hintNewTabs(labelTables(enhanceImages(expand(page, html))));
};

// ---------- write ----------

const outName = (page) => (page.slug === "" ? "index.html" : page.slug + ".html");
const expected = new Set(pages.map(outName));

// Remove stale generated pages (a renamed/deleted source page must not linger in dist)
for (const file of fs.readdirSync(DIST)) {
  if (file.endsWith(".html") && !expected.has(file)) fs.rmSync(path.join(DIST, file));
}

for (const page of pages) {
  fs.writeFileSync(path.join(DIST, outName(page)), renderPage(page));
}

// sitemap.xml — extensionless canonical URLs only
const indexable = pages.filter((p) => p.type !== "error");
const priority = (p) => (p.type === "home" ? "1.0" : p.type === "service" ? "0.9" : p.type === "guide" || p.type === "hub" ? "0.8" : p.type === "about" ? "0.7" : "0.3");
const sortRank = (p) => ["home", "service", "about", "hub", "guide", "legal"].indexOf(p.type);
indexable.sort((a, b) => sortRank(a) - sortRank(b) || (a.order ?? 99) - (b.order ?? 99));
fs.writeFileSync(
  path.join(DIST, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${indexable
  .map(
    (p) => `  <url>
    <loc>${urlOf(p.slug)}</loc>
    <lastmod>${p.modified}</lastmod>
    <priority>${priority(p)}</priority>
  </url>`
  )
  .join("\n")}
</urlset>
`
);

// _redirects — one canonical URL per page: /page.html -> /page (a wildcard is not supported for this)
fs.writeFileSync(
  path.join(DIST, "_redirects"),
  `# Generated by build.mjs — do not edit by hand.
http://ahia-aylon.netlify.app/*   https://ahia-cars.co.il/:splat  301!
https://ahia-aylon.netlify.app/*  https://ahia-cars.co.il/:splat  301!

# One canonical URL per page (extensionless). The "!" forces the rule even though the .html file exists.
${pages
  .filter((p) => p.slug && p.type !== "error")
  .map((p) => `/${p.slug}.html  /${p.slug}  301!`)
  .join("\n")}
`
);

// llms.txt — plain-language summary for AI assistants
const llmsSrc = path.join(ROOT, "src", "llms-intro.md");
if (fs.existsSync(llmsSrc)) {
  const list = (items) => items.map((p) => `- [${p.h1 || p.title}](${urlOf(p.slug)}): ${p.description}`).join("\n");
  fs.writeFileSync(
    path.join(DIST, "llms.txt"),
    fs
      .readFileSync(llmsSrc, "utf8")
      .replaceAll("{{price}}", SITE.price)
      .replaceAll("{{facebook}}", SITE.facebook)
      .trim() +
      `

## עמודי האתר

${list(indexable.filter((p) => ["home", "service", "about", "hub"].includes(p.type)))}

## מדריכים לקניית רכב יד 2

${list(guides)}

## מידע משפטי

${list(indexable.filter((p) => p.type === "legal"))}
`
  );
}

console.log(`Built ${pages.length} pages -> dist/ (${guides.length} guides)`);
