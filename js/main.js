/* =====================================================================
   WildMilu · LÓGICA DEL SITIO
   ---------------------------------------------------------------------
   Las fotos viven en  fotos.json  y el texto de "Sobre Milagros" en
   sitio.json (los dos los edita el panel /admin). Este archivo los lee
   y arma la galería, los filtros y el visor.
   No hace falta tocarlo para agregar fotos.
   ===================================================================== */

const galeria   = document.getElementById("galeria");
const filtrosEl = document.getElementById("filtros");

// Orden fijo de los filtros (solo se muestran las clases que tienen fotos)
const CLASES = ["Aves", "Mamíferos", "Reptiles", "Anfibios", "Peces", "Invertebrados"];

let FOTOS = [];
let fotosVisibles = [];

/* ---------------------------------------------------------------------
   Rutas de imágenes
   --------------------------------------------------------------------- */
// Tolera "images/x.jpg", "/images/x.jpg" o una URL completa. Las rutas quedan
// relativas para que el sitio funcione en un dominio propio o en una subcarpeta.
function normalizarRuta(src) {
  if (!src) return "";
  const s = String(src).trim();
  if (/^https?:\/\//i.test(s)) return s;   // URL completa: se deja igual
  return s.replace(/^\/+/, "");             // "/images/x.jpg" → "images/x.jpg"
}

// Miniatura liviana para la grilla: images/x.jpg → images/thumbs/x.jpg
// (el panel la genera al subir cada foto; si falta, se usa la grande)
function rutaMiniatura(src) {
  const ruta = normalizarRuta(src);
  return ruta.startsWith("images/") ? ruta.replace("images/", "images/thumbs/") : ruta;
}

/* Versiones livianas (WebP) que arma la publicación: images/v/<nombre>-<ancho>.webp.
   "foto.v" dice qué anchos existen; se pide la más chica que alcance para la
   pantalla. Si no hay (o falla), se usa el JPG de siempre. */
const PIXELES = window.devicePixelRatio || 1;
function variante(foto, anchoEnPantalla, maxDensidad = 3) {
  const vs = foto && Array.isArray(foto.v) ? foto.v : null;
  if (!vs || !vs.length || /^https?:/i.test(foto.src)) return null;
  const necesario = anchoEnPantalla * Math.min(PIXELES, maxDensidad);
  const w = vs.find(x => x >= necesario) || vs[vs.length - 1];
  return "images/v/" + normalizarRuta(foto.src).split("/").pop().replace(/\.[^.]+$/, "") + "-" + w + ".webp";
}
// Para la galería (ancho de una columna; con 2× alcanza y pesa mucho menos)
function miniDe(foto) {
  const col = window.innerWidth / (window.innerWidth <= 560 ? 1 : window.innerWidth <= 900 ? 2 : 3);
  return variante(foto, col, 2) || rutaMiniatura(foto.src);
}
// Para el visor (el ancho máximo que puede ocupar la foto)
function grandeDe(foto) {
  return variante(foto, Math.min(window.innerWidth, 1000)) || normalizarRuta(foto.src);
}
// Para ampliar con zoom: la más grande
const maximaDe = foto => variante(foto, 99999) || normalizarRuta(foto.src);

/* Nombres científicos SIEMPRE en cursiva: en las descripciones se pone en
   cursiva la especie de la publicación y cualquier "(Género especie)" entre
   paréntesis. Los que ya vienen en cursiva de Instagram (𝘎𝘦𝘯𝘶𝘴) quedan igual. */
const NO_SON_GENERO = new Set("en la el los las un una unos unas por para con sin de del que se es muy como al lo su sus mi me te si no ya hay pero mas más ver foto fotos esta este ese esa eso estos estas segun según cuando donde dónde tambien también aunque".split(" "));
function textoConCursivas(el, texto, especie) {
  el.replaceChildren();
  if (!texto) return;
  const partes = [];
  const esp = (especie || "").trim();
  const escapar = t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patrones = [String.raw`\(([A-Z][a-zë]{2,}(?: [a-zë]{3,}){1,2})\)`];
  if (/^[A-Z][a-zë]+ [a-zë]+/.test(esp)) patrones.unshift(escapar(esp));
  const re = new RegExp(patrones.join("|"), "g");
  let ultimo = 0, m;
  while ((m = re.exec(texto))) {
    const nombre = m[1] || m[0];
    const palabras = nombre.split(" ");
    if (m[1] && (NO_SON_GENERO.has(palabras[0].toLowerCase()) || palabras.slice(1).some(w => NO_SON_GENERO.has(w)))) continue;
    const inicio = m.index + (m[1] ? 1 : 0);
    partes.push(document.createTextNode(texto.slice(ultimo, inicio)));
    const em = document.createElement("em");
    em.textContent = nombre;
    partes.push(em);
    ultimo = inicio + nombre.length;
  }
  partes.push(document.createTextNode(texto.slice(ultimo)));
  el.append(...partes);
}

// Identificador de cada foto para su link propio: images/benteveo.jpg → "benteveo"
function idFoto(foto) {
  if (foto.id) return String(foto.id);   // fijo: el link no cambia aunque se cambie la portada
  return normalizarRuta(foto.src).split("/").pop().replace(/\.[^.]+$/, "");
}

// Cada entrada de fotos.json es una "ficha" (un posteo): la foto principal
// (portada) más, opcionalmente, otras fotos del mismo animal en "extras".
function fotosDe(ficha) {
  if (!ficha) return [];
  return [ficha, ...(Array.isArray(ficha.extras) ? ficha.extras : [])].filter(f => f && f.src);
}

/* ---------- 0. Cargar los datos ---------- */
const sinCache = "?" + Date.now();   // evita leer una versión vieja

const fotosListas = fetch("fotos.json" + sinCache)   // la usa también js/tienda.js
  .then(r => r.json())
  .then(data => {
    FOTOS = (data.fotos || []).filter(f => f && f.src);  // ignora entradas vacías
    fotosVisibles = [...FOTOS];
    construirFiltros();
    renderizar();
    abrirDesdeLink();   // si entraron con un link a una foto puntual
    armarEspecies();
    sitioListo.then(armarMapa);
  })
  .catch(err => {
    console.error("No se pudo cargar fotos.json:", err);
    galeria.innerHTML =
      "<p style='text-align:center;color:#8a8578'>No se pudieron cargar las fotos. " +
      "Si estás abriendo el sitio localmente, usá un servidor (ver README).</p>";
  });

// "Sobre Milagros": si sitio.json no está, queda el texto que trae index.html
const sitioListo = fetch("sitio.json" + sinCache)
  .then(r => (r.ok ? r.json() : null))
  .catch(() => null);
sitioListo
  .then(sitio => {
    const sobre = sitio && sitio.sobre;
    const img = document.getElementById("sobre-foto");
    if (!sobre) { img.src = "images/Perfil.jpeg"; return; }
    if (sobre.foto) {
      const ancho = Math.min(window.innerWidth, 480);                  // en pantalla nunca es más ancha
      img.src = variante({ src: sobre.foto, v: sobre.v }, ancho, 2) || normalizarRuta(sobre.foto);
      img.onerror = () => { img.onerror = null; img.src = normalizarRuta(sobre.foto); };
    } else img.src = "images/Perfil.jpeg";
    if (sobre.texto) {
      const cont = document.getElementById("sobre-parrafos");
      cont.replaceChildren(...sobre.texto.split(/\n\s*\n/).map(t => t.trim()).filter(Boolean).map(t => {
        const p = document.createElement("p");
        p.textContent = t;
        return p;
      }));
    }
  })
  .catch(() => { const img = document.getElementById("sobre-foto"); if (!img.src) img.src = "images/Perfil.jpeg"; });

/* ---------- 1. Filtros ---------- */
function construirFiltros() {
  filtrosEl.innerHTML = "";
  const presentes = new Set(FOTOS.map(f => f.categoria).filter(Boolean));
  const categorias = ["Todas",
    ...CLASES.filter(c => presentes.has(c)),
    ...[...presentes].filter(c => !CLASES.includes(c))];   // por si aparece alguna otra
  categorias.forEach((cat, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "filtro" + (i === 0 ? " activo" : "");
    const cantidad = cat === "Todas" ? FOTOS.length : FOTOS.filter(f => f.categoria === cat).length;
    const nombre = document.createElement("span");
    nombre.textContent = cat;
    const numero = document.createElement("span");
    numero.className = "filtro__n";
    numero.textContent = cantidad;
    const oculto = document.createElement("span");      // lo lee el lector de voz: "Aves 48 fotos"
    oculto.className = "solo-lector";
    oculto.textContent = cantidad === 1 ? " foto" : " fotos";
    btn.append(nombre, numero, oculto);
    btn.setAttribute("aria-pressed", i === 0);
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filtro").forEach(b => {
        b.classList.remove("activo");
        b.setAttribute("aria-pressed", false);
      });
      btn.classList.add("activo");
      btn.setAttribute("aria-pressed", true);
      filtrar(cat);
    });
    filtrosEl.appendChild(btn);
  });
}

let filtrando = null;
function filtrar(cat) {
  fotosVisibles = cat === "Todas" ? [...FOTOS] : FOTOS.filter(f => f.categoria === cat);
  if (sinMovimiento.matches) { renderizar(); return; }
  // la galería se desvanece, cambia y vuelve a aparecer
  clearTimeout(filtrando);
  galeria.classList.add("cambiando");
  filtrando = setTimeout(() => {
    renderizar();
    requestAnimationFrame(() => galeria.classList.remove("cambiando"));
  }, 180);
}

/* ---------- 2. Galería ---------- */
/* Grilla tipo "masonry" ordenada de izquierda a derecha: cada foto va a la
   columna más corta. Como fotos.json trae el ancho y alto de cada foto, el
   lugar queda reservado desde el principio y nada salta mientras carga. */
function cantidadColumnas() {
  if (window.innerWidth <= 560) return 1;
  if (window.innerWidth <= 900) return 2;
  return 3;
}

function proporcion(foto) {               // alto / ancho
  return foto.ancho && foto.alto ? foto.alto / foto.ancho : 0.75;
}

