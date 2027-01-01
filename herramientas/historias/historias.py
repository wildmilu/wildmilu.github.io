"""Moldes de historias de Instagram para votar "La mejor ave de 2026" (1080x1920)."""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps

AQUI = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(AQUI, "repo")
SALIDA = os.path.join(AQUI, "salida")
F = lambda n: os.path.join(AQUI, "fuentes", n)

W, H = 1080, 1920
CREMA = (247, 244, 236)
ARENA = (232, 224, 208)
VERDE = (47, 79, 62)
TERRACOTA = (193, 102, 63)
CARBON = (38, 34, 29)
GRIS = (102, 98, 89)
BLANCO = (255, 255, 255)


def playfair(t, peso=700):
    f = ImageFont.truetype(F("PlayfairDisplay.ttf"), t)
    try:
        f.set_variation_by_axes([peso])
    except Exception:
        pass
    return f


def poppins(t, peso="400", cursiva=False):
    return ImageFont.truetype(F(f"Poppins-{peso}{'-italic' if cursiva else ''}.ttf"), t)


def espaciado(d, xy, texto, fuente, color, esp, centrado=True):
    """Texto con letras separadas (para los títulos chiquitos en mayúscula)."""
    anchos = [d.textlength(c, font=fuente) for c in texto]
    total = sum(anchos) + esp * (len(texto) - 1)
    x, y = xy
    if centrado:
        x -= total / 2
    for c, a in zip(texto, anchos):
        d.text((x, y), c, font=fuente, fill=color)
        x += a + esp


def centrado(d, y, texto, fuente, color):
    d.text((W / 2, y), texto, font=fuente, fill=color, anchor="ma")


AJUSTES = {}   # src → {"foco": [x, y], "zoom": 1.0, "zoom_circulo": 1.0} (de seleccion.json)


FINAL = {}     # título → la misma ave con otra foto, para la final (de "fotos_final")
en_final = lambda ave: FINAL.get(ave["titulo"], ave) if ave else ave


def foto_en(caja, src, foco=(0.5, 0.45), circulo=False):
    """Recorta la foto para llenar la caja (sin deformar). Si el ave está chiquita
    en la foto, "zoom" acerca alrededor de "foco"."""
    x0, y0, x1, y1 = caja
    w, h = x1 - x0, y1 - y0
    img = Image.open(os.path.join(REPO, src)).convert("RGB")
    aj = AJUSTES.get(src, {})
    foco = tuple(aj.get("foco", foco))
    zoom = aj.get("zoom_circulo" if circulo else "zoom", aj.get("zoom", 1.0))
    if zoom > 1:
        iw, ih = img.size
        cw, ch = iw / zoom, ih / zoom
        cx = min(max(foco[0] * iw, cw / 2), iw - cw / 2)
        cy = min(max(foco[1] * ih, ch / 2), ih - ch / 2)
        img = img.crop((int(cx - cw / 2), int(cy - ch / 2), int(cx + cw / 2), int(cy + ch / 2)))
        foco = (0.5, 0.5)
    return ImageOps.fit(img, (w, h), Image.LANCZOS, centering=foco)


def redondear(img, radio):
    m = Image.new("L", img.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, *img.size), radio, fill=255)
    return m


def pegar_foto(lienzo, caja, src=None, etiqueta=None, foco=(0.5, 0.45), radio=36):
    chica = (caja[2] - caja[0]) < 400
    x0, y0, x1, y1 = caja
    w, h = x1 - x0, y1 - y0
    # sombra suave
    sombra = Image.new("RGBA", (w + 80, h + 80), (0, 0, 0, 0))
    ImageDraw.Draw(sombra).rounded_rectangle((40, 50, w + 40, h + 50), radio, fill=(38, 34, 29, 70))
    lienzo.alpha_composite(sombra.filter(ImageFilter.GaussianBlur(22)), (x0 - 40, y0 - 40))
    if src:
        img = foto_en(caja, src, foco).convert("RGBA")
    else:  # molde vacío
        img = Image.new("RGBA", (w, h), ARENA + (255,))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle((18, 18, w - 18, h - 18), radio - 12, outline=(200, 190, 170), width=4)
        d.text((w / 2, h / 2 - (14 if chica else 20)), etiqueta or "FOTO", font=poppins(30 if chica else 40, "500"), fill=(170, 160, 140), anchor="mm")
        d.text((w / 2, h / 2 + (26 if chica else 35)), "(foto acá)" if chica else "(poné la foto acá)", font=poppins(24 if chica else 28, "300"), fill=(170, 160, 140), anchor="mm")
    lienzo.paste(img, (x0, y0), redondear(img, radio))


