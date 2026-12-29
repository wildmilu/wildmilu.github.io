/* =====================================================================
   WildMilu · PANEL DE MILAGROS
   ---------------------------------------------------------------------
   Reemplaza a Decap CMS + Netlify Identity. Habla directo con la API de
   GitHub usando una "llave" (token fine-grained con permiso solo sobre
   este repo). Cada vez que se publica, hace UN commit con fotos.json y
   las imágenes nuevas; el hosting (GitHub Pages / Cloudflare Pages)
   redeploya solo.

   Las fotos se achican en el navegador antes de subirlas, así el sitio
   no crece con archivos de 5 MB recién salidos de la cámara.
   ===================================================================== */

const CONFIG = {
  owner: "wildmilu",
  repo: "wildmilu.github.io",
  // El panel del sitio de prueba (/lab-t8wjo9y/admin) guarda en la rama "dev"; el real, en "main"
  branch: location.pathname.startsWith("/lab-t8wjo9y/") ? "dev" : "main",
  archivoDatos: "fotos.json",
  archivoTienda: "tienda.json", // precio y fotos a la venta
  archivoSitio: "sitio.json",   // texto y foto de "Sobre Milagros"
  carpetaImagenes: "images",
  maxLado: 2000,      // px del lado más largo al achicar
  anchoMiniatura: 800, // px de ancho de la miniatura de la galería
  calidad: 0.85,      // calidad JPEG (0 a 1)
};

// Clases de animales (el filtro de la galería). Si agregás una, sumala también en js/main.js
const CATEGORIAS = ["Aves", "Mamíferos", "Reptiles", "Anfibios", "Peces", "Invertebrados"];
const CLAVE_TOKEN = "wildmilu-token";
const API = "https://api.github.com";

/* ---------- Estado ---------- */
let token = "";
let fotos = [];               // lo que se ve en el panel (con cambios)
let fotosPublicadas = [];     // copia de lo último publicado (para "Descartar")
let commitBase = "";          // commit sobre el que se cargó fotos.json
let shaDatos = "";            // sha de fotos.json en ese commit
let sitio = null;             // { sobre: { foto, texto } } con cambios
let sitioPublicado = null;    // copia de lo último publicado
let shaSitio = "";            // sha de sitio.json ("" si todavía no existe)
let tienda = null;            // { activa, servidor, precio, fotos } con cambios
let tiendaPublicada = null;
let shaTienda = "";
let imagenesNuevas = new Map();   // ruta → { base64, miniatura } (pendientes de subir; miniatura null = sin miniatura)
let vistasPrevias = new Map();    // ruta → objectURL (para ver fotos aún no desplegadas)
let cambios = [];             // descripciones para el mensaje del commit
let editando = -1;            // índice en edición (-1 = nueva)
let fuenteForm = null;        // foto elegida en el formulario, ya preparada: cambiar la marca no obliga a elegirla de nuevo
let turnoMarca = 0;           // descarta vistas previas viejas si se cambia de opción rápido

const $ = id => document.getElementById(id);

/* =====================================================================
   API de GitHub
   ===================================================================== */
async function gh(ruta, { method = "GET", body } = {}) {
  const res = await fetch(API + ruta, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const err = new Error(`GitHub respondió ${res.status}`);
    err.status = res.status;
    err.esperar = Number(res.headers.get("retry-after")) || 0;
    try { err.detalle = (await res.json()).message; } catch {}
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

const repo = () => `/repos/${CONFIG.owner}/${CONFIG.repo}`;

function base64ATexto(b64) {
  const bytes = Uint8Array.from(atob(b64.replace(/\n/g, "")), c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function leerArchivo(ruta, commit) {
  try {
    const archivo = await gh(`${repo()}/contents/${ruta}?ref=${commit}`);
    return { sha: archivo.sha, datos: JSON.parse(base64ATexto(archivo.content)) };
  } catch (err) {
    if (err.status === 404 && ruta !== CONFIG.archivoDatos) return { sha: "", datos: null };  // todavía no existe
    throw err;
  }
}

// Texto de respaldo si sitio.json no existe (el mismo que trae index.html)
const SITIO_INICIAL = { sobre: { foto: "images/Perfil.jpeg", texto: "" } };

async function cargar() {
  const ref = await gh(`${repo()}/git/ref/heads/${CONFIG.branch}`);
  const [datos, datosSitio, datosTienda] = await Promise.all([
    leerArchivo(CONFIG.archivoDatos, ref.object.sha),
    leerArchivo(CONFIG.archivoSitio, ref.object.sha),
    leerArchivo(CONFIG.archivoTienda, ref.object.sha),
  ]);
  commitBase = ref.object.sha;
  shaDatos = datos.sha;
  shaSitio = datosSitio.sha;
  shaTienda = datosTienda.sha;
  tiendaPublicada = { activa: false, servidor: "", precio: 0, fotos: {}, ...datosTienda.datos };
  tienda = structuredClone(tiendaPublicada);
  fotosPublicadas = (datos.datos.fotos || []).filter(f => f && f.src);
  fotos = structuredClone(fotosPublicadas);
  sitioPublicado = datosSitio.datos || structuredClone(SITIO_INICIAL);
  sitio = structuredClone(sitioPublicado);
  imagenesNuevas.clear();
  cambios = [];
  render();
}

/* GitHub limita cuántos archivos se pueden crear por minuto (~80).
   Con muchas fotos subimos a un ritmo seguro y, si igual pide esperar, esperamos. */
const pausa = ms => new Promise(r => setTimeout(r, ms));
let ultimaSubida = 0;
async function subirArchivo(base64) {
  for (let intento = 1; ; intento++) {
    const espera = ultimaSubida + 900 - Date.now();   // ~65 por minuto
    if (espera > 0) await pausa(espera);
    ultimaSubida = Date.now();
    try {
      return await gh(`${repo()}/git/blobs`, { method: "POST", body: { content: base64, encoding: "base64" } });
    } catch (err) {
      const limite = err.status === 429 || (err.status === 403 && /rate limit/i.test(err.detalle || ""));
      if (!limite || intento >= 4) throw err;
      await pausa((err.esperar || 60) * 1000);
    }
  }
}

/* Un solo commit con fotos.json + imágenes nuevas */
async function publicar(progreso = () => {}) {
  const ref = await gh(`${repo()}/git/ref/heads/${CONFIG.branch}`);
  const cabeza = ref.object.sha;

  // Si alguien publicó desde otro dispositivo, no pisamos sus cambios.
  if (cabeza !== commitBase) {
    const [d, ds, dt] = await Promise.all([CONFIG.archivoDatos, CONFIG.archivoSitio, CONFIG.archivoTienda].map(a => leerArchivo(a, cabeza)));
    if (d.sha !== shaDatos || ds.sha !== shaSitio || dt.sha !== shaTienda) {
      const err = new Error("conflicto");
      err.conflicto = true;
      throw err;
    }
  }

  const commit = await gh(`${repo()}/git/commits/${cabeza}`);
  const arbol = [];

  const usadas = new Set([...fotos.flatMap(fotosDe).map(f => rutaRepo(f.src)), rutaRepo(sitio.sobre.foto)]);
  const archivos = [];
  for (const [ruta, imagen] of imagenesNuevas) {
    if (!usadas.has(ruta)) continue;  // se agregó y se reemplazó/borró antes de publicar
    // la foto grande (para el visor) y su miniatura (para la grilla)
    archivos.push([ruta, imagen.base64]);
    if (imagen.miniatura) archivos.push([rutaMiniatura(ruta), imagen.miniatura]);
  }
  for (const [n, [destino, base64]] of archivos.entries()) {
    progreso(n + 1, archivos.length);
    const blob = await subirArchivo(base64);
    arbol.push({ path: destino, mode: "100644", type: "blob", sha: blob.sha });
  }

  // Las imágenes de fotos borradas NO se eliminan del repo: alguna puede
  // estar usada en otra parte del sitio (ej: la de "Sobre Milagros").

  arbol.push({
    path: CONFIG.archivoDatos, mode: "100644", type: "blob",
    content: JSON.stringify({ fotos }, null, 2) + "\n",
  });
  await ubicarLugaresNuevos();
  if (JSON.stringify(sitio) !== JSON.stringify(sitioPublicado)) {
    arbol.push({
      path: CONFIG.archivoSitio, mode: "100644", type: "blob",
      content: JSON.stringify(sitio, null, 2) + "\n",
    });
  }

  if (JSON.stringify(tienda) !== JSON.stringify(tiendaPublicada)) {
    arbol.push({
      path: CONFIG.archivoTienda, mode: "100644", type: "blob",
      content: JSON.stringify(tienda, null, 2) + "\n",
    });
  }

  const nuevoArbol = await gh(`${repo()}/git/trees`, { method: "POST", body: { base_tree: commit.tree.sha, tree: arbol } });
  const mensaje = cambios.length === 1 ? cambios[0] : `Actualizar galería (${cambios.length} cambios)\n\n- ` + cambios.join("\n- ");
  const nuevo = await gh(`${repo()}/git/commits`, { method: "POST", body: { message: mensaje, tree: nuevoArbol.sha, parents: [cabeza] } });
  await gh(`${repo()}/git/refs/heads/${CONFIG.branch}`, { method: "PATCH", body: { sha: nuevo.sha } });

  await cargar();
}

/* Mapa: cada lugar nuevo se busca en OpenStreetMap y se guarda en sitio.json
   ("lugares"). Solo la localidad (el centro del pueblo), nunca el punto exacto. */
async function ubicarLugaresNuevos() {
  sitio.lugares = sitio.lugares || {};
  const faltan = [...new Set(fotos.map(f => (f.lugar || "").trim()).filter(Boolean))].filter(l => !sitio.lugares[l]);
  const sinEncontrar = [];
  for (const lugar of faltan) {
    try {
      const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=es&q=" + encodeURIComponent(lugar));
      const [encontrado] = r.ok ? await r.json() : [];
      if (encontrado) sitio.lugares[lugar] = [+(+encontrado.lat).toFixed(3), +(+encontrado.lon).toFixed(3)];
      else sinEncontrar.push(lugar);
    } catch { sinEncontrar.push(lugar); }
    if (faltan.length > 1) await new Promise(r => setTimeout(r, 1100));   // OpenStreetMap pide no más de 1 búsqueda por segundo
  }
  lugaresSinMapa = sinEncontrar;
}
let lugaresSinMapa = [];

/* =====================================================================
   Imágenes
   ===================================================================== */
function rutaRepo(src) {
  return String(src || "").trim().replace(/^\/+/, "");
}

/* images/x.jpg → images/thumbs/x.jpg (misma convención que js/main.js) */
function rutaMiniatura(ruta) {
  return ruta.replace(/^images\//, "images/thumbs/");
}

function urlMiniatura(src) {
  const ruta = rutaRepo(src);
  if (/^https?:\/\//i.test(src)) return src;
  return vistasPrevias.get(ruta) || "../" + rutaMiniatura(ruta);
}

/* Dibuja una imagen (o canvas) a cierto tamaño. Devuelve el canvas. */
function lienzoDe(img, ancho, alto) {
  const canvas = document.createElement("canvas");
  canvas.width = ancho;
  canvas.height = alto;
  canvas.getContext("2d").drawImage(img, 0, 0, ancho, alto);
  return canvas;
}

function aBlob(canvas) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => b ? resolve(b) : reject(new Error("No se pudo convertir la imagen")), "image/jpeg", CONFIG.calidad));
}

function aBase64(blob) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(lector.result.split(",")[1]);
    lector.onerror = reject;
    lector.readAsDataURL(blob);
  });
}