function crearTarjeta(foto, indice) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "card";
  card.dataset.id = idFoto(foto);
  if (foto.color) card.style.backgroundColor = foto.color;   // color de la foto mientras carga
  const cantidad = fotosDe(foto).length;

  const img = document.createElement("img");
  img.src = miniDe(foto);
  img.alt = "";                           // el nombre ya lo dice la tarjeta
  img.loading = indice < 6 ? "eager" : "lazy";
  img.decoding = "async";
  if (foto.ancho && foto.alto) { img.width = foto.ancho; img.height = foto.alto; }
  img.style.aspectRatio = `1 / ${proporcion(foto)}`;
  // aparece con un fundido suave cuando termina de cargar
  img.addEventListener("load", () => img.classList.add("lista"), { once: true });

  // Si falta la miniatura se usa la foto grande; si tampoco está
  // (ruta mal escrita, archivo borrado) se oculta la tarjeta.
  img.addEventListener("error", () => {
    const mini = rutaMiniatura(foto.src), grande = normalizarRuta(foto.src);
    if (/\.webp$/.test(img.src)) { img.src = mini; return; }     // sin versión WebP: la miniatura JPG
    if (!img.src.endsWith(grande)) { img.src = grande; return; }
    console.warn("No se encontró la imagen:", grande);
    card.hidden = true;
  });

  const info = document.createElement("span");
  info.className = "card__info";
  const titulo = document.createElement("span");
  titulo.className = "card__titulo";
  titulo.textContent = foto.titulo || "";
  const especie = document.createElement("span");
  especie.className = "card__especie";
  especie.textContent = foto.especie || "";
  info.append(titulo, especie);
  if (cantidad > 1) {                                   // lo lee el lector de voz
    const oculto = document.createElement("span");
    oculto.className = "solo-lector";
    oculto.textContent = ` (${cantidad} fotos)`;
    info.append(oculto);
  }

  card.append(img, info);
  if (cantidad > 1) {   // como en Instagram: un iconito avisa que hay más fotos
    const varias = document.createElement("span");
    varias.className = "card__varias";
    varias.setAttribute("aria-hidden", "true");
    varias.innerHTML = '<svg viewBox="0 0 24 24"><rect x="7" y="3" width="14" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 8v10.5A2.5 2.5 0 0 0 5.5 21H16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    varias.append(String(cantidad));
    card.appendChild(varias);
  }
  card.addEventListener("click", () => abrirLightbox(indice));
  if (img.complete && img.naturalWidth) img.classList.add("lista");   // ya estaba en caché
  return card;
}

let columnasActuales = 0;
function renderizar() {
  const n = cantidadColumnas();
  columnasActuales = n;
  const columnas = Array.from({ length: n }, () => {
    const col = document.createElement("div");
    col.className = "galeria__col";
    return col;
  });
  const altura = new Array(n).fill(0);
  (conjunto ? conjunto.antes : fotosVisibles).forEach((foto, i) => {
    let c = 0;                            // columna más corta (a igual altura, la de la izquierda)
    for (let k = 1; k < n; k++) if (altura[k] < altura[c] - 0.01) c = k;
    columnas[c].appendChild(crearTarjeta(foto, i));
    altura[c] += proporcion(foto) + 0.08;  // + el espacio entre tarjetas
  });
  galeria.replaceChildren(...columnas);
}

// Al girar el celular o cambiar el tamaño de la ventana, reacomodar si cambia la cantidad de columnas
let esperaResize;
window.addEventListener("resize", () => {
  clearTimeout(esperaResize);
  esperaResize = setTimeout(() => { if (cantidadColumnas() !== columnasActuales) renderizar(); }, 150);
});

/* ---------- 3. Visor (lightbox) ---------- */
const lightbox    = document.getElementById("lightbox");
const lbImg       = document.getElementById("lb-img");
const lbTitulo    = document.getElementById("lb-titulo");
const lbEspecie   = document.getElementById("lb-especie");
const lbDetalle   = document.getElementById("lb-detalle");
const lbContador  = document.getElementById("lb-contador");
const lbCerrar    = document.getElementById("lb-cerrar");
const lbCompartir = document.getElementById("lb-compartir");
const lbContenido = document.querySelector(".lightbox__contenido");
const lbMeta      = document.querySelector(".lightbox__meta");
const lbVecina    = document.getElementById("lb-vecina");
const lbPuntos    = document.getElementById("lb-puntos");
const lbLugar     = document.getElementById("lb-lugar");
const lbMas       = document.getElementById("lb-mas");

/* Cómo se recorren las fotos del mismo animal: en una cinta vertical
   (↑ la siguiente, ↓ la anterior y, en la primera, cierra; ↔ cambia de animal).
   El código también tiene un modo "horizontal" (carrusel tipo Instagram) por si
   algún día se quiere volver: basta con cambiar esta constante. */
const MODO_CARRUSEL = "vertical";
try { localStorage.removeItem("wildmilu-carrusel"); } catch {}   // limpia la preferencia del sitio de prueba
const vertical = () => MODO_CARRUSEL === "vertical";

// Cinta vertical con las fotos del mismo animal: se ve la actual y asoman la
// anterior (arriba) y la siguiente (abajo). Todo se mueve con transform (fluido).
const ASOMO = () => (window.innerWidth <= 700 ? 30 : 56);   // cuánto lugar queda arriba y abajo
const SEP_CINTA = 12;                                         // espacio entre una foto y la otra
const ESC_VECINA = 0.84, LUZ_VECINA = 0.4;                    // las de los costados: más chicas y apagadas ("atrás")
const lbVentana = document.createElement("div");
lbVentana.className = "lightbox__ventana";
lbVentana.hidden = true;
const lbCinta = document.createElement("div");
lbCinta.className = "lightbox__cinta";
lbVentana.appendChild(lbCinta);
lbContenido.insertBefore(lbVentana, lbContenido.firstChild);
const lbPista = document.createElement("p");
lbPista.className = "lightbox__pista";
lbPista.hidden = true;
lbMeta.insertBefore(lbPista, lbMeta.firstChild);
const lbHoja      = document.getElementById("lb-hoja");

const DURACION = 320;                              // ms de las animaciones
const CURVA = "cubic-bezier(0.22, 0.8, 0.24, 1)";
const sinMovimiento = window.matchMedia("(prefers-reduced-motion: reduce)");
const pausa = ms => new Promise(r => setTimeout(r, ms));

// La posición de la página la maneja el sitio: así, al cerrar el visor (que usa
// el historial), el navegador no la pisa y la foto vuelve a SU tarjeta.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

let indiceActual = 0;          // qué ficha (animal) se está viendo
let subActual = 0;            // qué foto de esa ficha
const fichaActual = () => fotosVisibles[indiceActual];
const fotoActual = () => { const fs = fotosDe(fichaActual()); return fs[Math.min(subActual, fs.length - 1)]; };
let focoAnterior = null;      // para devolver el foco a la tarjeta al cerrar (teclado)
let entradaPropia = false;    // true si el visor agregó una entrada al historial
let cerrando = false;         // animación de cierre en curso
let animando = false;         // animación de pase en curso
let imagenOculta = null;      // miniatura de la galería escondida mientras "vuela" al visor

const visorAbierto = () => lightbox.classList.contains("abierto") && !cerrando;

// ¿Se está usando el teclado? El foco solo se mueve en ese caso, así con el
// dedo o el mouse no aparecen recuadros de foco.
let usandoTeclado = false;
let ultimoPuntero = "mouse";
document.addEventListener("keydown", e => { if (e.key === "Tab" || e.key === "Enter" || e.key === " ") usandoTeclado = true; });
document.addEventListener("pointerdown", e => { usandoTeclado = false; ultimoPuntero = e.pointerType; });

lbImg.addEventListener("error", () => {
  const foto = fotoActual();
  if (foto && /\.webp$/.test(lbImg.src)) lbImg.src = normalizarRuta(foto.src);
});

/* ---- Tamaño y posición de una foto dentro del visor ----
   Se calcula con el ancho/alto de fotos.json, así se sabe dónde va a quedar
   antes de que cargue (lo usan las animaciones). */
// Celular acostado (poca altura): foto a la izquierda y texto a la derecha
// …y también en pantallas anchas de compu/notebook (la foto aprovecha toda la altura)
const MQ_APAISADO = window.matchMedia("(orientation: landscape) and (max-height: 540px), (min-width: 900px) and (min-aspect-ratio: 3/2) and (hover: hover)");
const apaisado = () => MQ_APAISADO.matches;
// Ancho de la columna de la foto (en apaisado, lo que deja el texto a la derecha)
function anchoColumnaFoto() {
  if (!apaisado()) return lbContenido.clientWidth || window.innerWidth;
  const gap = parseFloat(getComputedStyle(lbContenido).columnGap) || 0;
  return Math.max(120, lbMeta.offsetLeft - gap);
}

function tamanoEnVisor(foto) {
  const maxAncho = anchoColumnaFoto();
  // la foto entra entera junto con sus textos (la descripción larga va en "Leer más")
  const estilo = getComputedStyle(lightbox);
  const alturaUtil = window.innerHeight - parseFloat(estilo.paddingTop) - parseFloat(estilo.paddingBottom);
  const asomos = 2 * asomoDe(fichaActual());              // lugar para la cinta (si hay varias fotos)
  let maxAlto;
  if (apaisado()) maxAlto = Math.max(80, alturaUtil - asomos);
  else {
    const libre = alturaUtil - (parseFloat(getComputedStyle(lbContenido).rowGap) || 0) - lbMeta.offsetHeight - asomos;
    maxAlto = Math.max(window.innerHeight * 0.3, Math.min(window.innerHeight * 0.72, libre));
  }
  const prop = proporcion(foto);
  let ancho = Math.min(maxAncho, foto.ancho || maxAncho), alto = ancho * prop;
  if (alto > maxAlto) { alto = maxAlto; ancho = alto / prop; }
  return { ancho, alto };
}

// Todas las fotos de una ficha comparten el mismo "marco" (el alto de la más alta):
// así, al pasar entre fotos del mismo animal, el texto de abajo no se mueve.
function altoCaja(ficha) {
  return Math.max(...fotosDe(ficha).map(f => tamanoEnVisor(f).alto));
}

// Lugar que queda arriba y abajo de la foto para que asomen las vecinas (modo vertical)
function asomoDe(ficha) {
  return vertical() && fotosDe(ficha).length > 1 ? ASOMO() : 0;
}

// Rectángulo en pantalla que ocuparía la foto (centrada junto con sus textos)
function rectEnVisor(foto, ficha) {
  const { ancho, alto } = tamanoEnVisor(foto);
  const a = asomoDe(ficha);
  const caja = Math.max(alto, altoCaja(ficha)) + 2 * a;
  const estilo = getComputedStyle(lightbox);
  const arriba = parseFloat(estilo.paddingTop), abajo = parseFloat(estilo.paddingBottom);
  const separacion = parseFloat(getComputedStyle(lbContenido).rowGap) || 0;
  const disponible = window.innerHeight - arriba - abajo;
  const marco = lbContenido.getBoundingClientRect();
  if (apaisado()) {   // foto a la izquierda, centrada en su columna y en la altura
    return {
      left: marco.left + (anchoColumnaFoto() - ancho) / 2,
      top: arriba + (disponible - caja) / 2 + a + (caja - 2 * a - alto) / 2,
      width: ancho, height: alto,
    };
  }
  return {
    left: marco.left + (marco.width - ancho) / 2,
    top: arriba + (disponible - (caja + separacion + lbMeta.offsetHeight)) / 2 + a + (caja - 2 * a - alto) / 2,
    width: ancho, height: alto,
  };
}