def placa_nombre(lienzo, caja, nombre, especie, lado="izq"):
    """Nombre común + científico (siempre en cursiva) sobre la foto, abajo."""
    x0, y0, x1, y1 = caja
    w = x1 - x0
    d = ImageDraw.Draw(lienzo)
    fn, fe = playfair(50), poppins(30, "400", cursiva=True)
    wn = d.textlength(nombre, font=fn)
    we = d.textlength(especie, font=fe) if especie else 0
    pw = int(max(wn, we) + 64)
    ph = 136 if especie else 96
    px = x0 + 28 if lado == "izq" else x1 - 28 - pw
    py = y1 - 28 - ph
    placa = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    ImageDraw.Draw(placa).rounded_rectangle((0, 0, pw, ph), 24, fill=CREMA + (240,))
    lienzo.alpha_composite(placa, (px, py))
    d.text((px + 32, py + 16), nombre, font=fn, fill=VERDE)
    if especie:
        d.text((px + 32, py + 84), especie, font=fe, fill=GRIS)


def encabezado(lienzo, linea2):
    d = ImageDraw.Draw(lienzo)
    espaciado(d, (W / 2, 200), "LA MEJOR AVE DE 2026", poppins(30, "500"), TERRACOTA, 7)
    centrado(d, 246, linea2, playfair(54), VERDE)


def firma(lienzo, y=1700):
    d = ImageDraw.Draw(lienzo)
    w = d.textlength("Wild", font=playfair(40))
    t = w + d.textlength("Milu", font=playfair(40))
    x = W / 2 - t / 2
    d.text((x, y), "Wild", font=playfair(40), fill=VERDE)
    d.text((x + w, y), "Milu", font=playfair(40), fill=TERRACOTA)


def lienzo_base():
    return Image.new("RGBA", (W, H), CREMA + (255,))


# ---------------------------------------------------------------- historias
CAJA_A = (90, 345, 990, 865)
CAJA_B = (90, 1115, 990, 1635)


def duelo(a=None, b=None, ronda="Ronda 1 · Duelo 1", molde=False):
    lz = lienzo_base()
    encabezado(lz, ronda)
    pegar_foto(lz, CAJA_A, a and a["src"], "FOTO 1")
    pegar_foto(lz, CAJA_B, b and b["src"], "FOTO 2")
    lado = lambda ave, defecto: AJUSTES.get(ave["src"], {}).get("placa", defecto)   # si tapa al ave, del otro lado
    if a:
        placa_nombre(lz, CAJA_A, a["titulo"], a.get("especie"), lado(a, "izq"))
    if b:
        placa_nombre(lz, CAJA_B, b["titulo"], b.get("especie"), lado(b, "der"))
    d = ImageDraw.Draw(lz)
    # zona del medio: acá va la encuesta de Instagram
    if molde:
        d.rounded_rectangle((170, 915, 910, 1065), 28, outline=TERRACOTA, width=4)
        centrado(d, 950, "Acá va la encuesta", poppins(36, "500"), TERRACOTA)
        centrado(d, 1002, "(sticker de Instagram)", poppins(28, "300"), TERRACOTA)
    else:
        d.ellipse((W / 2 - 56, 934, W / 2 + 56, 1046), fill=TERRACOTA)
        d.text((W / 2, 990), "VS", font=playfair(48), fill=BLANCO, anchor="mm")
    firma(lz)
    return lz