function cargarImagen(archivo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("formato")); };
    img.src = url;
  });
}

/* ---------- Marca de agua ----------
   Línea fina + "MILAGROS TORRES ETCHEGORRY", centrada arriba o abajo.
   Se agrega solo a la copia que se publica: el archivo de Mili queda intacto.
   Los PNG (admin/marca/) son los mismos que usa en Lightroom. */
const MARCA = {
  png: { clara: "marca/marca-clara.png", oscura: "marca/marca-oscura.png" },
  altoNombre: 64,    // px del nombre dentro del PNG
  relleno: 38,       // px transparentes alrededor (lugar para la sombra)
  tamano: 0.0135,    // alto del nombre relativo al ancho de la foto
  margen: 0.045,     // distancia al borde, relativa al alto
  opacidad: 0.92,
  umbralClaro: 165,  // brillo de fondo a partir del cual va la oscura
};
const SIN_MARCA = { pos: "no", color: "auto" };
const MARCA_AUTO = { pos: "auto", color: "auto" };

let pngsMarca = null;
function cargarMarcas() {
  if (!pngsMarca) {
    const cargar1 = src => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("No se pudo cargar la marca de agua"));
      img.src = src;
    });
    pngsMarca = Promise.all([cargar1(MARCA.png.clara), cargar1(MARCA.png.oscura)])
      .then(([clara, oscura]) => ({ clara, oscura }))
      .catch(err => { pngsMarca = null; throw err; });
  }
  return pngsMarca;
}

/* Dónde va el PNG (x, y, ancho, alto) y la caja que ocupa la marca visible */
function geometriaMarca(W, H, pos, png) {
  const s = Math.max(W, H * 0.75) * MARCA.tamano / MARCA.altoNombre;   // en fotos verticales no queda minúscula
  const w = png.width * s, h = png.height * s, r = MARCA.relleno * s;
  const m = H * MARCA.margen;
  const x = (W - w) / 2;
  const y = pos === "arriba" ? m - r : H - m - (h - r);
  return { x, y, w, h, caja: { x: x + r, y: y + r, w: w - 2 * r, h: h - 2 * r } };
}

