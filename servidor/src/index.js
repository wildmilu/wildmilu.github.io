/* =====================================================================
   WildMilu · SERVIDOR DE LA TIENDA (Cloudflare Workers)
   ---------------------------------------------------------------------
   Para quien compra:
     POST /comprar            { fotos, email } → crea el pedido y devuelve el link de Mercado Pago
     GET  /compra/<clave>     estado del pedido y, si está pago, los links de descarga
     GET  /bajar/<clave>/<foto>   la foto original
   Para el panel (con la misma llave de GitHub que usa Mili):
     PUT  /original/<foto>    guarda una foto original en el depósito privado
     GET  /ventas             lista de ventas
     POST /ventas/<clave>/renovar   vuelve a dar 7 días para descargar

   El precio sale SIEMPRE de tienda.json (nunca de lo que mande el navegador)
   y el pago se confirma SIEMPRE preguntándole a Mercado Pago.
   ===================================================================== */

const MP = "https://api.mercadopago.com/v1/orders";
const DIA = 24 * 60 * 60 * 1000;
const DIAS_DESCARGA = 7;
const DIAS_SIN_PAGAR = 30;                 // los pedidos que nadie pagó se borran solos
const MAX_FOTOS = 20;
const MAX_BYTES = 25 * 1024 * 1024;        // tope de Cloudflare por archivo
const FOTO = /^[\w.-]{1,100}$/;
const CLAVE = /^[0-9a-f]{32}$/;

class Fallo extends Error {
  constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}