def portada(aves, molde=False, mosaico=None):
    mosaico = mosaico or aves
    lz = lienzo_base()
    # mosaico de 6 fotos arriba
    celdas = [(60 + c * 330, 220 + r * 330, 60 + c * 330 + 300, 220 + r * 330 + 300) for r in range(2) for c in range(3)]
    for i, caja in enumerate(celdas):
        pegar_foto(lz, caja, None if molde else mosaico[i]["src"], f"FOTO {i + 1}", radio=30)
    d = ImageDraw.Draw(lz)
    espaciado(d, (W / 2, 950), "¿VOTAMOS?", poppins(34, "500"), TERRACOTA, 10)
    centrado(d, 1010, "La mejor ave", playfair(118), VERDE)
    centrado(d, 1150, "de 2026", playfair(118), VERDE)
    d.line((W / 2 - 80, 1340, W / 2 + 80, 1340), fill=TERRACOTA, width=4)
    centrado(d, 1380, f"{len(aves) if not molde else 'XX'} aves compartidas este año.", poppins(38, "300"), CARBON)
    centrado(d, 1434, "Una sola se lleva el título.", poppins(38, "300"), CARBON)
    centrado(d, 1530, "Votá en cada duelo", poppins(42, "500"), TERRACOTA)
    f = poppins(32, "300")
    texto = "deslizá para empezar"
    tw = d.textlength(texto, font=f)
    x = W / 2 - (tw + 60) / 2
    d.text((x, 1588), texto, font=f, fill=GRIS)
    ax, ay = x + tw + 16, 1612                     # flechita dibujada (la tipografía no la trae)
    d.line((ax, ay, ax + 40, ay), fill=GRIS, width=3)
    d.line((ax + 28, ay - 11, ax + 41, ay, ax + 28, ay + 11), fill=GRIS, width=3, joint="curve")
    firma(lz)
    return lz


def ganadora(ave=None, votos=None):
    lz = lienzo_base()
    d = ImageDraw.Draw(lz)
    espaciado(d, (W / 2, 200), "LA MEJOR AVE DE 2026", poppins(30, "500"), TERRACOTA, 7)
    centrado(d, 246, "¡Y la ganadora es…!", playfair(62), VERDE)
    caja = (90, 370, 990, 1250)
    pegar_foto(lz, caja, ave and ave["src"], "FOTO GANADORA")
    # cinta "1°"
    d.ellipse((850, 320, 1010, 480), fill=TERRACOTA, outline=CREMA, width=8)
    d.text((930, 402), "1°", font=poppins(64, "500"), fill=BLANCO, anchor="mm")
    nombre = ave["titulo"] if ave else "Nombre del ave"
    especie = ave.get("especie") if ave else "Nombre científico"
    centrado(d, 1300, nombre, playfair(84), VERDE)
    centrado(d, 1410, especie, poppins(40, "400", cursiva=True), GRIS)
    centrado(d, 1495, votos or "con el XX % de los votos", poppins(36, "300"), CARBON)
    centrado(d, 1565, "¡Gracias por votar!", poppins(42, "500"), TERRACOTA)
    firma(lz)
    return lz


def guardar(img, nombre):
    img.convert("RGB").save(os.path.join(SALIDA, nombre), quality=95)
    print("ok", nombre)



# ---------------------------------------------------------------- el cuadro
# Nombres cortos para que entren debajo de las fotitos del cuadro
CORTO = {"Lechucita de las vizcacheras": "Lechucita", "Cardenal copete rojo": "Cardenal",
         "New Zealand Bellbird": "Bellbird", "Carpintero real": "Carpintero", "Paradise Shelduck": "Shelduck",
         "Jilguero dorado": "Jilguero", "Picaflor cometa": "Picaflor", "Calandria real": "Calandria",
         "Chinchero grande": "Chinchero", "Espinero crestudo": "Espinero", "Zorzal chiguanco": "Zorzal",
         "Cotorra argentina": "Cotorra", "Lavandera blanca": "Lavandera", "Gallineta común": "Gallineta",
         "Bisbita pratense": "Bisbita", "Torcaza común": "Torcaza", "Paloma torcaz": "Paloma torcaz",
         "Loica común": "Loica", "Cuervo común": "Cuervo", "Masked lapwing": "Lapwing", "Pinzón Dorado Europeo": "Pinzón dorado"}
corto = lambda a: CORTO.get(a["titulo"], a["titulo"])


