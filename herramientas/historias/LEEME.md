# Historias de Instagram: «La mejor ave de 2026»

Genera la portada, el cuadro del torneo, los duelos de cada ronda y la historia de la ganadora (1080×1920).

Preparación (una vez):
1. Clonar la rama `main` del sitio en `herramientas/historias/repo` (de ahí salen fotos.json, las fotos y las tipografías).
2. `pip install pillow fonttools brotli` y convertir `repo/fonts/*.woff2` a `.ttf` en `fuentes/`.

Uso: `python3 historias.py` → las imágenes quedan en `salida/`.

`seleccion.json`:
- `aves`: las 16, en orden de duelos (1 vs 2, 3 vs 4…).
- `ganadores`: una lista por ronda jugada, con las que pasaron. Con cada ronda nueva se generan el cuadro actualizado y los duelos que siguen.
- `votos_final`: texto de la ganadora (ej. "con el 58 % de los votos").
- `ajustes`: por ave, otra foto (`src`), recorte (`foco`, `zoom`, `zoom_circulo`) o lado del cartel (`placa`).
- `fotos_final`: otra foto (con sus ajustes) para las finalistas: se usa en la final, en su lugar del cuadro y en la historia de la ganadora.
