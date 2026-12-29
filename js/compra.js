/* WildMilu · Página "Tu compra": a donde vuelve quien pagó en Mercado Pago.
   Le pregunta al servidor si el pago entró y muestra los links de descarga. */
(async () => {
  const $ = id => document.getElementById(id);
  const datos = new URLSearchParams(location.search);
  const clave = datos.get("p"), simular = datos.get("simular");
  const leerJson = async url => { const r = await fetch(url, { cache: "no-store" }); return { ok: r.ok, estado: r.status, datos: await r.json() }; };

  function mostrar(titulo, texto, { reintentar = false, copiar = false } = {}) {
    $("titulo").textContent = titulo;
    $("texto").textContent = texto;
    $("reintentar").hidden = !reintentar;
    $("copiar").hidden = !copiar;
  }

  function listar(fotos) {
    $("fotos").replaceChildren(...fotos.map(f => {
      const li = document.createElement("li");
      const img = document.createElement("img");
      img.src = "../images/thumbs/" + encodeURIComponent(f.foto) + ".jpg";
      img.alt = "";
      img.onerror = () => { img.style.visibility = "hidden"; };
      const nombre = document.createElement("strong");
      nombre.textContent = f.titulo;
      li.append(img, nombre);
      if (f.bajar !== undefined) {
        const a = document.createElement(f.bajar ? "a" : "button");
        a.className = "tienda__boton";
        a.textContent = "Descargar";
        if (f.bajar) a.href = f.bajar; else a.disabled = true;
        li.append(a);
      }
      return li;
    }));
  }

  const LISTA = "¡Gracias por tu compra! 💚";

  if (simular !== null) {
    $("simulacion").hidden = false;
    const { datos: galeria } = await leerJson("../fotos.json").catch(() => ({ datos: { fotos: [] } }));
    const titulos = new Map(galeria.fotos.flatMap(f => [f, ...(f.extras || [])].map(x => [x.src.split("/").pop().replace(/\.[^.]+$/, ""), f.titulo])));
    mostrar(LISTA, "Así se va a ver después de pagar. Cada foto se descarga en su tamaño original y sin marca de agua.");
    listar(simular.split(",").filter(c => titulos.has(c)).map(c => ({ foto: c, titulo: titulos.get(c), bajar: null })));
    return;
  }

  const { datos: tienda } = await leerJson("../tienda.json").catch(() => ({ datos: null }));
  if (!clave || !tienda || !tienda.servidor) { mostrar("No encontramos esa compra", "Revisá que el link esté completo."); return; }

  const TEXTOS = {
    pendiente: ["Tu pago está en camino", "Mercado Pago todavía no lo confirmó. Puede tardar un rato, según cómo pagaste. Guardá esta página y volvé a entrar más tarde.", { reintentar: true, copiar: true }],
    rechazada: ["El pago no se pudo hacer", "No se te cobró nada. Podés volver al sitio y probar con otro medio de pago."],
    vencida: ["La compra se canceló", "No se completó el pago. Tus fotos siguen elegidas en el sitio, por si querés probar de nuevo."],
    devuelta: ["El pago fue devuelto", "Por eso las descargas ya no están disponibles."],
    "descarga-vencida": ["El link de descarga venció", "Escribinos y te lo renovamos."],
  };

  let revisando = false;
  async function revisar() {
    if (revisando) return;
    revisando = true;
    $("reintentar").disabled = true;
    try {
      const { ok, estado, datos: compra } = await leerJson(tienda.servidor + "/compra/" + encodeURIComponent(clave));
      if (!ok) {
        if (estado === 404) mostrar("No encontramos esa compra", "Revisá que el link esté completo.");
        else mostrar("No pudimos revisar tu compra", "Probá de nuevo en un rato. Si pagaste, tu compra está guardada.", { reintentar: true });
        return "fin";
      }
      listar(compra.fotos);
      if (compra.estado === "pagada") {
        const hasta = new Date(compra.vence).toLocaleDateString("es-AR", { day: "numeric", month: "long" });
        mostrar(LISTA, `Descargá tus fotos en tamaño original y sin marca de agua. Tenés tiempo hasta el ${hasta}: guardá el link de esta página por si querés volver.`, { copiar: true });
        try { localStorage.removeItem("wildmilu-carrito"); } catch {}
      } else mostrar(...(TEXTOS[compra.estado] || TEXTOS.pendiente));
      return compra.estado;
    } catch {
      mostrar("No pudimos revisar tu compra", "Revisá internet y probá de nuevo. Si pagaste, tu compra está guardada.", { reintentar: true });
      return "fin";
    } finally {
      revisando = false;
      $("reintentar").disabled = false;
    }
  }
  $("reintentar").addEventListener("click", revisar);
  $("copiar").addEventListener("click", async () => {
    const link = location.origin + location.pathname + "?p=" + clave;
    try { await navigator.clipboard.writeText(link); $("copiar").textContent = "Link copiado ✓"; } catch { prompt("Copiá este link:", link); }
  });

  // Recién vuelto de Mercado Pago la confirmación puede tardar unos segundos
  for (const espera of [0, 3000, 5000, 10000, 20000]) {
    await new Promise(r => setTimeout(r, espera));
    if (await revisar() !== "pendiente") break;
  }
})();
