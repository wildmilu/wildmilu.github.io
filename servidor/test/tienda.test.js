import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import servidor from "../src/index.js";

let kv, estadoMP, pedidosMP, tienda, mpCaido, permisos;
const env = () => ({
  SITIO: "https://sitio.test/lab", REPO: "x/y", MP_TOKEN: "secreto",
  DEPOSITO: {
    async get(k, tipo) { const v = kv.get(k); return !v ? null : tipo === "json" ? JSON.parse(v.valor) : new Response(v.valor).body; },
    async getWithMetadata(k) { const v = kv.get(k); return { value: v ? new Response(v.valor).body : null, metadata: v?.metadata ?? null }; },
    async put(k, valor, o = {}) { kv.set(k, { valor: typeof valor === "string" ? valor : await new Response(valor).text(), ...o }); },
    async list({ prefix }) { return { list_complete: true, keys: [...kv].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata })) }; },
  },
});

globalThis.fetch = async (url, o = {}) => {
  url = String(url);
  if (url.endsWith("/tienda.json")) return Response.json(tienda);
  if (url.endsWith("/fotos.json")) return Response.json({ fotos: [{ src: "images/tero.jpg", titulo: "Tero", extras: [{ src: "images/tero-2.jpg" }] }] });
  if (url.startsWith("https://api.github.com/")) return permisos ? Response.json({ permissions: permisos }) : new Response("", { status: 401 });
  if (url.startsWith("https://api.mercadopago.com/")) {
    assert.equal(o.headers.Authorization, "Bearer secreto");
    if (mpCaido) return new Response("", { status: 500 });
    if (o.method === "POST") { pedidosMP.push(JSON.parse(o.body)); return Response.json({ id: "ORD1", checkout_url: "https://mp.test/pagar" }, { status: 201 }); }
    return Response.json({ id: "ORD1", status: estadoMP });
  }
  throw new Error("fetch inesperado: " + url);
};
const pedir = (ruta, { method = "GET", body, headers } = {}) =>
  servidor.fetch(new Request("https://srv.test" + ruta, { method, body, headers, duplex: "half" }), env());
const comprar = (fotos, email = "a@b.com", mas = {}) => pedir("/comprar", { method: "POST", body: JSON.stringify({ fotos, email, ...mas }) });

beforeEach(() => {
  kv = new Map([["original/tero", { valor: "ORIGINAL", metadata: { tipo: "image/jpeg" } }], ["original/tero-2", { valor: "DOS", metadata: { tipo: "image/png" } }]]);
  estadoMP = "created"; pedidosMP = []; mpCaido = false; permisos = { push: true };
  tienda = { activa: true, precio: 1000, fotos: { tero: {}, "tero-2": {} } };
});

test("el precio sale de tienda.json, no del navegador", async () => {
  const r = await comprar(["tero", "tero-2", "tero"], "a@b.com", { precio: 1, total: 1 });
  assert.equal(r.status, 200);
  assert.equal(pedidosMP[0].total_amount, "2000.00");
  assert.equal(pedidosMP[0].items.length, 2);
  assert.ok(!pedidosMP[0].external_reference.includes((await r.json()).clave));
});

test("rechaza lo que no corresponde", async () => {
  assert.equal((await comprar([])).status, 400);
  assert.equal((await comprar(["tero"], "sin-arroba")).status, 400);
  assert.equal((await comprar(["otra"])).status, 409);
  assert.equal((await comprar(["__proto__"])).status, 409);
  kv.delete("original/tero");
  assert.equal((await comprar(["tero"])).status, 409);
  tienda.activa = false;
  assert.equal((await comprar(["tero-2"])).status, 409);
  assert.equal(pedidosMP.length, 0);
});

test("sin pagar no se descarga; pagada sí, solo lo comprado", async () => {
  const { clave } = await (await comprar(["tero"])).json();
  let c = await (await pedir("/compra/" + clave)).json();
  assert.equal(c.estado, "pendiente");
  assert.equal(c.fotos[0].bajar, undefined);
  assert.equal((await pedir(`/bajar/${clave}/tero`)).status, 403);

  estadoMP = "processed";
  c = await (await pedir("/compra/" + clave)).json();
  assert.equal(c.estado, "pagada");
  const r = await pedir(new URL(c.fotos[0].bajar).pathname);
  assert.equal(await r.text(), "ORIGINAL");
  assert.match(r.headers.get("Content-Disposition"), /wildmilu-tero\.jpg/);
  assert.equal((await pedir(`/bajar/${clave}/tero-2`)).status, 403);
  assert.equal(kv.get("pedido/" + clave).expirationTtl, undefined);

  mpCaido = true;     // Mercado Pago caído: una compra confirmada se sigue viendo
  assert.equal((await (await pedir("/compra/" + clave)).json()).estado, "pagada");
  mpCaido = false;
  estadoMP = "refunded";
  assert.equal((await (await pedir("/compra/" + clave)).json()).estado, "devuelta");
  assert.equal((await pedir(`/bajar/${clave}/tero`)).status, 403);
});

test("el link vence a los 7 días y se puede renovar", async () => {
  const { clave } = await (await comprar(["tero"])).json();
  estadoMP = "processed";
  await pedir("/compra/" + clave);
  const guardado = kv.get("pedido/" + clave), p = JSON.parse(guardado.valor);
  guardado.valor = JSON.stringify({ ...p, desde: Date.now() - 8 * 864e5 });
  assert.equal((await pedir(`/bajar/${clave}/tero`)).status, 410);
  assert.equal((await (await pedir("/compra/" + clave)).json()).estado, "descarga-vencida");
  assert.equal((await pedir(`/ventas/${clave}/renovar`, { method: "POST", headers: { Authorization: "Bearer k" } })).status, 200);
  assert.equal((await pedir(`/bajar/${clave}/tero`)).status, 200);
});

test("lo del panel pide la llave", async () => {
  const subir = (headers, foto = "nueva") => pedir("/original/" + foto, { method: "PUT", body: "XX", headers });
  const bien = { Authorization: "Bearer k", "Content-Type": "image/jpeg", "Content-Length": "2" };
  assert.equal((await pedir("/ventas")).status, 401);
  assert.equal((await subir({ "Content-Type": "image/jpeg" })).status, 401);
  permisos = { push: false };
  assert.equal((await subir(bien)).status, 403);
  permisos = { push: true };
  assert.equal((await subir({ ...bien, "Content-Type": "text/html" })).status, 415);
  assert.equal((await subir({ ...bien, "Content-Length": String(26 * 1024 * 1024) })).status, 413);
  assert.equal((await subir(bien)).status, 200);
  assert.equal(kv.get("original/nueva").valor, "XX");
});

test("las ventas incluyen a quien pagó y no volvió a la página", async () => {
  await comprar(["tero"], "pago@b.com");
  estadoMP = "processed";
  const { ventas } = await (await pedir("/ventas", { headers: { Authorization: "Bearer k" } })).json();
  assert.equal(ventas.length, 1);
  assert.equal(ventas[0].email, "pago@b.com");
  assert.equal(ventas[0].estado, "pagada");
});