function ajustarTamano() {
  const foto = fotoActual();
  if (!foto) return;
  const { ancho, alto } = tamanoEnVisor(foto);
  const margen = (Math.max(alto, altoCaja(fichaActual())) - alto) / 2;
  lbImg.style.width = ancho + "px";
  lbImg.style.height = alto + "px";
  const a = asomoDe(fichaActual());
  lbImg.style.marginTop = lbImg.style.marginBottom = margen + a + "px";
}
// Al girar el celu o cambiar el tamaño de la ventana, todo se vuelve a acomodar
// (dos veces: iOS avisa la rotación antes de tener el tamaño final)
let esperaReacomodo = null;
function reacomodar() {
  if (!visorAbierto() || animando) return;
  detenerCinta();
  reiniciarZoom(false);
  if (ladoVecina) { lbVecina.hidden = true; ladoVecina = 0; posVecina = null; }
  for (const el of [lbImg, lbContenido]) { el.style.transition = "none"; el.style.transform = ""; }
  lbImg.style.visibility = "";
  ajustarTamano();
  armarCinta();
}
function alCambiarTamano() {
  if (!visorAbierto()) return;
  requestAnimationFrame(reacomodar);
  clearTimeout(esperaReacomodo);
  esperaReacomodo = setTimeout(reacomodar, 350);
}
window.addEventListener("resize", alCambiarTamano);
// Si el bloque de texto cambia de alto (tipografía que llega tarde, pista que se va…), se reacomoda
let altoMetaAnterior = 0;
if ("ResizeObserver" in window) new ResizeObserver(() => {
  const alto = lbMeta.offsetHeight;
  if (alto === altoMetaAnterior) return;
  altoMetaAnterior = alto;
  if (visorAbierto() && !animando && !cintaAnim && !vert && !ladoVecina && !ampliada()) alCambiarTamano();
}).observe(lbMeta);
window.addEventListener("orientationchange", alCambiarTamano);
MQ_APAISADO.addEventListener("change", alCambiarTamano);

// Transformación que lleva el rectángulo "desde" a ocupar el rectángulo "hasta"
function transformacion(desde, hasta) {
  const dx = (hasta.left + hasta.width / 2) - (desde.left + desde.width / 2);
  const dy = (hasta.top + hasta.height / 2) - (desde.top + desde.height / 2);
  return `translate(${dx}px, ${dy}px) scale(${hasta.width / desde.width})`;
}

function miniaturaEnGaleria(foto) {
  return (conjunto ? conjunto.contenedor : galeria).querySelector(`[data-id="${CSS.escape(idFoto(foto))}"] img`);
}

// Se esconde la tarjeta entera (no solo la foto) mientras su foto está en el visor
function esconderTarjeta(img) {
  imagenOculta = img.closest("[data-id]");
  imagenOculta.style.visibility = "hidden";
}

function mostrarMiniatura() {
  if (imagenOculta) imagenOculta.style.visibility = "";
  imagenOculta = null;
}

/* ---- Abrir: la foto "crece" desde su miniatura ---- */
function abrirLightbox(indice, { desdeLink = false, sub = 0 } = {}) {
  indiceActual = indice;
  subActual = Math.max(0, Math.min(sub, fotosDe(fotosVisibles[indice]).length - 1));
  focoAnterior = document.activeElement;
  cerrando = false;
  lightbox.classList.add("abierto", "transicion");      // fondo y textos arrancan invisibles
  document.body.style.overflow = "hidden";
  mostrarFoto();
  // Link propio de la foto (#foto=benteveo). Se agrega al historial para que
  // el botón "atrás" del celular cierre el visor en vez de salir del sitio.
  if (!desdeLink) {
    history.pushState({ visor: true }, "", direccionFoto());
    entradaPropia = true;
  }
  if (usandoTeclado) lbCerrar.focus({ preventScroll: true });

  const origen = !desdeLink && !sinMovimiento.matches && subActual === 0 && miniaturaEnGaleria(fotosVisibles[indice]);
  if (origen) {
    const desde = origen.getBoundingClientRect();
    const hasta = lbImg.getBoundingClientRect();
    esconderTarjeta(origen);
    lbImg.style.transition = "none";
    lbImg.style.transform = transformacion(hasta, desde);
  }
  lightbox.getBoundingClientRect();                     // fija el punto de partida
  if (origen) {
    lbImg.style.transition = `transform ${DURACION}ms ${CURVA}`;
    lbImg.style.transform = "";
  }
  lightbox.classList.remove("transicion");              // fondo y textos aparecen
}

/* ---- Cerrar: la foto vuelve a su lugar en la galería ---- */
async function ocultarLightbox() {
  if (!lightbox.classList.contains("abierto") || cerrando) return;
  cerrando = true;
  detenerCinta();
  lbImg.style.visibility = "";
  lbHoja.hidden = true;
  limpiarHoja();
  const foto = fotosVisibles[indiceActual];
  // vuela a su tarjeta si se está viendo la portada; si es otra foto del animal, se desvanece
  let destino = foto && subActual === 0 && !sinMovimiento.matches ? miniaturaEnGaleria(foto) : null;

  if (destino) {
    // si la foto quedó fuera de pantalla (se pasaron varias), se acomoda la galería
    if (conjunto) destino.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const r = destino.getBoundingClientRect();
    if (r.bottom < 60 || r.top > window.innerHeight - 20) {
      // al instante (no "suave"): la foto tiene que volar a donde la tarjeta YA está
      window.scrollBy({ top: r.top + r.height / 2 - window.innerHeight / 2, behavior: "instant" });
    }
    const inicio = lbImg.getBoundingClientRect();       // donde se ve ahora (con arrastre o zoom)
    reiniciarZoom(false);
    lbContenido.style.transition = "none";
    lbContenido.style.transform = "";
    lbVecina.hidden = true;
    const base = lbImg.getBoundingClientRect();
    lbImg.style.transition = "none";
    lbImg.style.transform = transformacion(base, inicio);  // misma posición, sin salto
    lightbox.getBoundingClientRect();
    mostrarMiniatura();
    esconderTarjeta(destino);
    lbImg.style.transition = `transform ${DURACION}ms ${CURVA}`;
    lbImg.style.transform = transformacion(base, destino.getBoundingClientRect());
  }
  lightbox.style.transition = `background-color ${DURACION}ms ease, opacity ${DURACION}ms ease`;
  lightbox.style.backgroundColor = "rgba(20, 18, 15, 0)";
  lbCerrar.style.opacity = "0";
  lightbox.classList.add("transicion", destino ? "volando" : "desvaneciendo");
  await pausa(destino ? DURACION : 200);

  lightbox.classList.remove("abierto", "transicion", "volando", "desvaneciendo", "ampliado");
  for (const el of [lightbox, lbImg, lbContenido, lbCerrar]) { el.style.transition = ""; el.style.transform = ""; }
  lightbox.style.backgroundColor = "";
  lbCerrar.style.opacity = "";
  lbVecina.hidden = true;
  ladoVecina = 0;
  mostrarMiniatura();
  document.body.style.overflow = "";
  if (conjunto) { fotosVisibles = conjunto.antes; conjunto = null; }   // vuelve a la galería
  cerrando = false;
  if (usandoTeclado && focoAnterior && document.contains(focoAnterior)) focoAnterior.focus({ preventScroll: true });
}

function cerrarLightbox() {
  if (!visorAbierto()) return;
  if (ampliada()) { reiniciarZoom(true); return; }    // con zoom, primero se sale del zoom
  ocultarLightbox();
  if (entradaPropia) {
    entradaPropia = false;
    history.back();             // saca del historial la entrada que agregó el visor
  } else {                      // entraron directo con el link: se limpia la dirección
    history.replaceState(null, "", location.pathname + location.search);
  }
}

window.addEventListener("popstate", () => {
  const id = idDesdeDireccion();
  if (!id && visorAbierto()) { entradaPropia = false; ocultarLightbox(); }
  else if (id && !lightbox.classList.contains("abierto")) abrirDesdeLink();
  else if (id && visorAbierto()) irADireccion(id);     // se cambió el link con el visor abierto
});

