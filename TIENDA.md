# 🛒 Tienda de fotos digitales (para Pablo)

La gente elige fotos en el sitio, paga con Mercado Pago y las descarga en tamaño
original y sin marca de agua. La plata entra directo en la cuenta de Mili.

| Parte | Dónde está | Qué hace |
|---|---|---|
| Tienda y carrito | `js/tienda.js`, `compra/` | lo que ve quien compra |
| Datos | `tienda.json` (se edita desde el panel) | precio y fotos a la venta |
| Servidor | `servidor/` (Cloudflare Workers) | arma el pedido, confirma el pago, entrega las fotos |
| Originales y pedidos | depósito privado de Cloudflare (KV) | nunca pasan por GitHub, que es público |

Mientras `"servidor"` esté vacío en `tienda.json`, la tienda **solo se ve en el sitio
de prueba** y el pago es una simulación.

> 🔒 **La clave de Mercado Pago (Access Token) no se pega en el chat, ni en un mail, ni en
> este repo.** Solo se copia de Mercado Pago a Cloudflare.

## 1 · Mercado Pago (con la cuenta de Mili)

1. Entrar a https://www.mercadopago.com.ar/developers/panel/app con el usuario de Mili.
2. **Crear aplicación** (por ejemplo «WildMilu»), para pagos online con **Checkout Pro**.
   Si pregunta qué API, elegir **Orders**.
3. Abrir la aplicación, poner el selector de arriba en **Prueba** y entrar en **Credenciales**.
   Ahí está el **Access Token de prueba**: se usa en el paso 2.

## 2 · Cloudflare

1. Crear una cuenta gratis en https://dash.cloudflare.com/sign-up
2. **Workers & Pages → Create application → GitHub** → repo `wildmilu.github.io`.
3. Configurar: **nombre** `wildmilu-tienda` (tiene que ser ese), **carpeta raíz** `servidor`,
   **rama** `dev` (al abrir la tienda real se cambia a `main`). Después, **Save and Deploy**.
4. En el Worker ya creado: **Settings → Variables and Secrets → Add** → tipo **Secret**,
   nombre `MP_TOKEN`, valor: el Access Token de prueba.
5. Copiar la dirección del Worker (termina en `.workers.dev`). **Esa sí se puede pasar por el
   chat:** va en `"servidor"` de `tienda.json`, sin barra al final.

## 3 · Probar sin plata real

Con el Access Token de prueba, abrir el sitio de prueba en una ventana de incógnito y comprar
con una tarjeta de prueba de Mercado Pago. Antes, Mili tiene que subir al menos una foto
original desde el panel de prueba (**Tienda → Editar → Vender**).

## 4 · Abrir la tienda de verdad

- [ ] Precio definitivo y fotos originales cargadas.
- [ ] Consultar a un contador por la facturación.
- [ ] En Cloudflare, cambiar `MP_TOKEN` por el Access Token de **producción**.
- [ ] En `servidor/wrangler.jsonc`, cambiar `SITIO` a `https://wildmilu.github.io`, y la rama del Worker a `main`.
- [ ] Pasar los cambios de `dev` a `main`.
- [ ] Hacer una compra real de una foto y devolverla desde Mercado Pago.

## Para tener en cuenta

- **Límites del plan gratis:** 1 GB en total y 25 MB por foto (unas 125 fotos de 8 MB).
- **El link de descarga dura 7 días** desde que se confirma el pago. Se renueva desde el panel.
- **No se mandan mails:** al pagar, quien compra vuelve a su página de descarga. Si la pierde,
  Mili ve la venta en el panel y le pasa el link.
- El panel usa la misma llave de siempre para subir originales y ver ventas: el servidor le
  pregunta a GitHub si esa llave corresponde a alguien que puede editar el sitio.
- Si se devuelve un pago en Mercado Pago, la descarga se corta la próxima vez que se revise
  esa compra (al abrir su página).

Pruebas del servidor: `cd servidor && node --test`