export default {
  async fetch(req, env) {
    const origen = new URL(env.SITIO).origin;
    const cors = {
      "Access-Control-Allow-Origin": origen,
      "Access-Control-Allow-Methods": "GET, POST, PUT",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      res = await atender(req, env);
    } catch (err) {
      if (!(err instanceof Fallo)) console.error(err);
      res = err instanceof Fallo ? json({ error: err.message }, err.estado)
        : json({ error: "Algo salió mal. Probá de nuevo en un rato." }, 500);
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};

const json = (datos, status = 200) => new Response(JSON.stringify(datos), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});

async function atender(req, env) {
  const partes = new URL(req.url).pathname.split("/").filter(Boolean);
  const [que, a, b] = partes;
  const ruta = `${req.method} ${que || ""}`;
  if (ruta === "POST comprar" && partes.length === 1) return comprar(req, env);
  if (ruta === "GET compra" && partes.length === 2) return verCompra(req, env, a);
  if (ruta === "GET bajar" && partes.length === 3) return bajar(env, a, b);
  if (ruta === "PUT original" && partes.length === 2) { await soloPanel(req, env); return guardarOriginal(req, env, a); }
  if (ruta === "GET ventas" && partes.length === 1) { await soloPanel(req, env); return ventas(env); }
  if (ruta === "POST ventas" && partes.length === 3 && b === "renovar") { await soloPanel(req, env); return renovar(env, a); }
  throw new Fallo(404, "No existe.");
}

/* ---------- Comprar ---------- */
async function leerDelSitio(env, archivo) {
  const r = await fetch(`${env.SITIO}/${archivo}`, { cf: { cacheTtl: 60, cacheEverything: true } });
  if (!r.ok) throw new Error(`${archivo}: ${r.status}`);
  return r.json();
}

const claveDe = src => String(src).split("/").pop().replace(/\.[^.]+$/, "");

async function comprar(req, env) {
  const datos = await req.json().catch(() => null);
  const email = String((datos && datos.email) || "").trim();
  const pedidas = [...new Set(datos && Array.isArray(datos.fotos) ? datos.fotos.map(String) : [])];
  if (email.length > 128 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Fallo(400, "Revisá el email.");
  if (!pedidas.length) throw new Fallo(400, "No elegiste ninguna foto.");
  if (pedidas.length > MAX_FOTOS) throw new Fallo(400, `Se pueden comprar hasta ${MAX_FOTOS} fotos por vez.`);

  const [tienda, galeria] = await Promise.all([leerDelSitio(env, "tienda.json"), leerDelSitio(env, "fotos.json")]);
  const precio = Number(tienda.precio);
  if (!tienda.activa || !(precio > 0)) throw new Fallo(409, "La tienda está cerrada por ahora.");

  const titulos = new Map();
  for (const f of galeria.fotos || []) for (const x of [f, ...(f.extras || [])]) if (x && x.src) titulos.set(claveDe(x.src), f.titulo || "Foto");
  const fotos = await Promise.all(pedidas.map(async foto => {
    const enVenta = FOTO.test(foto) && Object.hasOwn(tienda.fotos || {}, foto) && titulos.has(foto);
    if (!enVenta || !(await hayOriginal(env, foto))) throw new Fallo(409, "Una de las fotos ya no está a la venta. Recargá la página.");
    return { foto, titulo: titulos.get(foto) };
  }));

  const clave = crypto.randomUUID().replaceAll("-", "");      // secreta: solo la tiene quien compra
  const total = (precio * fotos.length).toFixed(2);
  const vuelta = `${env.SITIO}/compra/?p=${clave}`;
  const orden = await mercadoPago(env, "", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({
      type: "online",
      processing_mode: "manual",
      capture_mode: "automatic_async",
      total_amount: total,
      external_reference: "wildmilu-" + crypto.randomUUID().slice(0, 8),
      expiration_time: "P1D",
      payer: { email },
      items: fotos.map(f => ({ title: `Foto digital: ${f.titulo}`.slice(0, 256), quantity: 1, unit_price: precio.toFixed(2), external_code: f.foto.slice(0, 30) })),
      config: {
        statement_descriptor: "WILDMILU",
        online: { success_url: vuelta, pending_url: vuelta, failure_url: vuelta, auto_return: "approved" },
      },
    }),
  });
  if (!orden.id || !/^https:\/\//.test(orden.checkout_url || "")) throw new Error("Mercado Pago no devolvió el link de pago");
  await guardarPedido(env, clave, { orden: orden.id, email, total: Number(total), fotos, estado: "pendiente", creado: Date.now() });
  return json({ clave, pagar: orden.checkout_url });
}

async function mercadoPago(env, ruta, opciones = {}) {
  const r = await fetch(MP + ruta, { ...opciones, headers: { ...opciones.headers, Authorization: `Bearer ${env.MP_TOKEN}` } });
  if (!r.ok) throw new Error(`Mercado Pago respondió ${r.status}: ${(await r.text()).slice(0, 500)}`);
  return r.json();
}

/* ---------- Pedidos ---------- */
function guardarPedido(env, clave, p) {
  const { estado, creado, pagado, email, total } = p;
  return env.DEPOSITO.put("pedido/" + clave, JSON.stringify(p), {
    metadata: { estado, creado, pagado, email, total, n: p.fotos.length },
    ...(p.pagado ? {} : { expirationTtl: DIAS_SIN_PAGAR * 24 * 60 * 60 }),   // los pagos no se borran nunca
  });
}

async function leerPedido(env, clave) {
  const p = CLAVE.test(clave) ? await env.DEPOSITO.get("pedido/" + clave, "json") : null;
  if (!p) throw new Fallo(404, "No encontramos esa compra.");
  return p;
}

const ESTADOS = {
  processed: "pagada", failed: "rechazada", canceled: "vencida", expired: "vencida",
  refunded: "devuelta", charged_back: "devuelta",
};

// Le pregunta a Mercado Pago cómo está el pago y anota el cambio
async function actualizar(env, clave, p) {
  let orden;
  try {
    orden = await mercadoPago(env, "/" + encodeURIComponent(p.orden));
  } catch (err) {
    if (p.estado === "pagada") return p;      // ya estaba confirmada: que una caída no frene la descarga
    throw err;
  }
  const estado = ESTADOS[orden.status] || "pendiente";
  if (estado === p.estado) return p;
  const nuevo = { ...p, estado };
  if (estado === "pagada" && !p.pagado) nuevo.pagado = nuevo.desde = Date.now();
  await guardarPedido(env, clave, nuevo);
  return nuevo;
}

const venceEl = p => p.desde + DIAS_DESCARGA * DIA;

async function verCompra(req, env, clave) {
  const p = await actualizar(env, clave, await leerPedido(env, clave));
  const base = new URL(req.url).origin;
  const vencida = p.estado === "pagada" && Date.now() > venceEl(p);
  return json({
    estado: vencida ? "descarga-vencida" : p.estado,
    vence: p.estado === "pagada" ? venceEl(p) : null,
    total: p.total,
    fotos: p.fotos.map(f => ({
      ...f, ...(p.estado === "pagada" && !vencida ? { bajar: `${base}/bajar/${clave}/${encodeURIComponent(f.foto)}` } : {}),
    })),
  });
}

async function bajar(env, clave, foto) {
  const p = await leerPedido(env, clave);
  if (p.estado !== "pagada" || !p.fotos.some(f => f.foto === foto)) throw new Fallo(403, "Esta descarga no está disponible.");
  if (Date.now() > venceEl(p)) throw new Fallo(410, "El link de descarga venció. Escribinos y te lo renovamos.");
  const { value, metadata } = await env.DEPOSITO.getWithMetadata("original/" + foto, "stream");
  if (!value) throw new Fallo(404, "No encontramos el archivo. Escribinos y te lo mandamos.");
  const tipo = (metadata && metadata.tipo) || "image/jpeg";
  return new Response(value, {
    headers: {
      "Content-Type": tipo,
      "Content-Disposition": `attachment; filename="wildmilu-${foto}.${TIPOS[tipo] || "jpg"}"`,
      "Cache-Control": "private, no-store",
    },
  });
}

/* ---------- Panel ---------- */
const TIPOS = { "image/jpeg": "jpg", "image/png": "png", "image/tiff": "tif" };

// La llave del panel sirve si, para GitHub, puede escribir en el repo del sitio
async function soloPanel(req, env) {
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer \S+$/.test(auth)) throw new Fallo(401, "Falta la llave del panel.");
  const r = await fetch(`https://api.github.com/repos/${env.REPO}`, {
    headers: { Authorization: auth, Accept: "application/vnd.github+json", "User-Agent": "tienda" },
  });
  if (!r.ok) throw new Fallo(401, "La llave del panel no sirve.");
  const repo = await r.json();
  if (!repo.permissions || !repo.permissions.push) throw new Fallo(403, "La llave del panel no sirve.");
}

async function hayOriginal(env, foto) {
  const s = await env.DEPOSITO.get("original/" + foto, "stream");
  if (!s) return false;
  await s.cancel();                       // solo importa si está: no se baja
  return true;
}

async function guardarOriginal(req, env, foto) {
  const tipo = (req.headers.get("Content-Type") || "").split(";")[0];
  const bytes = Number(req.headers.get("Content-Length"));
  if (!FOTO.test(foto)) throw new Fallo(400, "Nombre de foto inválido.");
  if (!Object.hasOwn(TIPOS, tipo)) throw new Fallo(415, "Tiene que ser JPG, PNG o TIFF.");
  if (!bytes || !req.body) throw new Fallo(400, "El archivo llegó vacío.");
  if (bytes > MAX_BYTES) throw new Fallo(413, "La foto pesa más de 25 MB.");
  await env.DEPOSITO.put("original/" + foto, req.body, { metadata: { tipo } });
  return json({ ok: true });
}

async function ventas(env) {
  const claves = [];
  let cursor;
  do {
    const r = await env.DEPOSITO.list({ prefix: "pedido/", cursor });
    claves.push(...r.keys);
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  const lista = claves.map(k => ({ clave: k.name.slice("pedido/".length), ...k.metadata })).sort((x, y) => y.creado - x.creado);

  // Quien pagó y cerró la página antes de volver: se revisa acá, así Mili igual lo ve
  const dudosos = lista.filter(v => v.estado === "pendiente" && Date.now() - v.creado < 5 * DIA).slice(0, 15);
  await Promise.all(dudosos.map(async v => {
    try {
      const p = await actualizar(env, v.clave, await leerPedido(env, v.clave));
      v.estado = p.estado;
      v.pagado = p.pagado;
    } catch (err) { console.error(err); }
  }));
  return json({ ventas: lista.filter(v => v.pagado).slice(0, 200) });
}

async function renovar(env, clave) {
  const p = await leerPedido(env, clave);
  if (p.estado !== "pagada") throw new Fallo(409, "Esa compra no está paga.");
  await guardarPedido(env, clave, { ...p, desde: Date.now() });
  return json({ ok: true });
}
