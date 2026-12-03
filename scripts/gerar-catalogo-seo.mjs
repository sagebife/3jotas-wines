import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, "dist");
const CATALOG_URL = "https://3jotas-wines.vercel.app/catalogo.html";

const SUPABASE_URL = (process.env.SUPABASE_URL || "")
  .trim()
  .replace(/\/+$/, "");
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || "").trim();

const ROOT_FILES = [
  "index.html",
  "manifest.json",
  "robots.txt",
  "logo.png",
  "parreira-topo.png",
  "vinhedo-rodape.png",
  "tela2.png",
  "combo-1.png",
  "combo-2.png",
  "combo-3.png",
  "image_8.png",
];

const LOGO_IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".svg",
  ".gif",
]);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

async function fetchVinhosAtivos() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error(
      "Variáveis SUPABASE_URL e SUPABASE_ANON_KEY são obrigatórias.",
    );
  }

  const endpoint = new URL(`${SUPABASE_URL}/rest/v1/vinhos`);
  endpoint.searchParams.set("select", "nome,bodega,ativo,brl");
  endpoint.searchParams.set("order", "bodega.asc,nome.asc");

  const response = await fetch(endpoint.toString(), {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    throw new Error(
      `Falha ao consultar Supabase (${response.status}): ${bodyText}`,
    );
  }

  const rows = await response.json();
  if (!Array.isArray(rows)) {
    throw new Error("Resposta inesperada do Supabase: esperado um array.");
  }

  return rows.filter((item) => {
    const ativoOk = item && item.ativo !== false;
    const precoValido = Number(item?.brl ?? 0) > 0;
    const nomeOk =
      typeof item?.nome === "string" && item.nome.trim().length > 0;
    const bodegaOk =
      typeof item?.bodega === "string" && item.bodega.trim().length > 0;
    return ativoOk && precoValido && nomeOk && bodegaOk;
  });
}

function copyLogosImagesOnly() {
  const srcLogosDir = path.join(ROOT_DIR, "logos");
  const destLogosDir = path.join(DIST_DIR, "logos");

  fs.rmSync(destLogosDir, { recursive: true, force: true });
  fs.mkdirSync(destLogosDir, { recursive: true });

  if (!fs.existsSync(srcLogosDir) || !fs.statSync(srcLogosDir).isDirectory()) {
    return;
  }

  const entries = fs.readdirSync(srcLogosDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!LOGO_IMAGE_EXTENSIONS.has(ext)) continue;

    fs.copyFileSync(
      path.join(srcLogosDir, entry.name),
      path.join(destLogosDir, entry.name),
    );
  }
}

function copyStaticAssets() {
  fs.mkdirSync(DIST_DIR, { recursive: true });

  for (const file of ROOT_FILES) {
    const src = path.join(ROOT_DIR, file);
    if (fs.existsSync(src) && fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(DIST_DIR, file));
    }
  }

  copyLogosImagesOnly();
}

function buildCatalogHtml(vinhos) {
  const porBodega = new Map();

  for (const vinho of vinhos) {
    const bodegaLimpa = vinho.bodega.trim();
    const nomeLimpo = vinho.nome.trim();
    if (!porBodega.has(bodegaLimpa)) {
      porBodega.set(bodegaLimpa, new Set());
    }
    porBodega.get(bodegaLimpa).add(nomeLimpo);
  }

  const bodegasOrdenadas = [...porBodega.keys()].sort((a, b) =>
    a.localeCompare(b, "pt-BR", { sensitivity: "base" }),
  );

  const secoesHtml = bodegasOrdenadas
    .map((bodega) => {
      const nomesOrdenados = [...porBodega.get(bodega)].sort((a, b) =>
        a.localeCompare(b, "pt-BR", { sensitivity: "base" }),
      );
      const itensLi = nomesOrdenados
        .map((nome) => `        <li>${escapeHtml(nome)}</li>`)
        .join("\n");

      return [
        `      <section aria-label="${escapeHtml(bodega)}">`,
        `        <h2>${escapeHtml(bodega)}</h2>`,
        `        <ul>`,
        itensLi,
        `        </ul>`,
        `      </section>`,
      ].join("\n");
    })
    .join("\n");

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Catálogo de Vinhos e Bodegas | 3J's Wines</title>
    <meta
      name="description"
      content="Consulte os nomes de vinhos argentinos e bodegas disponíveis no catálogo da 3J's Wines em Buenos Aires."
    />
    <link rel="canonical" href="${escapeHtml(CATALOG_URL)}" />
  </head>
  <body>
    <header>
      <nav aria-label="Navegação principal">
        <a href="./index.html">Início</a>
      </nav>
      <h1>Catálogo de Vinhos e Bodegas — 3J's Wines</h1>
    </header>
    <main>
${secoesHtml || "      <p>Nenhum vinho disponível no momento.</p>"}
    </main>
  </body>
</html>
`;
}

function updateDistSitemap() {
  const sourceSitemap = path.join(ROOT_DIR, "sitemap.xml");
  const destSitemap = path.join(DIST_DIR, "sitemap.xml");
  const catalogEntry = `  <url>\n    <loc>${escapeXml(CATALOG_URL)}</loc>\n  </url>`;

  let xml = fs.existsSync(sourceSitemap)
    ? fs.readFileSync(sourceSitemap, "utf8")
    : `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n`;

  xml = xml.replace(
    /\s*<url>\s*<loc>https:\/\/3jotas-wines\.vercel\.app\/catalogo\.html<\/loc>[\s\S]*?<\/url>/g,
    "",
  );

  if (xml.includes("</urlset>")) {
    xml = xml.replace("</urlset>", `${catalogEntry}\n</urlset>`);
  } else {
    xml = `${xml.trim()}\n${catalogEntry}\n`;
  }

  fs.writeFileSync(destSitemap, xml, "utf8");
}

async function main() {
  const vinhos = await fetchVinhosAtivos();
  copyStaticAssets();

  const html = buildCatalogHtml(vinhos);
  fs.writeFileSync(path.join(DIST_DIR, "catalogo.html"), html, "utf8");
  updateDistSitemap();

  console.log(
    `Catálogo gerado em dist/catalogo.html com ${vinhos.length} registros ativos.`,
  );
}

main().catch((err) => {
  console.error("Erro ao gerar catálogo SEO:", err);
  process.exit(1);
});