def circulo(lienzo, centro, r, ave=None, apagada=False, borde=CREMA, grosor=5):
    cx, cy = centro
    caja = (int(cx - r), int(cy - r), int(cx + r), int(cy + r))
    d = ImageDraw.Draw(lienzo)
    if ave:
        img = foto_en(caja, ave["src"], (0.5, 0.5), circulo=True)
        if apagada:  # perdió: en gris y más clarita
            img = ImageOps.grayscale(img).convert("RGB")
            img = Image.blend(img, Image.new("RGB", img.size, CREMA), 0.45)
        m = Image.new("L", img.size, 0)
        ImageDraw.Draw(m).ellipse((0, 0, *img.size), fill=255)
        lienzo.paste(img, caja[:2], m)
        d.ellipse(caja, outline=borde, width=grosor)
    else:  # todavía no se sabe
        d.ellipse(caja, fill=ARENA, outline=(205, 195, 175), width=3)
        d.text((cx, cy), "?", font=playfair(int(r * 0.9)), fill=(170, 160, 140), anchor="mm")


def cuadro(aves16, ganadores=(), titulo="El cuadro"):
    """aves16: las 16 en orden de duelos (1 vs 2, 3 vs 4…).
    ganadores: lista por ronda con los títulos de las que pasaron, ej:
    [[8 de octavos], [4 de cuartos], [2 de semis], [campeona]]."""
    lz = lienzo_base()
    d = ImageDraw.Draw(lz)
    por = {a["titulo"]: a for a in aves16}
    rondas = [list(aves16)]
    for lista in ganadores:
        rondas.append([por[t] for t in lista])
    # filas: arriba la mitad 1 (de afuera hacia el centro), abajo la mitad 2
    Y_ARRIBA = [325, 495, 635, 765]
    Y_ABAJO = [1595, 1425, 1285, 1155]
    R = [52, 50, 54, 60]
    CENTRO = 960
    LINEA = (196, 184, 160)

    def xs(n):  # n lugares repartidos en el ancho
        paso = W / n
        return [paso * (i + 0.5) for i in range(n)]

    def ave_en(ronda, mitad, i, n):
        """La que ocupa ese lugar en la ronda (None si no se jugó todavía)."""
        if ronda >= len(rondas):
            return None
        lista = rondas[ronda]
        k = mitad * n + i
        return lista[k] if k < len(lista) else None

    # campeona en el centro
    campeona = rondas[4][0] if len(rondas) > 4 else None
    for mitad, YS in ((0, Y_ARRIBA), (1, Y_ABAJO)):
        for ronda in range(4):
            n = 8 >> ronda          # lugares por mitad: 8, 4, 2, 1
            for i, x in enumerate(xs(n)):
                y = YS[ronda]
                # línea hacia el lugar de la ronda siguiente
                if ronda < 3:
                    xn, yn = xs(n // 2)[i // 2], YS[ronda + 1]
                else:
                    xn, yn = W / 2, CENTRO
                ymedio = (y + yn) / 2
                gano = ave_en(ronda + 1, mitad, i // 2, n // 2) if ronda < 3 else campeona
                esta = ave_en(ronda, mitad, i, n)
                color = TERRACOTA if (esta and gano and gano is esta) else LINEA
                ancho = 5 if color == TERRACOTA else 3
                d.line((x, y, x, ymedio), fill=color, width=ancho)
                d.line((x, ymedio, xn, ymedio), fill=color, width=ancho)
                d.line((xn, ymedio, xn, yn), fill=color, width=ancho)
    # fotos encima de las líneas
    for mitad, YS in ((0, Y_ARRIBA), (1, Y_ABAJO)):
        for ronda in range(4):
            n = 8 >> ronda
            for i, x in enumerate(xs(n)):
                esta = ave_en(ronda, mitad, i, n)
                siguiente = ave_en(ronda + 1, mitad, i // 2, n // 2) if ronda < 3 else campeona
                perdio = esta is not None and siguiente is not None and siguiente is not esta
                circulo(lz, (x, YS[ronda]), R[ronda], en_final(esta) if ronda == 3 else esta, apagada=perdio,
                        borde=TERRACOTA if (esta and siguiente is esta) else CREMA)
                if ronda == 0 and esta:   # nombre debajo (arriba) / encima (abajo)
                    ty = YS[0] + (R[0] + 10 if mitad == 0 else -R[0] - 34)
                    fl = poppins(19, "400")
                    tw = d.textlength(corto(esta), font=fl)
                    d.rectangle((x - tw / 2 - 4, ty - 2, x + tw / 2 + 4, ty + 26), fill=CREMA)   # tapa la línea
                    d.text((x, ty), corto(esta), font=fl, fill=GRIS if perdio else CARBON, anchor="ma")
    # centro
    circulo(lz, (W / 2, CENTRO), 108, en_final(campeona), borde=TERRACOTA, grosor=8)
    # a los costados: el título y en qué ronda va
    d.text((W / 2 - 150, CENTRO - 6), titulo, font=playfair(46), fill=VERDE, anchor="rs")
    d.text((W / 2 - 150, CENTRO + 14), "LA MEJOR AVE", font=poppins(22, "500"), fill=TERRACOTA, anchor="ra")
    d.text((W / 2 - 150, CENTRO + 44), "DE 2026", font=poppins(22, "500"), fill=TERRACOTA, anchor="ra")
    if campeona:
        arriba, abajo = "¡Ganó!", corto(campeona)
    else:
        jugadas = len(ganadores)
        arriba = ["Octavos", "Cuartos", "Semis", "Final"][jugadas]
        abajo = ["8 duelos", "4 duelos", "2 duelos", "1 duelo"][jugadas]
    d.text((W / 2 + 150, CENTRO - 6), arriba, font=playfair(46), fill=VERDE, anchor="ls")
    d.text((W / 2 + 150, CENTRO + 14), abajo, font=poppins(26, "400"), fill=GRIS, anchor="la")
    return lz


RONDAS = ["Octavos", "Cuartos", "Semifinal", "Final"]


def duelos_de_ronda(aves, ronda):
    """aves: las que juegan la ronda, en orden. Devuelve las historias de esos duelos."""
    n = len(aves) // 2
    for k in range(n):
        if n == 1:
            nombre = "La gran final"
        elif ronda == 2:
            nombre = f"Semifinal {k + 1}"
        else:
            nombre = f"{RONDAS[ronda]} · Duelo {k + 1} de {n}"
        yield k, duelo(aves[2 * k], aves[2 * k + 1], nombre)


if __name__ == "__main__":
    fotos = json.load(open(os.path.join(REPO, "fotos.json"), encoding="utf-8"))["fotos"]
    aves = [f for f in fotos if f.get("categoria") == "Aves" and "2026" in (f.get("fecha") or "")]
    por = {f["titulo"]: f for f in aves}
    os.makedirs(SALIDA, exist_ok=True)
    # Preselección: 16 aves, ya emparejadas (1 vs 2, 3 vs 4…). Mitad de arriba = duelos 1-4.
    SELECCION = json.load(open(os.path.join(AQUI, "seleccion.json"), encoding="utf-8"))
    for titulo, aj in SELECCION.get("ajustes", {}).items():   # otra foto o recorte para alguna ave
        por[titulo] = dict(por[titulo], src=aj.get("src", por[titulo]["src"]))
        AJUSTES[por[titulo]["src"]] = aj
    for titulo, aj in SELECCION.get("fotos_final", {}).items():
        FINAL[titulo] = dict(por[titulo], src=aj["src"])
        AJUSTES[aj["src"]] = aj
    aves16 = [por[t] for t in SELECCION["aves"]]
    ganadores = SELECCION.get("ganadores", [])
    destacadas = [por[t] for t in SELECCION.get("portada", SELECCION["aves"][:6])]

    guardar(portada(aves, mosaico=destacadas), "01-portada.png")
    guardar(cuadro(aves16, ganadores), f"02-cuadro-{RONDAS[min(len(ganadores), 3)].lower()}.png")
    ronda = len(ganadores)
    if ronda < 4:
        juegan = aves16 if ronda == 0 else [por[t] for t in ganadores[-1]]
        if ronda == 3:
            juegan = [en_final(a) for a in juegan]
        for k, img in duelos_de_ronda(juegan, ronda):
            guardar(img, f"03-{RONDAS[ronda].lower()}-duelo-{k + 1}.png")
    else:
        guardar(ganadora(en_final(por[ganadores[3][0]]), SELECCION.get("votos_final")), "04-ganadora.png")
    # Moldes vacíos
    guardar(portada(aves, molde=True), "molde-portada.png")
    guardar(duelo(molde=True, ronda="Ronda X · Duelo X"), "molde-duelo.png")
    guardar(ganadora(), "molde-ganadora.png")