// Con el visor abierto, el link pide otra foto (pegaron otro link, o atrás/adelante)
function irADireccion(id) {
  const i = fotosVisibles.findIndex(f => idFoto(f) === id);
  const n = Number((location.hash.match(/[#&]n=(\d+)/) || [])[1]) || 1;
  if (i < 0) { cerrarLightbox(); return; }
  const sub = Math.max(0, Math.min(n - 1, fotosDe(fotosVisibles[i]).length - 1));
  if (i === indiceActual && sub === subActual) return;
  detenerCinta();
  lbImg.style.visibility = "";
  indiceActual = i;
  subActual = sub;
  lbContenido.classList.add("entrando");
  mostrarFoto();
  requestAnimationFrame(() => lbContenido.classList.remove("entrando"));
}

function idDesdeDireccion() {
  const m = location.hash.match(/^#foto=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function abrirDesdeLink() {
  const id = idDesdeDireccion();
  if (!id || !FOTOS.length) return;
  const i = fotosVisibles.findIndex(f => idFoto(f) === id);
  const n = Number((location.hash.match(/[#&]n=(\d+)/) || [])[1]) || 1;   // #foto=frailecillo&n=3
  if (i >= 0) abrirLightbox(i, { desdeLink: true, sub: n - 1 });
  else history.replaceState(null, "", location.pathname + location.search);  // link viejo: foto borrada
}

function mostrarFoto({ sinCinta = false } = {}) {
  const ficha = fichaActual(), foto = fotoActual();
  if (!foto) return;
  reiniciarZoom(false);
  cerrarHoja(false);
  // Primero la miniatura (ya está en caché, aparece al instante)
  // y en cuanto baja la foto grande, se reemplaza.
  const grande = grandeDe(foto);
  const completa = cacheImagenes.get(grande) || new Image();
  if (!completa.complete || !completa.naturalWidth) {
    completa.addEventListener("load", () => { if (fotoActual() === foto && !ampliada()) lbImg.src = grande; }, { once: true });
    if (!completa.src) completa.src = grande;
  }
  lbImg.src = completa.complete && completa.naturalWidth ? grande : miniDe(foto);
  const total = fotosDe(ficha).length;
  lbImg.alt = [ficha.titulo, ficha.especie].filter(Boolean).join(" — ") + (total > 1 ? ` (foto ${subActual + 1} de ${total})` : "");
  lbTitulo.textContent  = ficha.titulo || "";
  lbEspecie.textContent = ficha.especie || "";
  lbLugar.textContent = [ficha.lugar, ficha.fecha].filter(Boolean).join(" · ");
  lbLugar.hidden = !lbLugar.textContent;
  textoConCursivas(lbDetalle, ficha.descripcion || "", ficha.especie);
  lbDetalle.hidden = !lbDetalle.textContent;
  dibujarPuntos();
  actualizarPista();
  // "Leer más" solo si la descripción no entra en las líneas visibles
  lbMas.hidden = lbDetalle.hidden || lbDetalle.scrollHeight <= lbDetalle.clientHeight + 1;
  if (window.alMostrarFoto) alMostrarFoto(foto);   // botón "Comprar" (js/tienda.js); va antes de medir
  lbContador.textContent = `${indiceActual + 1} / ${fotosVisibles.length}`;
  ajustarTamano();              // con los textos ya puestos: sabe cuánto lugar queda para la foto
  if (!sinCinta) armarCinta();
  precargarVecinas();
}

/* Puntitos debajo de la foto cuando el animal tiene varias (se pueden tocar) */
function dibujarPuntos() {
  const total = fotosDe(fichaActual()).length;
  lbPuntos.hidden = total < 2;
  if (total < 2) { lbPuntos.replaceChildren(); return; }
  if (lbPuntos.children.length !== total) {
    lbPuntos.replaceChildren(...Array.from({ length: total }, (_, k) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lightbox__punto";
      b.setAttribute("aria-label", `Foto ${k + 1} de ${total}`);
      b.addEventListener("click", () => irAFoto(k));
      return b;
    }));
  }
  [...lbPuntos.children].forEach((b, k) => {
    b.classList.toggle("activo", k === subActual);
    b.setAttribute("aria-current", k === subActual ? "true" : "false");
  });
}

// Link de lo que se está viendo: #foto=frailecillo (portada) o #foto=frailecillo&n=3
function direccionFoto() {
  return "#foto=" + idFoto(fichaActual()) + (subActual > 0 ? "&n=" + (subActual + 1) : "");
}

// Al pasar a otra foto, la dirección muestra la nueva (sin agregar entradas al historial)
function actualizarDireccion() {
  history.replaceState(history.state, "", direccionFoto());
}

/* Baja por adelantado la foto siguiente y la anterior: al deslizar aparecen al instante */
const precargadas = new Set();
const cacheImagenes = new Map();   // ruta → Image ya pedida
function precargarVecinas() {
  const mismas = vertical() ? fotosDe(fichaActual()) : [];   // en vertical: todas las del animal
  [1, -1].map(d => fotoEn(posicionVecina(d))).concat(mismas).forEach(vecina => {
    const ruta = vecina && grandeDe(vecina);
    if (ruta && !precargadas.has(ruta)) {
      precargadas.add(ruta);
      const im = new Image();
      im.decoding = "async";
      im.onload = () => {
        // en cuanto baja la grande, la cinta deja la miniatura y muestra la buena
        const el = elementosCinta.get(vecina.src);
        if (el && !el.src.endsWith(ruta)) im.decode().catch(() => {}).then(() => { el.src = ruta; });
      };
      im.src = ruta;
      cacheImagenes.set(ruta, im);   // se guarda: así queda decodificada y se sabe cuándo está lista
    }
  });
}

/* ---------- Cinta vertical de fotos del mismo animal ----------
   Todas las fotos del animal van en una cinta dentro de una "ventana" (lo que
   sale de la ventana no se ve). La cinta se mueve entera, cuadro por cuadro, y
   cada foto se achica y oscurece según lo lejos que está del centro: la que se
   deja "se va hacia atrás" y la nueva "viene hacia adelante".
   En reposo, encima de la foto del centro está lbImg (la que usa el zoom). */
const mezclar = (a, b, p) => a + (b - a) * p;
const vistaDe = foto => { const g = grandeDe(foto); const im = cacheImagenes.get(g); return im && im.complete && im.naturalWidth ? g : miniDe(foto); };

// Las imágenes de la cinta se reutilizan (no se vuelven a cargar ni a decodificar)
const elementosCinta = new Map();     // src → <img>
function imgCinta(foto) {
  let im = elementosCinta.get(foto.src);
  if (!im) {
    im = document.createElement("img");
    im.className = "lightbox__vecina-v";
    im.alt = "";
    im.title = "Ver esta foto";
    im.decoding = "sync";
    im.draggable = false;
    im.addEventListener("click", () => { const k = Number(im.dataset.k); if (k !== subActual) irAFoto(k); });
    elementosCinta.set(foto.src, im);
  }
  const v = vistaDe(foto);
  if (!im.src.endsWith(v)) im.src = v;
  return im;
}

let cinta = null;          // { items: [{ k, im, off, paso }], min, max }
let cintaD = 0;            // cuánto está corrida la cinta (px; negativo = hacia arriba)
let cintaAnim = 0;         // animación en curso (requestAnimationFrame)
let cintaFicha = null;

function armarCinta() {
  const ficha = fichaActual(), fotos = fotosDe(ficha), a = asomoDe(ficha);
  detenerCinta();
  lbVentana.hidden = !a;
  if (!a) { lbCinta.replaceChildren(); cinta = null; cintaFicha = null; return; }
  const imgTop = lbImg.offsetTop, imgAlto = lbImg.offsetHeight;
  const margen = parseFloat(lbImg.style.marginTop) || 0;
  const ventanaTop = imgTop - margen;                       // incluye el asomo de arriba
  const ancho = anchoColumnaFoto();
  Object.assign(lbVentana.style, { top: ventanaTop + "px", height: margen * 2 + imgAlto + "px", width: ancho + "px" });
  // centros de cada foto, una debajo de la otra (la actual, en el centro de la ventana)
  const tam = fotos.map(f => tamanoEnVisor(f));
  const centro = new Array(fotos.length);
  centro[subActual] = margen + imgAlto / 2;
  for (let k = subActual + 1; k < fotos.length; k++) centro[k] = centro[k - 1] + tam[k - 1].alto / 2 + SEP_CINTA + tam[k].alto / 2;
  for (let k = subActual - 1; k >= 0; k--) centro[k] = centro[k + 1] - tam[k + 1].alto / 2 - SEP_CINTA - tam[k].alto / 2;
  const off = centro.map(c => c - centro[subActual]);
  const items = fotos.map((f, k) => {
    const im = imgCinta(f);
    im.dataset.k = k;
    Object.assign(im.style, {
      width: tam[k].ancho + "px", height: tam[k].alto + "px",
      left: (ancho - tam[k].ancho) / 2 + "px", top: centro[k] - tam[k].alto / 2 + "px",
    });
    const vecino = k > 0 ? off[k] - off[k - 1] : (off[1] - off[0]);
    return { k, im, off: off[k], paso: Math.abs(vecino) || 1 };
  });
  // solo se cambian los hijos si cambió el animal (si no, las imágenes ya están puestas y decodificadas)
  if (cintaFicha !== ficha || lbCinta.children.length !== items.length) {
    lbCinta.replaceChildren(...items.map(it => it.im));
    cintaFicha = ficha;
  }
  cinta = { items, min: -off[off.length - 1], max: -off[0] };
  dibujarCinta(0);
}

// Pista para descubrir la cinta (hasta que se usa una vez). Va ANTES de medir:
// si aparece después, el texto crece, la foto se re-centra y la cinta queda corrida.
function actualizarPista() {
  const n = fotosDe(fichaActual()).length;
  let usada = false;
  try { usada = localStorage.getItem("wildmilu-pila-usada") === "1"; } catch {}
  lbPista.hidden = usada || !vertical() || n < 2;
  if (lbPista.hidden) return;
  lbPista.textContent = window.matchMedia("(hover: none)").matches
    ? `↑ Deslizá hacia arriba para ver las ${n} fotos`
    : `Ruedita del mouse o ↓ para ver las ${n} fotos`;
}
function pilaUsada() {
  try { localStorage.setItem("wildmilu-pila-usada", "1"); } catch {}
  lbPista.hidden = true;
}

// Dibuja la cinta corrida d px: la cinta se mueve entera y cada foto se achica/oscurece según su distancia al centro
function dibujarCinta(d) {
  cintaD = d;
  lbCinta.style.transform = `translate3d(0, ${d}px, 0)`;
  for (const it of cinta.items) {
    const t = Math.min(1, Math.abs(it.off + d) / it.paso);
    // se achica desde el borde que mira a la del centro: así el pedacito que asoma no se esconde
    it.im.style.transformOrigin = it.off + d >= 0 ? "50% 0" : "50% 100%";
    it.im.style.transform = `scale(${mezclar(1, ESC_VECINA, t)})`;
    it.im.style.opacity = mezclar(1, LUZ_VECINA, t);
  }
}

// La foto que queda más cerca del centro si la cinta está en d
function masCercana(d) {
  let mejor = cinta.items[0];
  for (const it of cinta.items) if (Math.abs(it.off + d) < Math.abs(mejor.off + d)) mejor = it;
  return mejor.k;
}

function detenerCinta() {
  if (cintaAnim) cancelAnimationFrame(cintaAnim);
  cintaAnim = 0;
}

// Lleva la cinta hasta la foto k, con una curva suave (y se puede interrumpir con el dedo)
let cintaObjetivo = 0;     // foto hacia la que va la cinta (para sumar teclas seguidas)
function irEnCinta(k, vel = 0) {
  detenerCinta();
  cintaObjetivo = k;
  const desde = cintaD, hasta = -cinta.items[k].off, dist = Math.abs(hasta - desde);
  if (dist < 0.5) { fijarFoto(k); return; }
  const ms = Math.max(220, Math.min(520, 200 + dist * 0.55 - Math.abs(vel) * 60));
  const t0 = performance.now();
  const paso = ahora => {
    const t = Math.min(1, (ahora - t0) / ms);
    const e = 1 - Math.pow(1 - t, 3);                       // arranca rápido y frena suave
    dibujarCinta(mezclar(desde, hasta, e));
    if (t < 1) cintaAnim = requestAnimationFrame(paso);
    else { cintaAnim = 0; fijarFoto(k); }
  };
  lbImg.style.visibility = "hidden";                        // mientras se mueve, se ve la cinta
  cintaAnim = requestAnimationFrame(paso);
}

// La cinta frenó en la foto k: pasa a ser la actual (sin parpadeo)
async function fijarFoto(k) {
  if (k === subActual) { lbImg.style.visibility = ""; return; }
  animando = true;
  pilaUsada();
  subActual = k;
  mostrarFoto({ sinCinta: true });
  actualizarDireccion();
  try { await lbImg.decode(); } catch {}
  if (!visorAbierto()) { animando = false; return; }
  armarCinta();                                             // misma imagen, ahora con la nueva en el centro
  lbImg.style.visibility = "";
  animando = false;
  // si mientras tanto tocaron ↓ ↑ otra vez, se sigue (no se pierde la tecla)
  if (pasoPendiente) { const d = pasoPendiente; pasoPendiente = 0; irAFotoCinta(Math.max(0, Math.min(cinta.items.length - 1, subActual + d))); }
}

/* Gesto vertical: "cinta" (↑ siguiente / ↓ anterior) o "cerrar" (↓ en la primera) */
let vert = null;
let cintaRetomada = false;   // se tocó la cinta mientras se movía: el dedo la "agarra"
function empezarVertical(dy) {
  if (!vertical() || !cinta) return { tipo: "cerrar" };
  if (!cintaRetomada && dy > 0 && subActual === 0 && Math.abs(cintaD) < 1) return { tipo: "cerrar" };
  lbImg.style.visibility = "hidden";
  return { tipo: "cinta", base: cintaD - dy, d: cintaD };   // sin salto: arranca desde donde está
}

function moverVertical(dy) {
  let d = vert.base + dy;
  if (d > cinta.max) d = cinta.max + (d - cinta.max) * 0.3;          // en los extremos, resiste
  if (d < cinta.min) d = cinta.min + (d - cinta.min) * 0.3;
  vert.d = d;
  dibujarCinta(d);
}

// Suelta el dedo: la cinta sigue un poco por la inercia y frena centrada en una foto
function soltarVertical(velY) {
  const aca = masCercana(vert.d);                         // la que está más cerca del centro al soltar
  const proyectado = Math.max(cinta.min, Math.min(cinta.max, vert.d + velY * 160));
  let k = masCercana(proyectado);
  // un deslizón corto pero decidido pasa a la vecina…
  if (k === aca && Math.abs(velY) > 0.35) k = aca + (velY < 0 ? 1 : -1);
  // (un deslizón fuerte puede pasar varias fotos: la cinta sigue por la inercia)
  irEnCinta(Math.max(0, Math.min(cinta.items.length - 1, k)), velY);
}

function volverVertical() { if (cinta) irEnCinta(masCercana(cintaD)); }

// Teclado (↓ ↑), puntitos y tocar una foto vecina
function irAFotoCinta(k) {
  if (!vertical() || !cinta || animando || cerrando || ampliada()) return false;
  if (k < 0 || k >= cinta.items.length || (k === subActual && !cintaAnim)) return false;
  if (sinMovimiento.matches) { subActual = k; mostrarFoto(); actualizarDireccion(); return true; }
  irEnCinta(k);
  return true;
}
let pasoPendiente = 0;
function pasoVertical(dir) {
  if (animando && vertical() && cinta) { pasoPendiente += dir; return true; }   // queda en espera un instante
  const actual = cintaAnim && cinta ? cintaObjetivo : subActual;   // cada tecla suma un paso más
  return irAFotoCinta(actual + dir);
}

/* Compartir: en el celular abre el menú de compartir (WhatsApp, etc.);
   en la compu copia el link */
const aviso = document.getElementById("aviso");
function mostrarAviso(texto) {
  aviso.textContent = texto;
  aviso.classList.add("visible");
  clearTimeout(mostrarAviso.t);
  mostrarAviso.t = setTimeout(() => aviso.classList.remove("visible"), 2200);
}

lbCompartir.addEventListener("click", async () => {
  const foto = fotosVisibles[indiceActual];
  // Página propia de la foto: al compartirla, WhatsApp/Instagram muestran ESA foto
  const url = location.origin + location.pathname.replace(/[^/]*$/, "") + "foto/" + idFoto(foto) + "/"
    + (subActual > 0 ? "?n=" + (subActual + 1) : "");   // abre en la misma foto del carrusel
  const titulo = `${foto.titulo} · WildMilu`;
  if (navigator.share) {
    try { await navigator.share({ title: titulo, url }); } catch { /* canceló */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    mostrarAviso("Link copiado ✓");
  } catch {
    prompt("Copiá este link:", url);
  }
});

/* Eventos del visor */
/* "Leer más": el texto completo sube en una hoja que se puede scrollear */
let focoHoja = null;
function abrirHoja() {
  const foto = fotosVisibles[indiceActual];
  if (!foto) return;
  document.getElementById("lb-hoja-titulo").textContent = foto.titulo || "";
  document.getElementById("lb-hoja-especie").textContent = foto.especie || "";
  document.getElementById("lb-hoja-lugar").textContent = lbLugar.textContent;
  textoConCursivas(document.getElementById("lb-hoja-texto"), foto.descripcion || "", foto.especie);
  lbHoja.hidden = false;
  lbHoja.querySelector(".hoja__caja").scrollTop = 0;
  focoHoja = document.activeElement;
  if (usandoTeclado) document.getElementById("lb-hoja-cerrar").focus({ preventScroll: true });
}
const hojaCaja = lbHoja.querySelector(".hoja__caja");
let cerrandoHoja = false;

function limpiarHoja() {
  hojaCaja.style.transition = hojaCaja.style.transform = "";
  lbHoja.style.transition = lbHoja.style.backgroundColor = "";
}

// Baja deslizándose (o se va al instante, si es por cambiar de foto)
async function cerrarHoja(animado = true) {
  if (lbHoja.hidden || cerrandoHoja) return;
  if (animado && !sinMovimiento.matches) {
    cerrandoHoja = true;
    hojaCaja.style.transition = `transform 260ms ${CURVA}`;
    hojaCaja.style.transform = "translateY(100%)";
    lbHoja.style.transition = "background-color 260ms ease";
    lbHoja.style.backgroundColor = "rgba(20, 18, 15, 0)";
    await pausa(260);
    cerrandoHoja = false;
  }
  lbHoja.hidden = true;
  limpiarHoja();
  if (usandoTeclado && focoHoja && lightbox.contains(focoHoja)) focoHoja.focus({ preventScroll: true });
}
const hojaAbierta = () => !lbHoja.hidden;
lbMas.addEventListener("click", abrirHoja);
document.getElementById("lb-hoja-cerrar").addEventListener("click", () => cerrarHoja());
lbHoja.addEventListener("click", e => { if (e.target === lbHoja) cerrarHoja(); });   // tocar afuera la cierra

/* Deslizar la hoja hacia abajo para cerrarla (si el texto está arriba de todo;
   si no, el dedo scrollea el texto como siempre) */
let arrastreHoja = null;
hojaCaja.addEventListener("touchstart", e => {
  arrastreHoja = e.touches.length === 1 && !cerrandoHoja && hojaCaja.scrollTop <= 0
    ? { y0: e.touches[0].clientY, yPrevio: e.touches[0].clientY, t: e.timeStamp, v: 0, dy: 0, activo: false }
    : null;
}, { passive: true });

hojaCaja.addEventListener("touchmove", e => {
  const a = arrastreHoja;
  if (!a) return;
  if (e.touches.length !== 1) { arrastreHoja = null; volverHoja(); return; }
  const y = e.touches[0].clientY;
  if (!a.activo) {
    if (y < a.y0) { arrastreHoja = null; return; }    // hacia arriba: scroll normal del texto
    if (e.cancelable) e.preventDefault();             // hacia abajo: que no rebote el texto
    if (y - a.y0 < 4) return;
    a.activo = true;
    a.y0 = y;
    hojaCaja.style.transition = lbHoja.style.transition = "none";
  }
  if (e.cancelable) e.preventDefault();
  a.dy = Math.max(0, y - a.y0);
  const dt = e.timeStamp - a.t;
  if (dt > 0) a.v = 0.8 * ((y - a.yPrevio) / dt) + 0.2 * a.v;
  a.yPrevio = y;
  a.t = e.timeStamp;
  hojaCaja.style.transform = `translateY(${a.dy}px)`;
  const resto = 1 - Math.min(1, a.dy / hojaCaja.offsetHeight);
  lbHoja.style.backgroundColor = `rgba(20, 18, 15, ${(0.55 * resto).toFixed(3)})`;
}, { passive: false });

function volverHoja() {
  hojaCaja.style.transition = `transform 250ms ${CURVA}`;
  lbHoja.style.transition = "background-color 250ms ease";
  hojaCaja.style.transform = "";
  lbHoja.style.backgroundColor = "";
  setTimeout(() => { if (!arrastreHoja && !cerrandoHoja) limpiarHoja(); }, 260);
}

function soltarHoja() {
  const a = arrastreHoja;
  arrastreHoja = null;
  if (!a || !a.activo) return;
  // se cierra si bajó bastante, o si fue un deslizón rápido hacia abajo
  if (a.dy > 100 || (a.v > 0.4 && a.dy > 20)) cerrarHoja();
  else volverHoja();
}
hojaCaja.addEventListener("touchend", soltarHoja, { passive: true });
hojaCaja.addEventListener("touchcancel", soltarHoja, { passive: true });

lbCerrar.addEventListener("click", cerrarLightbox);
document.getElementById("lb-prev").addEventListener("click", () => cambiar(-1));
document.getElementById("lb-next").addEventListener("click", () => cambiar(1));
lightbox.addEventListener("click", e => { if (e.target === lightbox && !ampliada()) cerrarLightbox(); });

document.addEventListener("keydown", e => {
  if (!visorAbierto()) return;
  if (hojaAbierta()) {
    if (e.key === "Escape") cerrarHoja();
    if (e.key === "Tab") { e.preventDefault(); document.getElementById("lb-hoja-cerrar").focus(); }
    return;
  }
  if (e.key === "Escape")     cerrarLightbox();
  if (e.key === "ArrowLeft")  cambiar(-1);
  if (e.key === "ArrowRight") cambiar(1);
  if (e.key === "ArrowDown" && pasoVertical(1)) e.preventDefault();
  if (e.key === "ArrowUp" && pasoVertical(-1)) e.preventDefault();
  // Con Tab, el foco queda dentro del visor (no se va a la página de atrás)
  if (e.key === "Tab") {
    const enfocables = [...lightbox.querySelectorAll("button")].filter(b => b.offsetParent !== null);
    const primero = enfocables[0], ultimo = enfocables[enfocables.length - 1];
    if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
    else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
    else if (!lightbox.contains(document.activeElement)) { e.preventDefault(); primero.focus(); }
  }
});

/* ---------- Zoom ----------
   Celular: pellizcar, o tocar dos veces. Con zoom, un dedo mueve la foto.
   Compu: clic para ampliar/achicar, arrastrar para moverse, o pellizcar el trackpad. */
const ZOOM_MAX = 4, ZOOM_TOQUE = 2.5;
let zoom = { s: 1, x: 0, y: 0 };
const ampliada = () => zoom.s > 1.01;

// Al ampliar, se pide la versión más grande (para ver el detalle)
function mejorarParaZoom() {
  const foto = fotoActual(), max = foto && maximaDe(foto);
  if (!max || lbImg.src.endsWith(max)) return;
  const im = new Image();
  im.onload = () => { if (fotoActual() === foto) im.decode().catch(() => {}).then(() => { lbImg.src = max; }); };
  im.src = max;
}

function aplicarZoom(animado) {
  if (zoom.s > 1.01) mejorarParaZoom();
  lbImg.style.transition = animado ? `transform 0.28s ${CURVA}` : "none";
  lbImg.style.transform = zoom.s !== 1 || zoom.x || zoom.y ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` : "";
  lightbox.classList.toggle("ampliado", ampliada());
}

function reiniciarZoom(animado) {
  if (zoom.s === 1 && !zoom.x && !zoom.y) return;
  zoom = { s: 1, x: 0, y: 0 };
  aplicarZoom(animado);
}

// Centro y tamaño de la foto sin zoom, en pantalla
function baseZoom() {
  const r = lbImg.getBoundingClientRect();
  return { cx: r.left + r.width / 2 - zoom.x, cy: r.top + r.height / 2 - zoom.y, w: r.width / zoom.s, h: r.height / zoom.s };
}

// Que la foto ampliada no deje bordes vacíos (y si entra, quede centrada en pantalla)
function limitar(z, b) {
  if (z.s <= 1.01) return { s: 1, x: 0, y: 0 };
  const eje = (pos, tam, centro, vista) => {
    const t = tam * z.s;
    if (t <= vista) return vista / 2 - centro;
    return Math.min(t / 2 - centro, Math.max(vista - centro - t / 2, pos));
  };
  return { s: z.s, x: eje(z.x, b.w, b.cx, window.innerWidth), y: eje(z.y, b.h, b.cy, window.innerHeight) };
}

// Zoom a escala s dejando quieto el punto (px, py) de la pantalla
function zoomEn(s, px, py, b = baseZoom(), desde = zoom) {
  const ux = (px - b.cx - desde.x) / desde.s, uy = (py - b.cy - desde.y) / desde.s;
  return { s, x: px - b.cx - s * ux, y: py - b.cy - s * uy };
}

// Deja el zoom entre 1 y el máximo, sin bordes vacíos
function normalizarZoom(animado) {
  zoom = limitar({ ...zoom, s: Math.min(ZOOM_MAX, Math.max(1, zoom.s)) }, baseZoom());
  aplicarZoom(animado);
}

function alternarZoom(px, py) {
  if (ampliada()) { reiniciarZoom(true); return; }
  const b = baseZoom();
  zoom = limitar(zoomEn(ZOOM_TOQUE, px, py, b), b);
  aplicarZoom(true);
}

// Compu: clic para ampliar, arrastrar para moverse
let arrastreMouse = null;
lbImg.addEventListener("pointerdown", e => {
  if (e.pointerType !== "mouse" || e.button !== 0) return;
  e.preventDefault();
  arrastreMouse = { x: e.clientX, y: e.clientY, z: { ...zoom }, movio: false };
});
window.addEventListener("pointermove", e => {
  if (!arrastreMouse || !ampliada()) return;
  const dx = e.clientX - arrastreMouse.x, dy = e.clientY - arrastreMouse.y;
  if (Math.hypot(dx, dy) > 4) arrastreMouse.movio = true;
  zoom = limitar({ s: zoom.s, x: arrastreMouse.z.x + dx, y: arrastreMouse.z.y + dy }, baseZoom());
  aplicarZoom(false);
  lightbox.classList.add("moviendo");
});
window.addEventListener("pointerup", e => {
  if (!arrastreMouse) return;
  if (!arrastreMouse.movio && e.pointerType === "mouse") alternarZoom(e.clientX, e.clientY);
  arrastreMouse = null;
  lightbox.classList.remove("moviendo");
});
// Pellizcar en el trackpad (llega como rueda + Ctrl)
/* Ruedita / touchpad: recorre la cinta de fotos del mismo animal.
   Un deslizón (o un clic de la ruedita) = una foto, con la animación de la cinta.
   El touchpad sigue mandando movimientos después de soltar (inercia) y en el
   medio del gesto los manda de tamaños muy distintos: por eso no se mueve la
   cinta "a mano", sino que se detecta cuándo empieza un deslizón NUEVO:
   - después de una pausa, o
   - cuando el movimiento vuelve a crecer (la inercia, en cambio, se va apagando), o
   - con la ruedita del mouse (saltos grandes e iguales), cada clic. */
let ruedaT = 0, ruedaMag = 0, ruedaSentido = 0, ruedaPico = 0, ruedaValle = Infinity;
lightbox.addEventListener("wheel", e => {
  if (e.ctrlKey || !visorAbierto() || hojaAbierta() || ampliada()) return;   // Ctrl+rueda = zoom (abajo)
  if (!vertical() || !cinta) return;
  e.preventDefault();
  const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
  if (Math.abs(dy) < 1 || Math.abs(e.deltaX) > Math.abs(dy)) return;      // movimientos de costado: nada
  const ahora = performance.now(), mag = Math.abs(dy), sentido = Math.sign(dy);
  const pausa = ahora - ruedaT > 220;                                       // dejó de mover un rato
  const cambia = sentido !== ruedaSentido;                                  // cambió de dirección
  const ruedita = mag >= 50 && Math.abs(mag - ruedaMag) < 1;               // clics iguales de ruedita de mouse
  // la inercia se estaba apagando (bajó a menos de la mitad del pico) y vuelve a subir: otro deslizón
  const otraVez = ruedaValle < ruedaPico * 0.5 && mag > ruedaValle * 2 + 6;
  ruedaT = ahora; ruedaMag = mag; ruedaSentido = sentido;
  if (pausa || cambia || ruedita || otraVez) {
    ruedaPico = mag; ruedaValle = Infinity;
    pasoVertical(sentido);
    return;
  }
  if (ruedaValle === Infinity && mag >= ruedaPico) ruedaPico = mag;        // todavía acelerando
  else ruedaValle = Math.min(ruedaValle, mag);                              // ya frenando
}, { passive: false });

lightbox.addEventListener("wheel", e => {
  if (!e.ctrlKey || !visorAbierto()) return;
  e.preventDefault();
  const b = baseZoom();
  const s = Math.min(ZOOM_MAX, Math.max(1, zoom.s * Math.exp(-e.deltaY * 0.01)));
  zoom = limitar(zoomEn(s, e.clientX, e.clientY, b), b);
  aplicarZoom(false);
}, { passive: false });

/* ---------- Pasar de foto con animación (carrusel) ----------
   La foto actual se corre y la vecina entra desde el costado. En el celular
   sigue al dedo; en la compu lo hacen las flechas y el teclado. */
const SEPARACION = 24;                       // espacio entre una foto y la otra
let ladoVecina = 0;                          // 1 = la siguiente (a la derecha), -1 = la anterior

let posVecina = null;                         // { indice, sub, misma } de la foto que entra

// La foto que sigue (o la anterior): primero las del mismo animal y, al
// terminarlas, el animal siguiente (como un carrusel de Instagram).
function posicionVecina(dir) {
  const s = subActual + dir;
  if (!vertical() && s >= 0 && s < fotosDe(fichaActual()).length) return { indice: indiceActual, sub: s, misma: true };
  if (vertical()) {   // ↔ cambia de animal y arranca en su portada
    const n = fotosVisibles.length;
    return { indice: (indiceActual + dir + n) % n, sub: 0, misma: false };
  }
  const n = fotosVisibles.length;
  const indice = (indiceActual + dir + n) % n;
  return { indice, sub: dir > 0 ? 0 : fotosDe(fotosVisibles[indice]).length - 1, misma: false };
}
const fotoEn = p => fotosDe(fotosVisibles[p.indice])[p.sub];
const hayVecinas = () => fotosVisibles.length > 1 || (!vertical() && fotosDe(fichaActual()).length > 1);
// Dentro del mismo animal se corre solo la foto (el texto queda quieto); entre animales, todo
const movil = () => (posVecina && posVecina.misma ? lbImg : lbContenido);
const recorrido = () => window.innerWidth + SEPARACION;

// Ubica la foto vecina exactamente donde va a quedar cuando pase a ser la actual
// (así al terminar la animación no hay ningún salto, aunque cambie la proporción)
function prepararVecina(dir, pos = posicionVecina(dir)) {
  const foto = fotoEn(pos);
  const r = rectEnVisor(foto, fotosVisibles[pos.indice]);
  lbVecina.src = vistaDe(foto);
  Object.assign(lbVecina.style, {
    width: r.width + "px", height: r.height + "px",
    left: r.left + "px", top: r.top + "px",
    transition: "none",
    transform: `translateX(${dir * recorrido()}px)`,
  });
  lbVecina.hidden = false;
  ladoVecina = dir;
  posVecina = pos;
  // si al arrastrar se cambia de sentido, lo que se movía antes vuelve a su lugar
  for (const el of [lbImg, lbContenido]) if (el !== movil()) { el.style.transition = "none"; el.style.transform = ""; }
}

// Mueve las dos fotos según cuánto se arrastró (dx negativo = hacia la izquierda)
function arrastrarHorizontal(dx) {
  const dir = dx < 0 ? 1 : -1;
  if (dir !== ladoVecina) prepararVecina(dir);
  const el = movil();
  el.style.transition = "none";
  el.style.transform = `translateX(${dx}px)`;
  lbVecina.style.transform = `translateX(${dx + dir * recorrido()}px)`;
}

function animar(el, transform) {
  el.style.transition = `transform ${DURACION}ms ${CURVA}`;
  el.style.transform = transform;
}

// Termina el pase: la actual sale, la vecina queda en el centro y pasa a ser la actual
async function completarPase(dir) {
  animando = true;
  const pos = posVecina, el = movil();
  animar(el, `translateX(${-dir * recorrido()}px)`);
  animar(lbVecina, "translateX(0px)");
  await pausa(DURACION);
  if (!visorAbierto()) { animando = false; return; }
  indiceActual = pos.indice;
  subActual = pos.sub;
  el.style.visibility = "hidden";                    // que no se vea la foto vieja un instante
  mostrarFoto();
  actualizarDireccion();
  el.style.transition = "none";
  el.style.transform = "";
  if (!pos.misma) lbContenido.classList.add("entrando");   // otro animal: el texto aparece suave
  try { await lbImg.decode(); } catch { /* si falla, igual seguimos */ }
  el.style.visibility = "";
  lbVecina.hidden = true;                            // recién ahora: sin parpadeo
  ladoVecina = 0;
  posVecina = null;
  requestAnimationFrame(() => lbContenido.classList.remove("entrando"));
  animando = false;
}

// No llegó a pasar: todo vuelve a su lugar
function cancelarPase() {
  if (!ladoVecina) return;
  animar(movil(), "translateX(0px)");
  animar(lbVecina, `translateX(${ladoVecina * recorrido()}px)`);
  const lado = ladoVecina;
  setTimeout(() => { if (ladoVecina === lado && !animando) { lbVecina.hidden = true; ladoVecina = 0; posVecina = null; } }, DURACION);
}

// Flechas y teclado
function cambiar(dir, pos = posicionVecina(dir)) {
  if (animando || cerrando || !hayVecinas()) return;
  reiniciarZoom(false);
  if (sinMovimiento.matches) {                      // accesibilidad: sin animación
    indiceActual = pos.indice;
    subActual = pos.sub;
    mostrarFoto();
    actualizarDireccion();
    return;
  }
  prepararVecina(dir, pos);
  lbVecina.getBoundingClientRect();                 // fija la posición inicial antes de animar
  completarPase(dir);
}

// Tocar un puntito: va directo a esa foto del animal
function irAFoto(k) {
  if (k === subActual || animando) return;
  if (vertical()) { irAFotoCinta(k); return; }
  cambiar(k > subActual ? 1 : -1, { indice: indiceActual, sub: k, misma: true });
}

/* ---------- Gestos con el dedo ----------
   - izquierda/derecha → la foto sigue al dedo y entra la vecina
   - hacia abajo → la foto sigue al dedo y, al soltar, vuelve a la galería
   - pellizcar / tocar dos veces → zoom; con zoom, un dedo mueve la foto */
let modo = null;                                    // "gesto" | "mover" | "pellizco"
let toqueX = 0, toqueY = 0, toqueT = 0, direccion = null, bajada = 0, deslizado = 0;
let ultimoX = 0, ultimoT = 0, velocidad = 0;        // px/ms, para pases rápidos y cortos
let inicioZoom = null, ultimoToque = null;
let ultimoY = 0, velocidadY = 0;

function moverVisor(dy, animado) {
  const t = animado ? "0.25s ease" : "0s";
  lbContenido.style.transition = `transform ${t}`;
  lightbox.style.transition    = `background-color ${t}`;
  lbCerrar.style.transition    = `opacity ${t}`;
  // la foto baja con el dedo y se achica apenas (como en Fotos del iPhone)
  lbContenido.style.transform  = dy ? `translateY(${dy}px) scale(${Math.max(0.85, 1 - dy / 1200)})` : "";
  // el fondo se aclara y deja ver la galería; la X desaparece
  lightbox.style.backgroundColor = dy ? `rgba(20, 18, 15, ${Math.max(0, 1 - dy / 350)})` : "";
  lbCerrar.style.opacity = dy ? Math.max(0, 1 - dy / 60) : "";
}

const distancia = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
const medio = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

function empezarMover(t) {
  modo = "mover";
  toqueX = t.clientX; toqueY = t.clientY;
  inicioZoom = { z: { ...zoom } };
}

lightbox.addEventListener("touchstart", e => {
  if (animando || cerrando || hojaAbierta()) return;   // con la hoja abierta, el dedo scrollea el texto
  if (e.touches.length === 2) {                      // empieza un pellizco: se deja cualquier otro gesto
    if (modo === "gesto" && direccion === "horizontal") cancelarPase();
    if (modo === "gesto" && direccion === "vertical") { if (vert && vert.tipo !== "cerrar") volverVertical(vert); else moverVisor(0, true); vert = null; }
    const [a, b] = e.touches;
    modo = "pellizco";
    inicioZoom = { d: distancia(a, b), m: medio(a, b), z: { ...zoom }, b: baseZoom() };
    return;
  }
  if (e.touches.length > 2 || e.target.closest("button")) return;  // tocar un botón no es un gesto
  const t = e.touches[0];
  toqueT = e.timeStamp;
  if (ampliada()) { empezarMover(t); return; }
  modo = "gesto";
  cintaRetomada = !!cintaAnim;                       // se movía: el dedo la frena y la agarra
  if (cintaRetomada) detenerCinta();
  toqueX = ultimoX = t.clientX;
  toqueY = t.clientY;
  ultimoT = e.timeStamp;
  ultimoY = t.clientY;
  direccion = null;
  vert = null;
  bajada = deslizado = velocidad = velocidadY = 0;
}, { passive: true });

lightbox.addEventListener("touchmove", e => {
  if (!modo) return;
  if (e.cancelable) e.preventDefault();               // que Safari no scrollee la página de atrás
  if (modo === "pellizco" && e.touches.length === 2) {
    const [a, b] = e.touches, m = medio(a, b);
    const s = Math.min(ZOOM_MAX * 1.15, Math.max(0.85, inicioZoom.z.s * distancia(a, b) / inicioZoom.d));
    const z = zoomEn(s, inicioZoom.m.x, inicioZoom.m.y, inicioZoom.b, inicioZoom.z);
    zoom = { s, x: z.x + (m.x - inicioZoom.m.x), y: z.y + (m.y - inicioZoom.m.y) };
    aplicarZoom(false);
    return;
  }
  const t = e.touches[0];
  if (modo === "ignorar") return;
  if (modo === "mover") {
    zoom = limitar({ s: zoom.s, x: inicioZoom.z.x + t.clientX - toqueX, y: inicioZoom.z.y + t.clientY - toqueY }, baseZoom());
    aplicarZoom(false);
    return;
  }
  if (modo !== "gesto") return;
  const x = t.clientX;
  const dx = x - toqueX;
  const dy = t.clientY - toqueY;
  if (!direccion && cintaRetomada) direccion = "vertical";
  if (!direccion && Math.hypot(dx, dy) > 10) direccion = Math.abs(dy) > Math.abs(dx) ? "vertical" : "horizontal";
  if (direccion === "vertical") {
    if (!vert) vert = empezarVertical(dy);
    const dt = e.timeStamp - ultimoT;
    if (dt > 0) velocidadY = 0.8 * ((t.clientY - ultimoY) / dt) + 0.2 * velocidadY;
    ultimoY = t.clientY;
    ultimoT = e.timeStamp;
    if (vert.tipo === "cerrar") {
      bajada = Math.max(0, dy);                       // solo hacia abajo
      moverVisor(bajada, false);
    } else moverVertical(dy);
  } else if (direccion === "horizontal" && hayVecinas()) {
    deslizado = dx;
    arrastrarHorizontal(dx);
    const dt = e.timeStamp - ultimoT;
    if (dt > 0) velocidad = 0.8 * ((x - ultimoX) / dt) + 0.2 * velocidad;
    ultimoX = x;
    ultimoT = e.timeStamp;
  }
}, { passive: false });

lightbox.addEventListener("touchend", e => {
  if (!modo) return;
  if (modo === "pellizco") {
    normalizarZoom(true);
    // levantó un dedo y la foto sigue ampliada: el otro dedo la mueve
    if (e.touches.length === 1 && ampliada()) empezarMover(e.touches[0]);
    else modo = e.touches.length ? "ignorar" : null;  // el dedo que queda no hace nada
    return;
  }
  if (modo === "ignorar") { if (!e.touches.length) modo = null; return; }
  const t = e.changedTouches[0];
  const toqueCorto = e.timeStamp - toqueT < 250 && Math.hypot(t.clientX - toqueX, t.clientY - toqueY) < 10;
  if (modo === "mover") {
    if (e.touches.length) return;                     // todavía queda un dedo apoyado
    modo = null;
    normalizarZoom(true);
    if (toqueCorto) dobleToque(t, e);
    return;
  }
  modo = null;
  if (cintaRetomada && (!vert || toqueCorto)) {       // la frenó con un toque: termina en la foto más cercana
    cintaRetomada = false; vert = null; direccion = null; volverVertical(); return;
  }
  cintaRetomada = false;
  if (toqueCorto) { dobleToque(t, e); direccion = null; return; }

  if (direccion === "horizontal" && ladoVecina) {
    // pasa si se arrastró más de un cuarto de pantalla, o si fue un deslizamiento rápido
    const rapido = Math.abs(velocidad) > 0.35 && Math.sign(velocidad) === Math.sign(deslizado);
    if (Math.abs(deslizado) > window.innerWidth * 0.25 || (rapido && Math.abs(deslizado) > 20)) {
      completarPase(deslizado < 0 ? 1 : -1);
    } else {
      cancelarPase();
    }
  } else if (direccion === "vertical" && vert && vert.tipo !== "cerrar") {
    soltarVertical(velocidadY);
  } else if (direccion === "vertical") {
    if (bajada > 110) cerrarLightbox();               // vuelve volando a su lugar en la galería
    else moverVisor(0, true);                         // no llegó: vuelve a su lugar
  }
  direccion = null;
  vert = null;
}, { passive: true });

// Dos toques rápidos sobre la foto: ampliar ahí (o volver a ver la foto entera)
function dobleToque(t, e) {
  const previo = ultimoToque;
  ultimoToque = { x: t.clientX, y: t.clientY, t: e.timeStamp };
  if (!previo || e.timeStamp - previo.t > 300 || Math.hypot(t.clientX - previo.x, t.clientY - previo.y) > 40) return;
  ultimoToque = null;
  if (ampliada() || e.target === lbImg) alternarZoom(t.clientX, t.clientY);
}

// Si el sistema interrumpe el gesto (llamada, notificación...), todo vuelve a su lugar
lightbox.addEventListener("touchcancel", () => {
  if (modo === "gesto" && direccion === "horizontal") cancelarPase();
  else if (modo === "gesto" && vert && vert.tipo !== "cerrar") volverVertical(vert);
  else if (modo === "gesto") moverVisor(0, true);
  else if (modo === "pellizco") { zoom = limitar(zoom, baseZoom()); aplicarZoom(true); }
  modo = direccion = vert = null;
});

/* ---------- Volver arriba (aparece al bajar mucho por la galería) ---------- */
const botonArriba = document.getElementById("arriba");
let esperaScroll = null;
window.addEventListener("scroll", () => {
  if (esperaScroll) return;
  esperaScroll = requestAnimationFrame(() => {
    esperaScroll = null;
    const inicio = document.getElementById("galeria-sec").offsetTop;
    botonArriba.classList.toggle("visible", window.scrollY > inicio + window.innerHeight * 1.2);
  });
}, { passive: true });
botonArriba.addEventListener("click", () => {
  document.getElementById("galeria-sec").scrollIntoView({ behavior: sinMovimiento.matches ? "auto" : "smooth" });
});

/* ---------- 4. Menú del celular ---------- */
const navMenu  = document.getElementById("nav-menu");
const navLinks = document.getElementById("nav-links");

function menuAbierto(abierto) {
  navLinks.classList.toggle("abierto", abierto);
  navMenu.classList.toggle("abierto", abierto);
  navMenu.setAttribute("aria-expanded", abierto);
  navMenu.setAttribute("aria-label", abierto ? "Cerrar menú" : "Abrir menú");
}
navMenu.addEventListener("click", () => menuAbierto(!navLinks.classList.contains("abierto")));
navLinks.addEventListener("click", e => { if (e.target.closest("a")) menuAbierto(false); });
document.addEventListener("click", e => { if (!e.target.closest(".nav")) menuAbierto(false); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && navLinks.classList.contains("abierto")) { menuAbierto(false); navMenu.focus(); }
});

/* ---------- 5. Ver un grupo de fotos (un lugar del mapa, una especie) ----------
   El visor recorre solo ese grupo; al cerrarlo vuelve a la galería completa. */
let conjunto = null;   // { antes: fotosVisibles de la galería, contenedor: dónde están sus miniaturas }
function abrirConjunto(lista, i, contenedor, sub = 0) {
  if (visorAbierto() || cerrando) return;
  conjunto = { antes: conjunto ? conjunto.antes : fotosVisibles, contenedor };
  fotosVisibles = lista;
  abrirLightbox(i, { sub });
}

function miniaturaChica(foto, ancho) {
  const img = document.createElement("img");
  img.src = variante(foto, ancho, 2) || rutaMiniatura(foto.src);
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.addEventListener("error", () => { const m = rutaMiniatura(foto.src); if (!img.src.endsWith(m)) img.src = m; }, { once: true });
  return img;
}

const cuantas = (n, una, varias) => `${n} ${n === 1 ? una : varias}`;
const paisDe = lugar => (lugar || "").split(",").pop().trim();

/* ---------- 6. Lista de especies ---------- */
const especiesLista = document.getElementById("especies-lista");
const especiesMas = document.getElementById("especies-mas");
const LIMITE_PLEGADA = () => (window.innerWidth <= 560 ? 8 : window.innerWidth <= 900 ? 12 : 18);

function armarEspecies() {
  // una entrada por especie (por si hay varias publicaciones del mismo animal)
  const porEspecie = new Map();
  for (const f of FOTOS) {
    const esp = (f.especie || "").trim();
    if (!esp) continue;
    const clave = esp.toLowerCase().split(/\s+/).slice(0, 2).join(" ");   // sin subespecie
    if (!porEspecie.has(clave)) porEspecie.set(clave, []);
    porEspecie.get(clave).push(f);
  }
  const especies = [...porEspecie.values()];
  if (!especies.length) { document.getElementById("especies").hidden = true; return; }
  const paises = new Set(FOTOS.map(f => paisDe(f.lugar)).filter(Boolean));

  const numeros = document.getElementById("especies-numeros");
  numeros.replaceChildren(...[[especies.length, "especie", "especies"], [paises.size, "país", "países"], [new Set(FOTOS.map(f => (f.lugar || "").trim()).filter(Boolean)).size, "lugar", "lugares"]]
    .map(([n, una, varias]) => {
      const d = document.createElement("p");
      const b = document.createElement("strong");
      b.textContent = n;
      d.append(b, n === 1 ? una : varias);
      return d;
    }));

  const clases = [...CLASES, ...new Set(especies.map(l => l[0].categoria || "Otras"))]
    .filter((c, i, a) => a.indexOf(c) === i)
    .map(clase => ({ clase, especies: especies.filter(l => (l[0].categoria || "Otras") === clase)
      .sort((a, b) => (a[0].titulo || "").localeCompare(b[0].titulo || "", "es")) }))
    .filter(g => g.especies.length);

  // Una solapa por clase (Aves, Mamíferos…): se ve una clase a la vez
  const ul = document.createElement("ul");
  ul.className = "especies__lista";
  especiesLista.replaceChildren(ul);
  const solapas = document.getElementById("especies-solapas");
  let actual = null, plegada = true;

  const crearEspecie = lista => {
    const f = lista[0];
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "especie";
    b.dataset.id = idFoto(f);
    const texto = document.createElement("span");
    texto.className = "especie__texto";
    const nombre = document.createElement("span");
    nombre.className = "especie__nombre";
    nombre.textContent = f.titulo || f.especie;
    const cientifico = document.createElement("em");
    cientifico.className = "especie__cientifico";
    cientifico.textContent = f.especie;
    const donde = document.createElement("span");
    donde.className = "especie__lugar";
    donde.textContent = [...new Set(lista.map(x => paisDe(x.lugar)).filter(Boolean))].join(" · ");
    texto.append(nombre, cientifico, donde);
    b.append(miniaturaChica(f, 56), texto);
    b.addEventListener("click", () => abrirConjunto(lista, 0, li));
    li.append(b);
    return li;
  };

  // Plegada: se ven las primeras de la clase y un botón para ver todas
  const plegar = () => {
    const total = actual.especies.length, limite = LIMITE_PLEGADA();
    [...ul.children].forEach((li, i) => { li.hidden = plegada && i >= limite; });
    especiesMas.hidden = total <= limite;
    especiesMas.textContent = plegada ? `Ver todas (${total})` : "Ver menos";
    especiesMas.setAttribute("aria-expanded", !plegada);
  };

  const elegirClase = grupo => {
    actual = grupo;
    plegada = true;
    for (const b of solapas.children) {
      b.classList.toggle("activo", b.grupo === grupo);
      b.setAttribute("aria-pressed", b.grupo === grupo);
    }
    ul.replaceChildren(...grupo.especies.map(crearEspecie));
    plegar();
  };

  solapas.replaceChildren(...clases.map(grupo => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "filtro";
    b.grupo = grupo;
    const nombre = document.createElement("span");
    nombre.textContent = grupo.clase;
    const n = document.createElement("span");
    n.className = "filtro__n";
    n.textContent = grupo.especies.length;
    const oculto = document.createElement("span");
    oculto.className = "solo-lector";
    oculto.textContent = grupo.especies.length === 1 ? " especie" : " especies";
    b.append(nombre, n, oculto);
    b.addEventListener("click", () => { if (grupo !== actual) elegirClase(grupo); });
    return b;
  }));
  solapas.hidden = clases.length < 2;
  elegirClase(clases[0]);

  especiesMas.onclick = () => {
    plegada = !plegada;
    plegar();
    if (plegada) document.getElementById("especies").scrollIntoView({ behavior: sinMovimiento.matches ? "auto" : "smooth" });
  };
  window.addEventListener("resize", () => { if (plegada) plegar(); });
}

/* ---------- 7. Mapa ----------
   Un punto por localidad, con la cantidad de publicaciones. Los que quedan muy
   juntos (ej: Anisacate y Alta Gracia, vistos de lejos) se juntan en uno. */
const mapaCaja = document.getElementById("mapa-caja");
const mapaLugares = document.getElementById("mapa-lugares");
const mapaFotos = document.getElementById("mapa-fotos");
const mapaFila = document.getElementById("mapa-fila");
let mapa = null, capaPuntos = null, lugaresMapa = [], lugarElegido = null;

function armarMapa(sitio) {
  const coords = (sitio && sitio.lugares) || {};
  const porLugar = new Map();
  for (const f of FOTOS) {
    const l = (f.lugar || "").trim();
    const c = coords[l];
    if (!Array.isArray(c) || c.length < 2) continue;
    // Del otro lado del mundo (Nueva Zelanda) va "a la izquierda": así entra todo en una vista sin cortar
    if (!porLugar.has(l)) porLugar.set(l, { nombre: l, lat: +c[0], lng: +c[1] > 100 ? +c[1] - 360 : +c[1], fotos: [] });
    porLugar.get(l).fotos.push(f);
  }
  lugaresMapa = [...porLugar.values()].sort((a, b) => b.fotos.length - a.fotos.length || a.nombre.localeCompare(b.nombre, "es"));
  if (!lugaresMapa.length) { document.getElementById("mapa").hidden = true; return; }

  // Botones de lugares: sirven sin el mapa (teclado, lector de voz, si el mapa no carga)
  mapaLugares.replaceChildren(...lugaresMapa.map(lugar => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "filtro";
    b.setAttribute("aria-pressed", "false");
    lugar.boton = b;
    const nombre = document.createElement("span");
    nombre.textContent = lugar.nombre.replace(/, Argentina$/, "");
    const n = document.createElement("span");
    n.className = "filtro__n";
    n.textContent = lugar.fotos.length;
    const oculto = document.createElement("span");
    oculto.className = "solo-lector";
    oculto.textContent = lugar.fotos.length === 1 ? " publicación" : " publicaciones";
    b.append(nombre, n, oculto);
    b.addEventListener("click", () => elegirLugar(lugar, { volar: true }));
    return b;
  }));

  // Leaflet se baja recién cuando el mapa está por verse
  const cargarCuandoSeVea = new IntersectionObserver(entradas => {
    if (!entradas.some(e => e.isIntersecting)) return;
    cargarCuandoSeVea.disconnect();
    cargarLeaflet().then(iniciarMapa).catch(err => {
      console.warn("No se pudo cargar el mapa:", err);
      mapaCaja.hidden = true;
    });
  }, { rootMargin: "600px 0px" });
  cargarCuandoSeVea.observe(mapaCaja);
}

function cargarLeaflet() {
  if (window.L) return Promise.resolve();
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "css/vendor/leaflet.css";
  document.head.append(css);
  return new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = "js/vendor/leaflet.js";
    s.onload = ok;
    s.onerror = mal;
    document.head.append(s);
  });
}

const tactil = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
function iniciarMapa() {
  mapa = L.map(mapaCaja, {
    // En el celular un dedo mueve la página (no queda "atrapado" en el mapa); con dos se mueve y se acerca
    dragging: !tactil,
    scrollWheelZoom: false,
    worldCopyJump: true,
    minZoom: 0,
    maxZoom: 12,           // de cerca no hace falta: los puntos son localidades
    zoomSnap: 0.5,
  });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(mapa);
  mapa.attributionControl.setPrefix(false);
  capaPuntos = L.layerGroup().addTo(mapa);
  verTodos();
  mapa.on("zoomend", dibujarMarcadores);
  dibujarMarcadores();
  new ResizeObserver(() => mapa.invalidateSize()).observe(mapaCaja);
}

function verTodos() {
  const limites = L.latLngBounds(lugaresMapa.map(l => [l.lat, l.lng]));
  mapa.fitBounds(limites, { padding: [40, 40], maxZoom: 8 });
}

// Junta los puntos que de lejos quedarían encimados
function dibujarMarcadores() {
  capaPuntos.clearLayers();
  const RADIO = 34, z = mapa.getZoom();
  const grupos = [];
  for (const lugar of lugaresMapa) {
    const p = mapa.project([lugar.lat, lugar.lng], z);
    const cerca = grupos.find(g => g.p.distanceTo(p) < RADIO);
    if (cerca) cerca.lugares.push(lugar);
    else grupos.push({ p, lugares: [lugar] });
  }
  for (const g of grupos) {
    const n = g.lugares.reduce((s, l) => s + l.fotos.length, 0);
    const uno = g.lugares.length === 1;
    const activo = g.lugares.includes(lugarElegido);
    const nombre = uno ? g.lugares[0].nombre : g.lugares.map(l => l.nombre.split(",")[0]).join(", ");
    const icono = L.divIcon({
      className: "",
      html: `<span class="punto${uno ? "" : " punto--varios"}${activo ? " activo" : ""}">${n}</span>`,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    });
    const centro = uno ? [g.lugares[0].lat, g.lugares[0].lng]
      : L.latLngBounds(g.lugares.map(l => [l.lat, l.lng])).getCenter();
    const m = L.marker(centro, { icon: icono, title: `${nombre}: ${cuantas(n, "publicación", "publicaciones")}`, alt: nombre, riseOnHover: true });
    m.on("click", () => {
      if (uno) elegirLugar(g.lugares[0]);
      else mapa.flyToBounds(L.latLngBounds(g.lugares.map(l => [l.lat, l.lng])), { padding: [60, 60], maxZoom: 11, duration: 0.8 });
    });
    capaPuntos.addLayer(m);
  }
}

function elegirLugar(lugar, { volar = false } = {}) {
  lugarElegido = lugar;
  for (const l of lugaresMapa) {
    l.boton.classList.toggle("activo", l === lugar);
    l.boton.setAttribute("aria-pressed", l === lugar);
  }
  if (mapa) {
    if (volar) mapa.flyTo([lugar.lat, lugar.lng], Math.max(mapa.getZoom(), 9), { duration: sinMovimiento.matches ? 0 : 0.8 });
    dibujarMarcadores();
  }
  document.getElementById("mapa-fotos-titulo").textContent = `${lugar.nombre} · ${cuantas(lugar.fotos.length, "publicación", "publicaciones")}`;
  mapaFila.replaceChildren(...lugar.fotos.map((f, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mapa__foto";
    b.dataset.id = idFoto(f);
    const img = miniaturaChica(f, 150);
    if (f.color) img.style.backgroundColor = f.color;     // color de la foto mientras carga
    const nombre = document.createElement("span");
    nombre.textContent = f.titulo || "";
    b.append(img, nombre);
    b.addEventListener("click", () => abrirConjunto(lugar.fotos, i, mapaFila));
    return b;
  }));
  mapaFila.scrollLeft = 0;
  mapaFotos.hidden = false;
  const r = mapaFotos.getBoundingClientRect();
  if (r.bottom > window.innerHeight) mapaFotos.scrollIntoView({ block: "nearest", behavior: sinMovimiento.matches ? "auto" : "smooth" });
}