/* Mira la franja de arriba y la de abajo: cuánto detalle tienen y qué tan claras son */
function analizarZonas(lienzo, png) {
  const k = Math.min(1, 400 / lienzo.width);
  const w = Math.max(1, Math.round(lienzo.width * k)), h = Math.max(1, Math.round(lienzo.height * k));
  const chico = document.createElement("canvas");
  chico.width = w; chico.height = h;
  const ctx = chico.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(lienzo, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const gris = (x, y) => { const i = (y * w + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
  const zona = pos => {
    const { caja } = geometriaMarca(lienzo.width, lienzo.height, pos, png);
    const x0 = Math.max(0, Math.floor(caja.x * k)), x1 = Math.min(w, Math.ceil((caja.x + caja.w) * k));
    const y0 = Math.max(0, Math.floor(caja.y * k)), y1 = Math.min(h, Math.ceil((caja.y + caja.h) * k));
    let brillo = 0, detalle = 0, n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const g = gris(x, y);
      brillo += g;
      if (x + 1 < x1) detalle += Math.abs(g - gris(x + 1, y));
      if (y + 1 < y1) detalle += Math.abs(g - gris(x, y + 1));
      n++;
    }
    return { brillo: n ? brillo / n : 128, detalle: n ? detalle / n : 0 };
  };
  return { arriba: zona("arriba"), abajo: zona("abajo") };
}

/* "auto" → posición y color concretos para esta foto */
function resolverMarca(fuente, marca) {
  if (!marca || marca.pos === "no") return null;
  const pos = marca.pos === "auto"
    ? (fuente.zonas.arriba.detalle <= fuente.zonas.abajo.detalle ? "arriba" : "abajo")
    : marca.pos;
  const color = marca.color === "auto"
    ? (fuente.zonas[pos].brillo > MARCA.umbralClaro ? "oscura" : "clara")
    : marca.color;
  return { pos, color };
}

/* Achica la foto (lado mayor ≤ maxLado) y la deja lista para marcar */
async function prepararFuente(origen, maxLado = CONFIG.maxLado) {
  const img = await cargarImagen(origen);
  const w = img.naturalWidth, h = img.naturalHeight;
  const escala = Math.min(1, maxLado / Math.max(w, h));
  const ancho = Math.round(w * escala), alto = Math.round(h * escala);
  const lienzo = lienzoDe(img, ancho, alto);

  // color promedio: la galería lo muestra de fondo mientras la foto carga
  const [r, g, b] = lienzoDe(lienzo, 1, 1).getContext("2d").getImageData(0, 0, 1, 1).data;
  const color = "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("");

  let zonas = null;
  try { zonas = analizarZonas(lienzo, (await cargarMarcas()).clara); } catch {}
  return { origen, lienzo, escala, ancho, alto, color, zonas };
}

/* Arma la foto final (con o sin marca) y su miniatura */
async function renderizar(fuente, marca) {
  const pngs = marca && marca.pos !== "no" ? await cargarMarcas() : null;
  const aplicada = pngs && fuente.zonas ? resolverMarca(fuente, marca) : null;
  let final = fuente.lienzo;
  if (aplicada) {
    final = lienzoDe(fuente.lienzo, fuente.ancho, fuente.alto);
    const png = pngs[aplicada.color];
    const g = geometriaMarca(fuente.ancho, fuente.alto, aplicada.pos, png);
    const ctx = final.getContext("2d");
    ctx.globalAlpha = MARCA.opacidad;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(png, g.x, g.y, g.w, g.h);
  }
  let blob = await aBlob(final);
  // Si ya era un JPEG chico y no lleva marca, recomprimirlo solo lo empeora: va el original.
  const o = fuente.origen;
  if (!aplicada && fuente.escala === 1 && o.type === "image/jpeg" && o.size <= blob.size) blob = o;

  const escalaMini = Math.min(1, CONFIG.anchoMiniatura / fuente.ancho);
  const mini = await aBlob(lienzoDe(final, Math.round(fuente.ancho * escalaMini), Math.round(fuente.alto * escalaMini)));

  return {
    base64: await aBase64(blob),
    miniatura: await aBase64(mini),
    url: URL.createObjectURL(blob),
    peso: blob.size,
    ancho: fuente.ancho,
    alto: fuente.alto,
    color: fuente.color,
    origen: fuente.origen,
    marca: marca || SIN_MARCA,   // lo elegido (puede ser "auto")
    aplicada,                    // lo que quedó en la foto, o null
  };
}

/* Achica + marca de una (fotos nuevas en tanda, foto de perfil) */
async function procesarImagen(archivo, marca = SIN_MARCA, maxLado = CONFIG.maxLado) {
  return renderizar(await prepararFuente(archivo, maxLado), marca);
}

function textoMarca(aplicada) {
  return aplicada ? `${aplicada.pos}, ${aplicada.color}` : "";
}

function slug(texto) {
  return (texto || "foto").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "foto";
}

function rutaNueva(titulo, reservadas = []) {
  const existentes = new Set([...fotos.flatMap(fotosDe).map(f => rutaRepo(f.src)), ...imagenesNuevas.keys(), ...reservadas]);
  const base = `${CONFIG.carpetaImagenes}/${slug(titulo)}`;
  let ruta = `${base}.jpg`, n = 2;
  while (existentes.has(ruta)) ruta = `${base}-${n++}.jpg`;
  return ruta;
}

/* =====================================================================
   Interfaz
   ===================================================================== */
function aviso(texto, esError = false, fijo = false) {
  const el = $("aviso");
  el.textContent = texto;
  el.classList.toggle("error-aviso", esError);
  el.hidden = false;
  clearTimeout(aviso.t);
  if (!fijo) aviso.t = setTimeout(() => (el.hidden = true), esError ? 8000 : 5000);
}

function boton(texto, titulo, clase, accion) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn btn--icono " + clase;
  b.textContent = texto;
  b.title = titulo;
  b.setAttribute("aria-label", titulo);
  b.addEventListener("click", accion);
  return b;
}

function sinAcentos(t) {
  return String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function render() {
  renderSobre();
  renderTienda();
  const lista = $("lista");
  lista.innerHTML = "";
  $("contador").textContent = `(${fotos.length})`;

  const busqueda = sinAcentos($("buscar").value.trim());
  const buscando = busqueda.length > 0;
  lista.classList.toggle("buscando", buscando);
  $("ayuda-orden").hidden = buscando || fotos.length < 2;
  if (ordenable) ordenable.option("disabled", buscando);   // con búsqueda activa no se reordena
  let visibles = 0;

  fotos.forEach((foto, i) => {
    if (buscando) {
      const textoFoto = sinAcentos([foto.titulo, foto.especie, foto.lugar, foto.categoria, foto.fecha].join(" "));
      if (!textoFoto.includes(busqueda)) return;
    }
    visibles++;
    const li = document.createElement("li");
    li.className = "item";

    const asa = document.createElement("span");
    asa.className = "item__asa";
    asa.textContent = "⠿";
    asa.title = "Arrastrá para cambiar el orden";
    asa.setAttribute("aria-hidden", "true");

    const img = document.createElement("img");
    img.src = urlMiniatura(foto.src);
    img.onerror = () => { img.onerror = null; img.src = "../" + rutaRepo(foto.src); };  // sin miniatura: la grande
    img.alt = "";
    img.loading = "lazy";

    const texto = document.createElement("div");
    texto.className = "item__texto";
    const titulo = document.createElement("div");
    titulo.className = "item__titulo";
    titulo.textContent = foto.titulo || "(sin título)";
    const pendientes = fotosDe(foto).filter(f => imagenesNuevas.has(rutaRepo(f.src)));
    if (pendientes.length) {
      const et = document.createElement("span");
      et.className = "etiqueta";
      et.textContent = pendientes.some(f => !esPublicada(f.src)) ? "nueva" : "con marca";
      titulo.appendChild(et);
    }
    const meta = document.createElement("div");
    meta.className = "item__meta";
    const cuantas = fotosDe(foto).length;
    meta.textContent = [foto.categoria, foto.especie, cuantas > 1 && `${cuantas} fotos`].filter(Boolean).join(" · ");
    const faltan = [!foto.titulo && "título", !foto.lugar && "lugar", !foto.fecha && "fecha"].filter(Boolean);
    if (faltan.length) {
      const falta = document.createElement("span");
      falta.className = "falta";
      falta.textContent = `· falta ${faltan.join(", ").replace(/, ([^,]*)$/, " y $1")}`;
      meta.appendChild(falta);
    }
    texto.append(titulo, meta);

    const acciones = document.createElement("div");
    acciones.className = "item__acciones";
    const subir = boton("↑", "Subir", "btn--suave", () => mover(i, -1));
    const bajar = boton("↓", "Bajar", "btn--suave", () => mover(i, 1));
    subir.disabled = i === 0;
    bajar.disabled = i === fotos.length - 1;
    acciones.append(
      subir, bajar,
      boton("Editar", "Editar", "btn--suave", () => abrirFormulario(i)),
      boton("Borrar", "Borrar", "btn--peligro", () => borrar(i)),
    );

    li.append(asa, img, texto, acciones);
    lista.appendChild(li);
  });
  $("sin-resultados").hidden = !buscando || visibles > 0;

  $("pendientes").hidden = cambios.length === 0;
  $("pendientes-texto").textContent = cambios.length === 1
    ? "Tenés 1 cambio sin publicar"
    : `Tenés ${cambios.length} cambios sin publicar`;
}

function mover(i, dir) {
  const j = i + dir;
  [fotos[i], fotos[j]] = [fotos[j], fotos[i]];
  cambios.push(`Reordenar "${fotos[j].titulo}"`);
  render();
}

function borrar(i) {
  if (!confirm(`¿Borrar "${fotos[i].titulo}"? (se borra al publicar)`)) return;
  const [foto] = fotos.splice(i, 1);
  cambios.push(`Eliminar foto "${foto.titulo}"`);
  render();
}

/* ---------- Formulario ----------
   Cada entrada de fotos.json es una "ficha" (un posteo): su foto principal
   (portada: src, ancho, alto, color, marca) y, si tiene, otras fotos del mismo
   animal en "extras" (cada una con src, ancho, alto, color, marca). */
function fotosDe(ficha) {
  if (!ficha) return [];
  return [ficha, ...(Array.isArray(ficha.extras) ? ficha.extras : [])].filter(f => f && f.src);
}
const datosFoto = f => {
  const d = { src: f.src };
  for (const k of ["ancho", "alto", "color", "marca"]) if (f[k]) d[k] = f[k];
  return d;
};
const idDe = ficha => ficha.id || rutaRepo(ficha.src).split("/").pop().replace(/\.[^.]+$/, "");

function rutasPublicadas() {
  return new Set(fotosPublicadas.flatMap(fotosDe).map(f => rutaRepo(f.src)));
}
function esPublicada(src) {
  return rutasPublicadas().has(rutaRepo(src));
}

/* Estado del formulario: las fotos de la ficha, en orden (la 0 es la portada).
   Cada una: { ruta, datos, origen, listo, marca, aplicada, url }
   - ruta/datos: la foto tal como está guardada (null si es nueva)
   - origen: el archivo limpio (sin marca) del que se arma la versión final
   - listo: la versión nueva lista para subir (si hubo cambios) */
let formFotos = [];
let sel = 0;                  // foto elegida en la tira

function itemDeFoto(f) {
  const ruta = rutaRepo(f.src);
  const pendiente = imagenesNuevas.get(ruta);
  return {
    ruta, datos: datosFoto(f),
    origen: pendiente ? pendiente.origen : null,
    marca: pendiente ? pendiente.marca : null,
    aplicada: pendiente ? pendiente.aplicada : null,
    listo: null,
    url: urlMiniatura(f.src),
  };
}

function abrirFormulario(i = -1) {
  editando = i;
  turnoMarca++;
  fuenteForm = null;
  const foto = i >= 0 ? fotos[i] : { titulo: "", especie: "", categoria: "Aves", lugar: "", fecha: "", descripcion: "" };
  formFotos = i >= 0 ? fotosDe(foto).map(itemDeFoto) : [];
  sel = 0;

  $("dialogo-titulo").textContent = i >= 0 ? "Editar publicación" : "Agregar foto";
  $("archivo").value = $("extras-archivo").value = "";
  $("archivo-info").textContent = i < 0 ? "Podés elegir varias fotos del mismo animal: la primera es la portada." : "";
  $("form-error").hidden = true;

  $("f-titulo").value = foto.titulo || "";
  $("f-especie").value = foto.especie || "";
  $("f-categoria").value = CATEGORIAS.includes(foto.categoria) ? foto.categoria : "Aves";
  $("f-lugar").value = foto.lugar || "";
  $("f-fecha").value = foto.fecha || "";
  $("f-descripcion").value = foto.descripcion || "";

  // Al editar: "Unir con otra publicación". Al agregar: "Sumar a una publicación existente"
  const agregando = i < 0;
  $("unir").hidden = agregando ? fotos.length < 1 : fotos.length < 2;
  $("unir-titulo").textContent = agregando ? "Sumar a una publicación existente" : "Unir con otra publicación";
  $("unir-ayuda").textContent = agregando
    ? "Si estas fotos son de un animal que ya publicaste: se suman a esa publicación (que conserva su título y texto) en vez de crear una nueva."
    : "Si subiste fotos del mismo posteo por separado: estas fotos pasan a la publicación que elijas (que conserva su texto) y esta se elimina.";
  $("btn-unir").textContent = agregando ? "Sumar" : "Unir";
  $("unir").open = false;
  $("unir-destino").innerHTML = "";
  fotos.forEach((f, k) => {
    if (k === i) return;
    const o = document.createElement("option");
    o.value = k;
    o.textContent = (f.titulo || "(sin título)") + (f.especie ? ` — ${f.especie}` : "");
    $("unir-destino").appendChild(o);
  });

  dibujarTira();
  elegirEnTira(0);
  $("dialogo").showModal();
}

/* Tira de miniaturas: elegir, mover (◀ ▶) y quitar fotos del animal */
function dibujarTira() {
  const tira = $("tira");
  tira.innerHTML = "";
  tira.hidden = formFotos.length < 2;
  $("tira-ayuda").hidden = formFotos.length < 2;
  $("extras-label").hidden = formFotos.length === 0;
  $("archivo-label").textContent = formFotos.length ? "Cambiar esta foto" : "Elegir foto";
  formFotos.forEach((item, k) => {
    const li = document.createElement("li");
    li.className = "tira__item" + (k === sel ? " activa" : "");
    const ver = document.createElement("button");
    ver.type = "button";
    ver.className = "tira__ver";
    ver.title = k === 0 ? "Portada" : `Foto ${k + 1}`;
    const img = document.createElement("img");
    img.src = item.listo ? item.listo.url : item.url;
    img.alt = "";
    ver.append(img);
    if (k === 0) {
      const et = document.createElement("span");
      et.className = "tira__portada";
      et.textContent = "Portada";
      ver.append(et);
    }
    ver.addEventListener("click", () => elegirEnTira(k));
    const acciones = document.createElement("div");
    acciones.className = "tira__acciones";
    const izq = boton("◀", "Mover antes", "btn--suave", () => moverEnTira(k, -1));
    const der = boton("▶", "Mover después", "btn--suave", () => moverEnTira(k, 1));
    const quitar = boton("✕", "Quitar esta foto", "btn--peligro", () => quitarDeTira(k));
    izq.disabled = k === 0;
    der.disabled = k === formFotos.length - 1;
    acciones.append(izq, der, quitar);
    li.append(ver, acciones);
    tira.appendChild(li);
  });
}

function moverEnTira(k, dir) {
  const j = k + dir;
  if (j < 0 || j >= formFotos.length) return;
  [formFotos[k], formFotos[j]] = [formFotos[j], formFotos[k]];
  if (sel === k) sel = j; else if (sel === j) sel = k;
  dibujarTira();
}

function quitarDeTira(k) {
  formFotos.splice(k, 1);
  dibujarTira();
  elegirEnTira(Math.min(sel >= k && sel > 0 ? sel - 1 : sel, formFotos.length - 1));
}

/* Muestra la foto k grande y la marca de agua que corresponde a ESA foto */
function elegirEnTira(k) {
  turnoMarca++;
  fuenteForm = null;
  sel = Math.max(0, k);
  const item = formFotos[sel];
  [...$("tira").children].forEach((li, n) => li.classList.toggle("activa", n === sel));
  $("vista-previa").hidden = !item;
  $("marca").hidden = true;
  $("btn-poner-marca").hidden = true;
  $("btn-poner-marca").disabled = false;
  $("marca-ya").hidden = true;
  if (!item) return;
  $("vista-previa").src = item.listo ? item.listo.url : item.url;
  if (item.origen) {
    // nueva o sin publicar todavía: se puede cambiar la marca partiendo de la foto limpia
    ponerMarcaEnForm(item.marca || SIN_MARCA);
    const ap = item.listo ? item.listo.aplicada : item.aplicada;
    $("marca-info").textContent = ap ? `Quedó ${textoMarca(ap)}.` : "Va sin marca.";
    $("marca").hidden = false;
  } else if (item.datos && !/^https?:\/\//i.test(item.datos.src)) {
    if (item.datos.marca) $("marca-ya").hidden = false;
    else $("btn-poner-marca").hidden = false;
  }
}

function marcaDelForm() {
  const valor = nombre => (document.querySelector(`input[name="${nombre}"]:checked`) || {}).value;
  const pos = valor("marca-pos") || "auto";
  const manual = pos === "arriba" || pos === "abajo";
  return { pos, color: manual ? valor("marca-color") || "clara" : "auto" };
}

function ponerMarcaEnForm(marca) {
  for (const [nombre, valor] of [["marca-pos", marca.pos], ["marca-color", marca.color]]) {
    const radio = document.querySelector(`input[name="${nombre}"][value="${valor}"]`);
    if (radio) radio.checked = true;
  }
  $("marca-colores").hidden = !(marca.pos === "arriba" || marca.pos === "abajo");
}

/* Vuelve a armar la foto elegida con la marca elegida */
async function actualizarMarca(evento) {
  let marca = marcaDelForm();
  const manual = marca.pos === "arriba" || marca.pos === "abajo";
  $("marca-colores").hidden = !manual;
  const item = formFotos[sel];
  if (!item || !item.origen) return;
  const turno = ++turnoMarca;
  $("btn-guardar").disabled = true;
  $("marca-info").textContent = "Aplicando…";
  try {
    if (!fuenteForm) fuenteForm = await prepararFuente(item.origen);
    if (turno !== turnoMarca) return;
    // al pasar a Arriba/Abajo, arranca con el color que mejor se lee ahí
    if (manual && evento && evento.target && evento.target.name === "marca-pos") {
      const sugerido = fuenteForm.zonas ? resolverMarca(fuenteForm, { pos: marca.pos, color: "auto" }).color : "clara";
      ponerMarcaEnForm({ pos: marca.pos, color: sugerido });
      marca = marcaDelForm();
    }
    const listo = await renderizar(fuenteForm, marca);
    if (turno !== turnoMarca) return;
    item.listo = listo;
    item.marca = marca;
    $("vista-previa").src = listo.url;
    const mini = $("tira").children[sel];
    if (mini) mini.querySelector("img").src = listo.url;
    const automatico = listo.aplicada && marca.pos === "auto";
    $("marca-info").textContent = !listo.aplicada
      ? (marca.pos === "no" ? "La foto se publica sin marca." : "No se pudo cargar la marca de agua: va sin marca.")
      : `Quedó ${textoMarca(listo.aplicada)}${automatico ? " (lo eligió el panel según la foto)" : ""}.`;
  } catch {
    if (turno === turnoMarca) $("marca-info").textContent = "No se pudo aplicar la marca. Probá de nuevo.";
  } finally {
    if (turno === turnoMarca) $("btn-guardar").disabled = false;
  }
}

/* Elegir (o cambiar) la foto que está seleccionada en la tira */
async function alElegirArchivo() {
  const elegidos = [...$("archivo").files];
  const archivo = elegidos[0];
  $("archivo").value = "";
  if (!archivo) return;
  $("archivo-info").textContent = elegidos.length > 1 ? `Preparando 1 de ${elegidos.length}…` : "Preparando la foto…";
  $("btn-guardar").disabled = true;
  try {
    const listo = await procesarImagen(archivo, MARCA_AUTO);
    const item = { ruta: null, datos: null, origen: archivo, marca: MARCA_AUTO, aplicada: listo.aplicada, listo, url: listo.url };
    if (formFotos.length) formFotos[sel] = item; else formFotos.push(item);
    dibujarTira();
    elegirEnTira(sel);
    if (listo.aplicada) $("marca-info").textContent = `Quedó ${textoMarca(listo.aplicada)} (lo eligió el panel según la foto).`;
    const mb = (archivo.size / 1048576).toFixed(1);
    $("archivo-info").textContent = `Lista ✓ ${listo.ancho}×${listo.alto}px · ${mb} MB → ${Math.round(listo.peso / 1024)} KB`;
    if (!$("f-titulo").value) $("f-titulo").value = archivo.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
    // si eligió varias: la primera queda acá y las demás se suman al final (mismo animal)
    if (elegidos.length > 1) await sumarArchivos(elegidos.slice(1), 2, elegidos.length);
  } catch {
    $("archivo-info").textContent = "No se pudo leer esta foto. Probá con JPG o PNG.";
  } finally {
    $("btn-guardar").disabled = false;
  }
}

/* Suma fotos al final de la tira (con la marca automática) */
async function sumarArchivos(archivos, desde = 1, total = archivos.length) {
  const fallaron = [];
  for (const [n, archivo] of archivos.entries()) {
    $("archivo-info").textContent = `Preparando ${desde + n} de ${total}…`;
    try {
      const listo = await procesarImagen(archivo, MARCA_AUTO);
      formFotos.push({ ruta: null, datos: null, origen: archivo, marca: MARCA_AUTO, aplicada: listo.aplicada, listo, url: listo.url });
    } catch { fallaron.push(archivo.name); }
  }
  dibujarTira();
  elegirEnTira(sel);
  $("archivo-info").textContent = fallaron.length
    ? `No se pudieron leer: ${fallaron.join(", ")} (probá con JPG o PNG).`
    : `Listas ✓ ${formFotos.length} fotos. La primera es la portada.`;
}

/* "+ Más fotos de este animal": se suman al final, con la marca automática */
async function alAgregarExtras() {
  const archivos = [...$("extras-archivo").files];
  $("extras-archivo").value = "";
  if (!archivos.length) return;
  $("btn-guardar").disabled = true;
  const fallaron = [];
  for (const [n, archivo] of archivos.entries()) {
    $("archivo-info").textContent = `Preparando ${n + 1} de ${archivos.length}…`;
    try {
      const listo = await procesarImagen(archivo, MARCA_AUTO);
      formFotos.push({ ruta: null, datos: null, origen: archivo, marca: MARCA_AUTO, aplicada: listo.aplicada, listo, url: listo.url });
    } catch { fallaron.push(archivo.name); }
  }
  $("archivo-info").textContent = fallaron.length ? `No se pudieron leer: ${fallaron.join(", ")}` : "";
  dibujarTira();
  elegirEnTira(formFotos.length - 1);
  $("btn-guardar").disabled = false;
}

/* Foto ya publicada sin marca: la baja del sitio y le pone la marca */
async function ponerMarcaExistente() {
  const item = formFotos[sel];
  const btn = $("btn-poner-marca");
  btn.disabled = true;
  btn.textContent = "Cargando la foto…";
  try {
    const resp = await fetch("../" + item.ruta, { cache: "no-cache" });
    if (!resp.ok) throw new Error(resp.status);
    item.origen = await resp.blob();
    item.reemplaza = true;          // se guarda en la misma ruta: su link no cambia
    fuenteForm = null;
    ponerMarcaEnForm(MARCA_AUTO);
    $("marca").hidden = false;
    btn.hidden = true;
    await actualizarMarca();
  } catch {
    $("archivo-info").textContent = "No se pudo cargar la foto publicada. Si la acabás de subir, esperá 1-2 minutos y probá de nuevo.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Ponerle la marca de agua";
  }
}

/* Pasa las fotos del formulario a datos de fotos.json (y deja listas las imágenes a subir) */
function guardarFotos(titulo, numerarSeguido = false) {
  const publicadas = rutasPublicadas();
  const reservadas = [];
  let marcadas = 0;
  const lista = formFotos.map((item, k) => {
    if (!item.listo) return item.datos;       // sin cambios
    const publicada = item.ruta && publicadas.has(item.ruta);
    // misma ruta si se marca una foto ya publicada (su link no cambia) o si todavía no se publicó
    const ruta = item.ruta && (item.reemplaza || !publicada)
      ? item.ruta
      : rutaNueva(k === 0 || numerarSeguido ? titulo : `${titulo}-${k + 1}`, reservadas);   // seguido: -5, -6…
    reservadas.push(ruta);
    if (publicada && item.reemplaza && !item.listo.aplicada) {   // publicada + "Sin marca": queda como estaba
      imagenesNuevas.delete(ruta);
      vistasPrevias.delete(ruta);
      return item.datos;
    }
    if (publicada && item.reemplaza) marcadas++;
    imagenesNuevas.set(ruta, {
      base64: item.listo.base64, miniatura: item.listo.miniatura,
      origen: item.origen, marca: item.listo.marca, aplicada: item.listo.aplicada,
    });
    vistasPrevias.set(ruta, item.listo.url);
    const d = { src: ruta, ancho: item.listo.ancho, alto: item.listo.alto, color: item.listo.color };
    if (item.listo.aplicada) d.marca = `${item.listo.aplicada.pos}-${item.listo.aplicada.color}`;
    return d;
  });
  return { lista, marcadas };
}

function guardarFormulario(e) {
  e.preventDefault();
  const titulo = $("f-titulo").value.trim();
  const error = t => { $("form-error").textContent = t; $("form-error").hidden = false; };
  if (!formFotos.length) return error("Falta elegir la foto.");
  if (!titulo) return error("Falta el título.");

  const anterior = editando >= 0 ? fotos[editando] : {};
  const { lista, marcadas } = guardarFotos(titulo);
  const [portada, ...extras] = lista;
  const datos = {
    ...datosFoto(portada),
    titulo,
    especie: $("f-especie").value.trim(),
    categoria: $("f-categoria").value,
    lugar: $("f-lugar").value.trim(),
    fecha: $("f-fecha").value.trim(),
    descripcion: $("f-descripcion").value.trim(),
  };
  if (extras.length) datos.extras = extras.map(datosFoto);
  // El link de una publicación ya publicada no cambia aunque se cambie la portada
  if (editando >= 0 && (anterior.id || esPublicada(anterior.src))) {
    const id = idDe(anterior);
    if (id !== idDe(datos)) datos.id = id;
  }

  const soloMarca = editando >= 0 && marcadas > 0 && JSON.stringify({ ...anterior, extras: undefined, src: undefined, marca: undefined, ancho: undefined, alto: undefined, color: undefined })
    === JSON.stringify({ ...datos, extras: undefined, src: undefined, marca: undefined, ancho: undefined, alto: undefined, color: undefined });
  if (editando >= 0) {
    fotos[editando] = datos;
    cambios.push(soloMarca ? `Poner marca de agua a "${titulo}"` : `Editar "${titulo}"`);
  } else {
    fotos.unshift(datos);   // las nuevas aparecen primero en la galería
    cambios.push(extras.length ? `Agregar "${titulo}" (${lista.length} fotos)` : `Agregar foto "${titulo}"`);
  }

  $("dialogo").close();
  render();
}

/* Unir esta publicación con otra: sus fotos pasan al final de la otra */
/* Agregando: las fotos elegidas se suman a una publicación que ya existe */
function sumarAExistente() {
  const otra = fotos[Number($("unir-destino").value)];
  if (!otra) return;
  if (!formFotos.length) {
    $("form-error").textContent = "Primero elegí las fotos.";
    $("form-error").hidden = false;
    return;
  }
  const n = formFotos.length;
  if (!confirm(`¿Sumar ${n === 1 ? "esta foto" : `estas ${n} fotos`} a "${otra.titulo || "esa publicación"}"? Quedan al final, después de sus fotos actuales (el título y el texto que escribiste acá no se usan).`)) return;
  const { lista } = guardarFotos(otra.titulo || "foto", true);
  otra.extras = [...(otra.extras || []), ...lista.map(datosFoto)];
  cambios.push(`Sumar ${n === 1 ? "1 foto" : `${n} fotos`} a "${otra.titulo || "foto"}"`);
  $("dialogo").close();
  render();
  aviso(`Listo: ${n === 1 ? "la foto quedó" : `las ${n} fotos quedaron`} en "${otra.titulo || "la publicación"}". Tocá Publicar para que se vean.`);
}

function unirConOtra() {
  if (editando < 0) { sumarAExistente(); return; }
  const destino = Number($("unir-destino").value);
  const origen = fotos[editando];
  if (!origen || !fotos[destino]) return;
  const otra = fotos[destino];
  if (!confirm(`¿Pasar las ${fotosDe(origen).length} foto(s) de "${origen.titulo || "esta publicación"}" a "${otra.titulo || "la otra"}"? Esta publicación se elimina (el texto que queda es el de "${otra.titulo || "la otra"}").`)) return;
  otra.extras = [...(otra.extras || []), ...fotosDe(origen).map(datosFoto)];
  fotos.splice(editando, 1);
  cambios.push(`Unir "${origen.titulo || "foto"}" con "${otra.titulo || "foto"}"`);
  $("dialogo").close();
  render();
}

/* ---------- Reordenar arrastrando (SortableJS) ---------- */
let ordenable = null;
if (window.Sortable) {
  ordenable = Sortable.create($("lista"), {
    handle: ".item__asa",
    animation: 150,
    ghostClass: "item--fantasma",
    chosenClass: "item--arrastrando",
    scroll: true,
    bubbleScroll: true,
    onEnd: ({ oldIndex, newIndex }) => {
      if (oldIndex === newIndex) return;
      const [foto] = fotos.splice(oldIndex, 1);
      fotos.splice(newIndex, 0, foto);
      cambios.push(`Reordenar "${foto.titulo || "foto"}"`);
      render();
    },
  });
}

/* ---------- Agregar varias fotos de una vez ---------- */
// Nombres automáticos de cámaras y celulares: no sirven como título
const NOMBRES_AUTOMATICOS = /^(img|dsc|dscn|dscf|dcim|pxl|mvimg|photo|image|imagen|foto|captura|screenshot|whatsapp|wa|edit|edited|copia|copy|final)$/i;

function tituloDesdeArchivo(nombre) {
  const palabras = nombre.replace(/\.[^.]+$/, "").split(/[-_\s.]+/)
    .filter(p => p && !/\d/.test(p) && !NOMBRES_AUTOMATICOS.test(p));
  const t = palabras.join(" ");
  return /[a-záéíóúñ]{3,}/i.test(t) ? t.charAt(0).toUpperCase() + t.slice(1) : "";  // "IMG_1234" → sin título
}

async function agregarVarias() {
  const elegidos = [...$("archivos-varios").files];
  $("archivos-varios").value = "";
  if (!elegidos.length) return;
  // ¿Es un carrusel (un solo posteo) o son fotos de animales distintos?
  const mismoAnimal = elegidos.length > 1 && confirm(
    `¿Las ${elegidos.length} fotos son del mismo animal (una sola publicación, como un carrusel de Instagram)?\n\n` +
    "Aceptar: van juntas, en el orden en que las elegiste (la primera es la portada).\nCancelar: cada foto va por separado.");
  const nuevas = [], fallaron = [];
  for (const [n, archivo] of elegidos.entries()) {
    aviso(`Preparando ${n + 1} de ${elegidos.length}…`, false, true);
    try {
      const imagen = await procesarImagen(archivo, MARCA_AUTO);
      const titulo = tituloDesdeArchivo(archivo.name);
      const ruta = rutaNueva(titulo || archivo.name.replace(/\.[^.]+$/, ""), nuevas.map(f => f.src));
      imagenesNuevas.set(ruta, { base64: imagen.base64, miniatura: imagen.miniatura,
                                 origen: archivo, marca: imagen.marca, aplicada: imagen.aplicada });
      vistasPrevias.set(ruta, imagen.url);
      const nueva = { src: ruta, titulo, especie: "", categoria: "Aves", lugar: "", fecha: "", descripcion: "",
                      ancho: imagen.ancho, alto: imagen.alto, color: imagen.color };
      if (imagen.aplicada) nueva.marca = `${imagen.aplicada.pos}-${imagen.aplicada.color}`;
      nuevas.push(nueva);
    } catch {
      fallaron.push(archivo.name);
    }
  }
  if (mismoAnimal && nuevas.length > 1) {
    const [portada, ...resto] = nuevas;
    portada.extras = resto.map(datosFoto);
    nuevas.length = 1;
    cambios.push(`Agregar "${portada.titulo || "foto"}" (${resto.length + 1} fotos)`);
  } else {
    nuevas.forEach(f => cambios.push(`Agregar foto "${f.titulo || f.src.split("/").pop()}"`));
  }
  fotos.unshift(...nuevas);   // quedan primeras, en el orden en que se eligieron
  render();
  if (mismoAnimal && nuevas.length === 1) {
    aviso(`Se agregó una publicación con ${fotosDe(nuevas[0]).length} fotos. Completá sus datos con "Editar" y después tocá Publicar.`, fallaron.length > 0);
    return;
  }
  aviso(fallaron.length
    ? `Se agregaron ${nuevas.length}. No se pudieron leer: ${fallaron.join(", ")} (probá con JPG o PNG).`
    : `Se agregaron ${nuevas.length} fotos, con la marca de agua. Completá sus datos con "Editar" (ahí podés cambiar la marca) y después tocá Publicar.`, fallaron.length > 0);
}

/* ---------- Editor de "Sobre Milagros" ---------- */
let perfilElegido = null;     // foto nueva elegida en el editor (procesada)

function renderSobre() {
  $("sobre-miniatura").src = urlMiniatura(sitio.sobre.foto);
  $("sobre-miniatura").onerror = function () { this.onerror = null; this.src = "../" + rutaRepo(sitio.sobre.foto); };
  const texto = (sitio.sobre.texto || "").trim();
  $("sobre-resumen").textContent = texto ? texto.split(/\n/)[0] : "(usa el texto original del sitio)";
}

function abrirSobre() {
  perfilElegido = null;
  $("perfil-archivo").value = "";
  $("perfil-info").textContent = "";
  $("perfil-previa").src = vistasPrevias.get(rutaRepo(sitio.sobre.foto)) || "../" + rutaRepo(sitio.sobre.foto);
  $("perfil-texto").value = sitio.sobre.texto || "";
  $("dialogo-sobre").showModal();
}

async function alElegirPerfil() {
  const archivo = $("perfil-archivo").files[0];
  if (!archivo) return;
  $("perfil-info").textContent = "Preparando la foto…";
  $("btn-guardar-sobre").disabled = true;
  try {
    perfilElegido = await procesarImagen(archivo, SIN_MARCA, 1200);   // en el sitio se ve chica: no hace falta más
    $("perfil-previa").src = perfilElegido.url;
    $("perfil-info").textContent = `Lista ✓ ${perfilElegido.ancho}×${perfilElegido.alto}px · ${Math.round(perfilElegido.peso / 1024)} KB`;
  } catch {
    perfilElegido = null;
    $("perfil-info").textContent = "No se pudo leer esta foto. Probá con JPG o PNG.";
  } finally {
    $("btn-guardar-sobre").disabled = false;
  }
}

function guardarSobre(e) {
  e.preventDefault();
  const texto = $("perfil-texto").value.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  const nuevo = structuredClone(sitio);
  nuevo.sobre.texto = texto;
  if (perfilElegido) {
    // nombre nuevo cada vez: así nadie ve la foto vieja guardada en caché
    const ruta = `${CONFIG.carpetaImagenes}/perfil-${Date.now().toString(36)}.jpg`;
    imagenesNuevas.set(ruta, { base64: perfilElegido.base64, miniatura: null });
    vistasPrevias.set(ruta, perfilElegido.url);
    nuevo.sobre.foto = ruta;
  }
  if (JSON.stringify(nuevo) !== JSON.stringify(sitio)) {
    sitio = nuevo;
    cambios.push(perfilElegido ? 'Actualizar "Sobre Milagros" (foto y texto)' : 'Actualizar texto de "Sobre Milagros"');
  }
  $("dialogo-sobre").close();
  render();
}

/* ---------- Tienda ----------
   El precio y qué fotos se venden van en tienda.json (se publican como todo lo
   demás). Las fotos ORIGINALES no pasan por GitHub, que es público: van directo
   al depósito privado del servidor de la tienda (ver TIENDA.md). */
const PESO_MAXIMO = 25 * 1024 * 1024;
const claveVenta = src => rutaRepo(src).split("/").pop().replace(/\.[^.]+$/, "");
const pesos = n => "$ " + Number(n).toLocaleString("es-AR", { maximumFractionDigits: 0 });

async function servidorTienda(ruta, opciones = {}) {
  const r = await fetch(tienda.servidor + ruta, { ...opciones, headers: { ...opciones.headers, Authorization: "Bearer " + token }, cache: "no-store" });
  const datos = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(datos.error || `El servidor respondió ${r.status}`), { detalle: datos.error });
  return datos;
}

const ventaPosible = () => fotos.flatMap(f => fotosDe(f).map((x, i) => ({ src: x.src, ancho: x.ancho, alto: x.alto, clave: claveVenta(x.src), nombre: (f.titulo || "(sin título)") + (i ? ` · foto ${i + 1}` : "") })));
const estaEnVenta = clave => Object.hasOwn(tienda.fotos, clave);

function renderTienda() {
  const n = ventaPosible().filter(f => estaEnVenta(f.clave)).length;
  $("tienda-resumen").textContent = !tienda.activa ? "Cerrada: no se ve en el sitio"
    : `${n} ${n === 1 ? "foto" : "fotos"} a la venta · ${pesos(tienda.precio)} cada una` + (tienda.servidor ? "" : " · todavía no cobra");
}

function abrirTienda() {
  $("t-activa").checked = tienda.activa;
  $("t-precio").value = tienda.precio || "";
  $("t-buscar").value = "";
  $("t-error").hidden = true;
  $("t-sin-servidor").hidden = !!tienda.servidor;
  renderFotosTienda();
  $("t-ventas-caja").hidden = !tienda.servidor;
  $("dialogo-tienda").showModal();
  if (tienda.servidor) cargarVentas();
}

function renderFotosTienda() {
  const busqueda = sinAcentos($("t-buscar").value.trim());
  const lista = ventaPosible().filter(f => !busqueda || sinAcentos(f.nombre).includes(busqueda))
    .sort((a, b) => estaEnVenta(b.clave) - estaEnVenta(a.clave));     // primero las que ya se venden
  $("t-fotos").replaceChildren(...lista.map(f => {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.src = urlMiniatura(f.src);
    img.alt = "";
    img.loading = "lazy";
    const texto = document.createElement("div");
    const nombre = document.createElement("div");
    nombre.textContent = f.nombre;
    const estado = document.createElement("small");
    const venta = tienda.fotos[f.clave];
    estado.textContent = !venta ? "" : "A la venta" + (venta.ancho ? ` · ${venta.ancho} × ${venta.alto} px` : "");
    texto.append(nombre, estado);
    li.append(img, texto);
    if (venta) {
      const quitar = document.createElement("button");
      quitar.type = "button";
      quitar.className = "btn btn--suave";
      quitar.textContent = "Quitar";
      quitar.addEventListener("click", () => {
        delete tienda.fotos[f.clave];
        cambios.push(`Quitar de la venta "${f.nombre}"`);
        renderFotosTienda();
        render();
      });
      li.append(quitar);
    } else if (tienda.servidor && esPublicada(f.src)) {
      const poner = document.createElement("label");
      poner.className = "btn btn--suave";
      poner.textContent = "Vender";
      const archivo = document.createElement("input");
      archivo.type = "file";
      archivo.accept = "image/jpeg,image/png,image/tiff";
      archivo.hidden = true;
      archivo.addEventListener("change", () => { if (archivo.files[0]) subirOriginal(f, archivo.files[0], estado, poner); });
      poner.append(archivo);
      li.append(poner);
    }
    return li;
  }));
}

async function subirOriginal(f, archivo, estado, boton) {
  if (archivo.size > PESO_MAXIMO) { estado.textContent = "Pesa más de 25 MB: exportala en JPG con un poco menos de calidad."; return; }
  let medida = {};
  try {
    const img = await cargarImagen(archivo);
    medida = { ancho: img.naturalWidth, alto: img.naturalHeight };
    // La copia del sitio mide 2000 px: si lo que se sube no es más grande, probablemente no sea el original
    if (Math.max(medida.ancho, medida.alto) <= CONFIG.maxLado
      && !confirm(`Esta foto mide ${medida.ancho} × ${medida.alto} px, casi lo mismo que la del sitio. ¿Seguro que es la original?`)) return;
    const distinta = f.ancho && f.alto && Math.abs((medida.ancho / medida.alto) / (f.ancho / f.alto) - 1) > 0.03;
    if (distinta && !confirm(`La forma no coincide con la foto del sitio ("${f.nombre}"). ¿Seguro que es la misma foto?`)) return;
  } catch { /* TIFF: el navegador no lo puede mostrar, pero se puede vender igual */ }
  boton.hidden = true;
  estado.textContent = "Subiendo la original…";
  try {
    await servidorTienda("/original/" + encodeURIComponent(f.clave), { method: "PUT", headers: { "Content-Type": archivo.type }, body: archivo });
    tienda.fotos[f.clave] = medida;
    cambios.push(`Poner a la venta "${f.nombre}"`);
    render();
    renderFotosTienda();
  } catch (err) {
    boton.hidden = false;
    estado.textContent = err.detalle || "No se pudo subir. Revisá internet y probá de nuevo.";
  }
}

async function cargarVentas() {
  const lista = $("t-ventas");
  const mensaje = t => { const li = document.createElement("li"); li.textContent = t; lista.replaceChildren(li); };
  mensaje("Buscando…");
  try {
    const { ventas } = await servidorTienda("/ventas");
    if (!ventas.length) return mensaje("Todavía no hay ventas.");
    lista.replaceChildren(...ventas.map(v => {
      const li = document.createElement("li");
      const texto = document.createElement("div");
      const quien = document.createElement("div");
      quien.textContent = v.email;
      const detalle = document.createElement("small");
      detalle.textContent = [new Date(v.pagado).toLocaleDateString("es-AR"), `${v.n} ${v.n === 1 ? "foto" : "fotos"}`, pesos(v.total), v.estado === "devuelta" && "devuelta"].filter(Boolean).join(" · ");
      texto.append(quien, detalle);
      li.append(texto);
      if (v.estado === "pagada") {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn--suave";
        b.textContent = "Renovar y copiar link";
        b.addEventListener("click", async () => {
          b.disabled = true;
          try {
            await servidorTienda(`/ventas/${v.clave}/renovar`, { method: "POST" });
            const link = new URL("../compra/?p=" + v.clave, location.href).href;
            try { await navigator.clipboard.writeText(link); b.textContent = "Copiado ✓"; } catch { prompt("Copiá este link:", link); }
          } catch (err) { detalle.textContent = err.detalle || "No se pudo renovar. Probá de nuevo."; }
          b.disabled = false;
        });
        li.append(b);
      }
      return li;
    }));
  } catch (err) { mensaje(err.detalle || "No se pudieron cargar las ventas."); }
}

function guardarTienda(e) {
  e.preventDefault();
  const precio = Math.round(Number($("t-precio").value)), activa = $("t-activa").checked;
  if (activa && !(precio > 0)) { $("t-error").textContent = "Falta el precio."; $("t-error").hidden = false; return; }
  if (precio !== tienda.precio) { tienda.precio = precio; cambios.push(`Precio de las fotos: ${pesos(precio)}`); }
  if (activa !== tienda.activa) { tienda.activa = activa; cambios.push(activa ? "Abrir la tienda" : "Cerrar la tienda"); }
  $("dialogo-tienda").close();
  render();
}

/* ---------- Login / sesión ---------- */
function mostrar(vista) {
  $("vista-login").hidden = vista !== "login";
  $("vista-panel").hidden = vista !== "panel";
}

function mensajeError(err) {
  if (err.status === 401) return "La llave no es válida o venció. Pedile una nueva a Pablo.";
  if (err.status === 403 || err.status === 404) return "La llave no tiene permiso sobre el repositorio.";
  if (err.conflicto) return "Hubo cambios desde otro dispositivo. Recargá la página y volvé a hacer tus cambios.";
  if (err instanceof TypeError) return "Sin conexión. Revisá internet y probá de nuevo.";
  return "Algo salió mal: " + (err.detalle || err.message);
}

async function entrar(t, recordar) {
  token = t;
  try {
    await cargar();
    try { recordar ? localStorage.setItem(CLAVE_TOKEN, t) : localStorage.removeItem(CLAVE_TOKEN); } catch {}
    mostrar("panel");
  } catch (err) {
    token = "";
    try { localStorage.removeItem(CLAVE_TOKEN); } catch {}
    mostrar("login");
    $("login-error").textContent = mensajeError(err);
    $("login-error").hidden = false;
  }
}

/* ---------- Eventos ---------- */
$("f-categoria").innerHTML = CATEGORIAS.map(c => `<option>${c}</option>`).join("");

$("form-login").addEventListener("submit", e => {
  e.preventDefault();
  $("login-error").hidden = true;
  entrar($("token").value.trim(), $("recordar").checked);
});

$("btn-salir").addEventListener("click", () => {
  if (cambios.length && !confirm("Tenés cambios sin publicar. ¿Salir igual?")) return;
  try { localStorage.removeItem(CLAVE_TOKEN); } catch {}
  location.reload();
});

$("btn-agregar").addEventListener("click", () => abrirFormulario());
$("archivos-varios").addEventListener("change", agregarVarias);
$("buscar").addEventListener("input", render);
$("btn-editar-sobre").addEventListener("click", abrirSobre);
$("btn-editar-tienda").addEventListener("click", abrirTienda);
$("t-buscar").addEventListener("input", renderFotosTienda);
$("t-buscar").addEventListener("keydown", e => { if (e.key === "Enter") e.preventDefault(); });
$("form-tienda").addEventListener("submit", guardarTienda);
$("btn-cancelar-tienda").addEventListener("click", () => $("dialogo-tienda").close());
$("btn-cancelar-sobre").addEventListener("click", () => $("dialogo-sobre").close());
$("perfil-archivo").addEventListener("change", alElegirPerfil);
$("form-sobre").addEventListener("submit", guardarSobre);
$("btn-cancelar").addEventListener("click", () => $("dialogo").close());
$("archivo").addEventListener("change", alElegirArchivo);
$("btn-poner-marca").addEventListener("click", ponerMarcaExistente);
$("extras-archivo").addEventListener("change", alAgregarExtras);
$("btn-unir").addEventListener("click", unirConOtra);
document.querySelectorAll('input[name="marca-pos"], input[name="marca-color"]')
  .forEach(r => r.addEventListener("change", actualizarMarca));
$("form-foto").addEventListener("submit", guardarFormulario);

$("btn-descartar").addEventListener("click", () => {
  if (!confirm("¿Descartar todos los cambios sin publicar?")) return;
  fotos = structuredClone(fotosPublicadas);
  sitio = structuredClone(sitioPublicado);
  tienda = structuredClone(tiendaPublicada);
  imagenesNuevas.clear();
  vistasPrevias.clear();   // si no, las fotos marcadas sin publicar se seguirían viendo con marca
  cambios = [];
  render();
});

$("btn-publicar").addEventListener("click", async () => {
  const btn = $("btn-publicar");
  btn.disabled = true;
  btn.textContent = "Publicando…";
  try {
    await publicar((n, total) => {
      btn.textContent = `Subiendo ${n} de ${total}…`;
      if (total > 10) aviso(`Subiendo fotos: ${n} de ${total}. No cierres esta página.`, false, true);
    });
    if (lugaresSinMapa.length) aviso(`¡Publicado! Pero no encontré en el mapa: ${lugaresSinMapa.join(" · ")}. Probá escribir el lugar como "Localidad, Provincia, País".`, true, true);
    else aviso("¡Publicado! 🎉 En 1-2 minutos se ve en la web.");
  } catch (err) {
    aviso(mensajeError(err), true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Publicar";
  }
});

window.addEventListener("beforeunload", e => {
  if (cambios.length) { e.preventDefault(); e.returnValue = ""; }
});

/* ---------- Inicio ---------- */
let guardado = null;
try { guardado = localStorage.getItem(CLAVE_TOKEN); } catch {}
if (guardado) entrar(guardado, true);
else mostrar("login");
