# Licencias y atribución de terceros

## 0 A.D. y Pyrogenesis

0 A.D., su motor Pyrogenesis y los recursos del juego proceden de
[Wildfire Games](https://www.wildfiregames.com/). El wrapper mantiene una
[serie de modificaciones](0ad-patches/README.md) sobre la revisión
`62e116340ea785bdd24d338c2a6deaf1ecf9b51a` del
[repositorio de 0 A.D.](https://gitea.wildfiregames.com/0ad/0ad).
El [aviso de licencias de esa revisión](licencias/0ad-LICENSE.md) asigna
las licencias por ruta.
Los avisos específicos de cada archivo también aplican a los fragmentos
incluidos en los parches.

- El código del motor y los scripts y datos del juego suelen usar
  [GPL versión 2 o posterior](licencias/0ad-GPL-2.0.txt).
  `source/lib/` y los módulos Lua de Premake tienen
  [aviso MIT](licencias/0ad-MIT.txt). Los archivos con avisos específicos
  conservan sus términos.
- Los XML de arte del mod público en `wasm-libs/visual-assets/` están
  cubiertos por el [aviso de arte del mod público](licencias/0ad-arte-public.txt)
  de Wildfire Games, bajo [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
  Las capturas muestran la interfaz y el arte de 0 A.D. con las
  modificaciones del port. Los datos JSON de simulación copiados del mod
  público siguen el aviso de `binaries/data/`.
- `spikes/44-opciones-alfa/interfaz.patch` modifica la GUI del mod público.
  Los parches del Spike 33 modifican su código de IA. Los avisos del árbol
  upstream cubren el código upstream reproducido en esos diffs.

## SpiderMonkey 128.13.0 ESR

`wasm-libs/sm-include/` contiene encabezados del build WASM de SpiderMonkey
y encabezados de terceros incluidos por ese build. Los archivos con aviso
Mozilla usan [MPL 2.0](licencias/MPL-2.0.txt). Se conservan los avisos
específicos de los archivos, incluidos los de `mozilla/Decimal.h` (Google),
`mozilla/Span.h` (Microsoft) y `mozilla/ThreadSafety.h` (WebRTC).

| Componente | Aviso |
|---|---|
| double-conversion | [BSD](licencias/double-conversion.txt) |
| function2 | [Boost Software License 1.0](licencias/function2-Boost-1.0.txt) |
| encoding_rs | [Apache 2.0](licencias/encoding_rs-Apache-2.0.txt) o [MIT](licencias/encoding_rs-MIT.txt) |
| WebRTC (`mozilla/ThreadSafety.h`) | [Licencia BSD de tres cláusulas](licencias/WebRTC-LICENSE.txt), [aviso de patentes](licencias/WebRTC-PATENTS.txt) y [autores de WebRTC](https://github.com/mozilla/gecko-dev/blob/addf814b522b32706bb5cb6f61295beafbd7bcc1/third_party/libwebrtc/AUTHORS) |
| fdlibm | Aviso de Sun Microsystems en `fdlibm.h` y [aviso del directorio fuente distribuido por Mozilla](licencias/fdlibm.txt) |

Los avisos de WebRTC son los que incluía Mozilla cuando importó el
[encabezado para las anotaciones de seguridad de hilos](https://github.com/mozilla/gecko-dev/commit/addf814b522b32706bb5cb6f61295beafbd7bcc1).
El encabezado distribuido coincide con la [revisión de Mozilla del 21 de septiembre de 2023](https://github.com/mozilla/gecko-dev/blob/194571f4791a965c5ca760e802d75d89ad999f8f/mfbt/ThreadSafety.h).

## libxml2 2.12.10

`wasm-libs/downloads/libxml2-2.12.10.tar.xz` es el archivo de fuentes
publicado por GNOME. Su SHA-256 coincide con el
[manifiesto oficial](https://download.gnome.org/sources/libxml2/2.12/libxml2-2.12.10.sha256sum).
El [aviso Copyright del tarball](licencias/libxml2-2.12.10.txt) acredita
a Daniel Veillard y remite a los avisos específicos de archivos como
`dict.c`, `list.c` y los de Trio. El archivo de fuentes conserva esos
avisos.

## Contribuciones propias del wrapper

La [licencia del port](LICENCIA.md) detalla los términos de las
contribuciones originales y la atribución de las capturas.
