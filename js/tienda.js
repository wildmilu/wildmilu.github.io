/* =====================================================================
   WildMilu · TIENDA (fotos digitales)
   ---------------------------------------------------------------------
   Usa lo que arma main.js (galería y visor). Los datos están en tienda.json
   (los edita el panel): precio y qué fotos están a la venta. Cobra y entrega
   las fotos el servidor de la carpeta servidor/ (ver TIENDA.md).

   Mientras "servidor" esté vacío la tienda SOLO aparece en el sitio de prueba,
   y al pagar muestra una simulación (no cobra nada).
   ===================================================================== */
(() => {
  const EN_PRUEBA = location.pathname.startsWith("/lab-") || ["localhost", "127.0.0.1"].includes(location.hostname);
  const CLAVE_CARRITO = "wildmilu-carrito", CLAVE_COMPRAS = "wildmilu-compras";
  const MAX_FOTOS = 20;            // el mismo tope que el servidor
  const $ = id => document.getElementById(id);
  const pesos = n => "$ " + Number(n).toLocaleString("es-AR", { maximumFractionDigits: 0 });
  const claveFoto = foto => normalizarRuta(foto.src).split("/").pop().replace(/\.[^.]+$/, "");

  const seccion = $("tienda"), dialogo = $("carrito"), flotante = $("carrito-abrir"), btnComprar = $("lb-comprar");
  let tienda = null;
  let enVenta = new Map();         // clave → { clave, foto, ficha, sub }
  let carrito = [];                // claves

  const leer = (clave, defecto) => { try { return JSON.parse(localStorage.getItem(clave)) || defecto; } catch { return defecto; } };
  const guardar = (clave, v) => { try { localStorage.setItem(clave, JSON.stringify(v)); } catch {} };

  Promise.all([
    fotosListas,
    fetch("tienda.json" + sinCache).then(r => (r.ok ? r.json() : null)).catch(() => null),
  ]).then(([, datos]) => {
    if (!datos || !datos.activa || !(datos.precio > 0) || !(datos.servidor || EN_PRUEBA)) return;
    tienda = datos;
    for (const ficha of FOTOS) fotosDe(ficha).forEach((foto, sub) => {
      const clave = claveFoto(foto);
      if (Object.hasOwn(tienda.fotos || {}, clave)) enVenta.set(clave, { clave, foto, ficha, sub });
    });
    if (!enVenta.size) { tienda = null; return; }
    carrito = leer(CLAVE_CARRITO, []).filter(c => enVenta.has(c));
    armarSeccion();
    pintar();
    if (visorAbierto()) mostrarFoto();      // entraron con el link de una foto: que aparezca "Comprar"
  });

  /* ---------- Sección "Tienda" ---------- */
  function armarSeccion() {
    $("tienda-precio").textContent = pesos(tienda.precio);
    $("tienda-ejemplo").hidden = !!tienda.servidor;
    const items = [...enVenta.values()];
    const grilla = $("tienda-fotos");
    grilla.replaceChildren(...items.map(it => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tienda__foto";
      if (it.sub === 0) b.dataset.id = idFoto(it.ficha);     // la portada "vuela" al visor, como en la galería
      const img = miniaturaChica(it.foto, 280);
      if (it.foto.color) img.style.backgroundColor = it.foto.color;
      const nombre = document.createElement("span");
      nombre.textContent = it.ficha.titulo || "Foto";
      b.append(img, nombre);
      b.addEventListener("click", () => abrirConjunto(fichas, fichas.indexOf(it.ficha), grilla, it.sub));
      return b;
    }));
    const fichas = [...new Set(items.map(it => it.ficha))];
    seccion.hidden = $("nav-tienda").hidden = false;

    // Compras hechas en este dispositivo: por si se cerró la página antes de bajar las fotos
    const ultima = leer(CLAVE_COMPRAS, [])[0];
    if (ultima) {
      $("tienda-compras").href = "compra/?p=" + encodeURIComponent(ultima);
      $("tienda-compras").hidden = false;
    }
  }

  /* ---------- Botón "Comprar" del visor (lo llama main.js en cada foto) ---------- */
  window.alMostrarFoto = foto => {
    const clave = tienda && claveFoto(foto);
    btnComprar.hidden = !clave || !enVenta.has(clave);
    if (btnComprar.hidden) return;
    const ya = carrito.includes(clave);
    btnComprar.querySelector("span").textContent = ya ? "Ver tu compra" : `Comprar · ${pesos(tienda.precio)}`;
  };
  btnComprar.addEventListener("click", () => {
    const clave = claveFoto(fotoActual());
    if (!carrito.includes(clave)) {
      if (carrito.length >= MAX_FOTOS) { mostrarAviso(`Hasta ${MAX_FOTOS} fotos por compra`); return; }
      carrito.push(clave);
      cambio();
    }
    abrir();
  });

  /* ---------- Carrito ---------- */
  function cambio() {
    guardar(CLAVE_CARRITO, carrito);
    pintar();
    if (visorAbierto()) alMostrarFoto(fotoActual());
  }

  function pintar() {
    flotante.hidden = !carrito.length;
    flotante.querySelector("span").textContent = `Tu compra · ${cuantas(carrito.length, "foto", "fotos")}`;
    $("carrito-lista").replaceChildren(...carrito.map(clave => {
      const it = enVenta.get(clave), medida = tienda.fotos[clave] || {};
      const li = document.createElement("li");
      const texto = document.createElement("div");
      const nombre = document.createElement("strong");
      nombre.textContent = it.ficha.titulo || "Foto";
      const detalle = document.createElement("small");
      detalle.textContent = medida.ancho && medida.alto ? `${medida.ancho} × ${medida.alto} px` : "Archivo original";
      texto.append(nombre, detalle);
      const precio = document.createElement("span");
      precio.textContent = pesos(tienda.precio);
      const quitar = document.createElement("button");
      quitar.type = "button";
      quitar.innerHTML = "&times;";
      quitar.setAttribute("aria-label", `Quitar ${it.ficha.titulo || "foto"}`);
      quitar.addEventListener("click", () => {
        carrito = carrito.filter(c => c !== clave);
        cambio();
        if (!carrito.length) dialogo.close();
      });
      li.append(miniaturaChica(it.foto, 72), texto, precio, quitar);
      return li;
    }));
    $("carrito-total").textContent = pesos(tienda.precio * carrito.length);
  }

  function abrir() {
    $("carrito-error").hidden = true;
    $("carrito-ejemplo").hidden = !!tienda.servidor;
    $("carrito-pagar").textContent = tienda.servidor ? "Pagar con Mercado Pago" : "Simular el pago";
    if (!dialogo.open) dialogo.showModal();
  }
  flotante.addEventListener("click", abrir);
  $("carrito-cerrar").addEventListener("click", () => dialogo.close());
  $("carrito-seguir").addEventListener("click", () => dialogo.close());
  dialogo.addEventListener("click", e => { if (e.target === dialogo) dialogo.close(); });   // tocar afuera
  dialogo.addEventListener("keydown", e => e.stopPropagation());                            // que Escape o las flechas no muevan el visor de atrás

  $("carrito-form").addEventListener("submit", async e => {
    e.preventDefault();
    const boton = $("carrito-pagar"), error = $("carrito-error");
    if (!tienda.servidor) { location.href = "compra/?simular=" + carrito.map(encodeURIComponent).join(","); return; }
    error.hidden = true;
    boton.disabled = true;
    const antes = boton.textContent;
    boton.textContent = "Abriendo Mercado Pago…";
    try {
      const r = await fetch(tienda.servidor + "/comprar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fotos: carrito, email: $("carrito-email").value.trim() }),
      });
      const datos = await r.json();
      if (!r.ok) throw Object.assign(new Error(datos.error), { visible: true });
      guardar(CLAVE_COMPRAS, [datos.clave, ...leer(CLAVE_COMPRAS, [])].slice(0, 10));
      location.href = datos.pagar;
    } catch (err) {
      error.textContent = err.visible ? err.message : "No se pudo abrir el pago. Revisá internet y probá de nuevo.";
      error.hidden = false;
      boton.disabled = false;
      boton.textContent = antes;
    }
  });
  // Volvieron con "atrás" desde Mercado Pago: el botón tiene que andar otra vez
  window.addEventListener("pageshow", e => {
    if (!e.persisted || !tienda) return;
    $("carrito-pagar").disabled = false;
    carrito = leer(CLAVE_CARRITO, []).filter(c => enVenta.has(c));
    pintar();
    if (dialogo.open) carrito.length ? abrir() : dialogo.close();
  });
})();
