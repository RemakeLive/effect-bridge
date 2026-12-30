# Regalos de TikTok LIVE en Effect Bridge

[Abre el editor web](https://remakelive.github.io/effect-bridge/). **Head turns** muestra a una persona que gira la cabeza. Debajo del vídeo puedes elegir [Heart Me](https://remakelive.github.io/effect-bridge/?gifts=7934) o [Cap](https://remakelive.github.io/effect-bridge/?gifts=6104) para probar el seguimiento facial, [Money Gun](https://remakelive.github.io/effect-bridge/?gifts=7168) para ver una animación sobre la pantalla o [Rose](https://remakelive.github.io/effect-bridge/?gifts=5655) para mostrar el icono. Cada selección reemplaza el regalo anterior.

Activa **Face → Landmarks · preview only** para ver la malla. En **Settings**, mueve la animación de Heart Me a **66 / 95** para ver cómo sigue la frente aunque el corazón quede congelado. **Play once** inicia el evento, **Loop** vuelve a la vista continua y **Clear** retira el regalo.

El navegador precarga cuatro iconos y tres paquetes desde el CDN de TikTok. Verifica el tamaño y el SHA-256 de cada descarga. Si alguna falla, pulsa **Retry** o sigue editando con los regalos disponibles. El seguimiento y la segmentación descargan sus modelos de Google al activarse. Tu vídeo se procesa en el navegador.

## Preparar el editor local

La instalación local añade [Hat and Mustache](http://127.0.0.1:8795/?gifts=6427), el directorio de regalos, la biblioteca de Studio y la salida de OBS.

Utiliza Bun 1.4.4, Rust 1.100+ y wasm-pack 0.15.0. Sigue los [pasos de instalación](docs/editor.md#run-locally) para preparar el destino WASM. Desde la raíz del repositorio, ejecuta los comandos en orden.

```sh
bun install --frozen-lockfile
bun run build
bun run models
bun run gifts
bun start
```

Abre el editor en [127.0.0.1:8795](http://127.0.0.1:8795/). Antes de iniciar el servidor o ejecutar las pruebas de navegador, vuelve a compilar con `bun run build` si cambiaste el código. El servidor utiliza `build/web/` para la aplicación y carga los archivos opcionales de `web/`. Si solo agregaste recursos, basta con recargar la página.

Para modificar los componentes Vue 3 con TypeScript, usa `bun run dev` y abre la URL que muestra Vite. Vize compila los componentes y WindRust genera los estilos de las clases de utilidad. Para trabajar con la salida de OBS, usa el servidor de `bun start`.

## Ver el seguimiento y la animación por separado en local

1. Abre uno de los regalos. **Head turns** reproduce en bucle un vídeo de 8,5 segundos con giros reales a ambos lados. **Portrait** deja una imagen fija. También puedes usar **Camera** u **Open media**.
2. En **Gifts**, activa **Landmarks · preview only** para ver los 478 puntos del rostro. El indicador **Yaw** bajo el vídeo estima el giro horizontal de la cabeza en grados. La malla y el indicador quedan fuera de la grabación y de OBS.
3. Para comprobar el anclaje, selecciona Heart Me y mueve la barra de **Gifts** hasta **66 / 95**. El corazón queda en ese fotograma y sigue la frente mientras la persona gira. **Resume** reanuda el regalo. Para comprobar la animación con la cabeza quieta, pausa el vídeo con el botón que está debajo de la imagen.
4. Al seleccionar un regalo puedes verlo continuamente. **Play once** lo reinicia, aplica su duración y retira la capa al terminar. **Keep preview** conserva la vista previa. **Remove** quita el regalo.
5. Abre **Source files & IDs** para consultar los archivos y los dos identificadores. El `giftId` identifica lo que se envió. El `primaryEffectId` identifica el paquete visual asociado. Una miniatura WebP sirve para el selector y puede ser el único recurso de un regalo.

## Buscar más regalos

Abre [Gifts → Directory](http://127.0.0.1:8795/directory.html). La [captura de Perú del 27 de diciembre de 2026](docs/gifts/README.md) es parcial. Contiene [893 regalos únicos](docs/gifts/primary.tsv), [109 referencias a variantes](docs/gifts/variants.tsv) y 825 efectos distintos con ficha. Puedes consultar los datos sin descargar las animaciones. **Supported** limita la lista a los cinco regalos reproducibles.

- [Face](http://127.0.0.1:8795/directory.html?filter=face) muestra 280 regalos cuyo efecto principal declara detección facial o el modelo `tt_face`. Los tres instalados son Heart Me, Cap y Hat and Mustache. Los otros 277 necesitan verificación visual.
- [Colors](http://127.0.0.1:8795/directory.html?filter=colors) reúne Sunglasses, Come On!, Sports Car, Private Jet, Motorcycle, Fireworks, Rose Hand y Paper Crane. Solo los dos primeros declaran modelos de rostro. Come On! tiene 46 opciones. El listado corto marca Perú (24513) como predeterminado y el selector completo marca Universal (24530).
- [Panel alternatives](http://127.0.0.1:8795/directory.html?filter=page) muestra el segundo ID de Heart Me (20019) y el de Songs of LIVE (235012). El editor solo reproduce el Heart Me estándar (2996). El ID alternativo no permite deducir qué personalización se verá.
- [Random](http://127.0.0.1:8795/directory.html?filter=random) muestra Travel with You y Lucky Airdrop Box. [Cross-screen](http://127.0.0.1:8795/directory.html?filter=cross-screen) muestra Umbrella of Love, Fiery Dragon y Rocky's Punch. Cada uno declara efectos para acción y reacción entre pantallas.
- Otros [21 candidatos de tipo 4](docs/gifts/candidates.tsv) proceden de fuentes externas. Dieciocho carecen de un ID de efecto verificable y tres tienen referencias históricas de 2022. Quedan fuera de los totales anteriores.

## Combinar dos regalos

En la [demostración de regalos simultáneos](http://127.0.0.1:8795/parallel.html), la gorra sigue la cabeza y Money Gun se reproduce sobre la pantalla. Selecciona **Heart Me** en **Face** y **Rose** en **Screen**. Cada botón **Clear** retira solo la capa de su fila. **Pause video** detiene el vídeo de la persona mientras sigue la animación de los regalos.

Con los modelos, los regalos y Chromium instalados, `bun run test:sdk --gifts` verifica las seis combinaciones posibles. `bun run test:burst` compara los dos modos con Cap y una ráfaga de 24 Rose, seguida de Heart Me con Money Gun. El informe `target/parallel-load.json` distingue los fotogramas sin render de los descartes del reproductor y mide el uso de memoria de JavaScript. Son eventos simulados sobre vídeo y recursos reales.

El [SDK web](docs/web-sdk.md#play-face-and-screen-gifts-together) activa este modo con `giftMode: "parallel"`. El editor y el exportador de MP4 conservan una sola capa de regalo a la vez.

## Qué contiene cada regalo

| Regalo                                                | ID de regalo | Efecto | Archivos dentro de `web/live-gifts/`                                     | Comportamiento                                                                                                   |
| ----------------------------------------------------- | -----------: | -----: | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| [Rose](http://127.0.0.1:8795/?gifts=5655)             |         5655 |      0 | `5655.webp`                                                              | Tipo 1. Aparece el icono durante 1 s. Esta entrada del catálogo carece de efecto facial.                         |
| [Heart Me](http://127.0.0.1:8795/?gifts=7934)         |         7934 |   2996 | `7934/000.png` a `7934/094.png`                                          | Tipo 4. El corazón animado sigue la frente. Si falta el rostro se reproduce en una posición fija de la pantalla. |
| [Cap](http://127.0.0.1:8795/?gifts=6104)              |         6104 |  24243 | `cap.bin`, `cap-occluder.bin`, `cap.jpg`                                 | Tipo 4. La gorra 3D gira con la cabeza. El evento normal dura 3 s.                                               |
| [Money Gun](http://127.0.0.1:8795/?gifts=7168)        |         7168 |   7839 | `7168.mp4`                                                               | Tipo 2. Vídeo de pantalla con 116 fotogramas a 30 fps, unos 3,87 s. No requiere rostro.                          |
| [Hat and Mustache](http://127.0.0.1:8795/?gifts=6427) |         6427 |  90250 | `hat.bin`, `hat-occluder.bin`, `hat.png`, `mustache.bin`, `mustache.png` | Tipo 4. El sombrero vaquero y el bigote son dos piezas de la misma escena 3D. El evento normal dura 3 s.         |

**Heart Me** usa los 95 PNG del [paquete original de TikTok](https://sf16-webcast.tiktokcdn.com/obj/maliva/webcast-va/9157439753e8120d06b044bb59ef5bf9.zip). Los primeros fotogramas son transparentes. La vista previa recorre toda la secuencia en unos 3,17 s. El evento estándar dura 3000 ms y abarca los índices 0 a 89 a 30 fps. La frecuencia de la pantalla o del vídeo exportado determina cuántos fotogramas llegan a verse.

**Money Gun** guarda el color a la izquierda y la máscara de transparencia a la derecha. Si abres el MP4 directamente verás las dos mitades. El editor las combina con WebGL. El evento termina al finalizar el vídeo, aunque la duración del catálogo sea 1000 ms.

**Los dos sombreros** usan la geometría y las texturas extraídas de sus escenas. La malla `occluder` representa la cabeza y oculta las partes que quedan detrás de ella. La pose de MediaPipe mueve las piezas en tiempo real. Si se pierde la cara, las piezas se ocultan. Su iluminación y posición pueden diferir de LIVE Studio.

## De dónde salen los archivos

El [catálogo local](web/tiktok-gifts.json) guarda los IDs, las URL del CDN y las sumas SHA-256 de los archivos. Los datos se contrastaron con la [lista pública de regalos](https://raw.githubusercontent.com/antiops/tiktok-trending-data/main/live-gift-details.json), el [catálogo de TikTok](https://webcast.tiktok.com/webcast/gift/list/?aid=1988&app_language=en&device_platform=web&room_id=7300000000000000001) y la [ficha de efecto de Heart Me](https://webcast.tiktokv.com/webcast/assets/effects/?aid=8311&effect_ids=2996&effect_sdk_version=21.7.0&video_types=h264%2Cwebm_480p%2Cwebm_480p_lowfps). El catálogo puede cambiar según la región y la fecha.

Al ejecutar `bun run gifts`, el [instalador](scripts/setup-gifts.ts) verifica el contenido descargado, guarda los ZIP originales en `target/probes/common/<effectId>.zip` y prepara los recursos para el navegador en `web/live-gifts/`. Ambas rutas son locales y están excluidas de Git. Los paquetes de cámara de **Studio library** se importan por separado con `bun run import`. Un paquete de cámara por sí solo no identifica un regalo de LIVE.

## Qué aporta tiktok-signer

El [decodificador de eventos](https://github.com/RemakeLive/tiktok-signer/blob/f8894ebab9fcaa58d263e84e4498c9ff3f4d6280/packages/tiktok-live/src/events.ts#L419-L499) ya extrae `giftId`, `giftType`, `primaryEffectId`, `colorEffectId` y `duration` cuando el mensaje los incluye. También puede traer un enlace, una suma MD5, variantes de vídeo y referencias a componentes. Para ciertos paquetes personalizados solo expone recuentos e identificadores. El evento normalizado por sí solo no garantiza que esté disponible toda la escena.

La [consulta de catálogo](https://github.com/RemakeLive/tiktok-signer/blob/f8894ebab9fcaa58d263e84e4498c9ff3f4d6280/crates/ttl-sign-core/src/room.rs#L325-L384) conserva el efecto principal y la duración desde el [PR #28](https://github.com/RemakeLive/tiktok-signer/pull/28), ya integrado en `main`. La prueba `bun run test:signer` usa esa revisión (`f8894eb`). Verifica el catálogo y reproduce mensajes protobuf de prueba para los 893 regalos y las 80 opciones de color. Las opciones se toman de las tablas de TikTok por separado. La prueba visual en el navegador cubre los cinco regalos instalados.

La división recomendada es que **tiktok-signer** entregue eventos y referencias de recursos, y que **Effect Bridge** verifique, guarde y reproduzca los archivos con Rust/WASM, MediaPipe y WebGL. Así el cliente de eventos puede funcionar también sin GPU. El editor selecciona recursos instalados y evita descargar enlaces arbitrarios de un evento o ejecutar scripts de paquetes.

### Probar un evento

En la consola del editor, este ejemplo reproduce el Heart Me estándar una sola vez.

```ts
await window.effectBridge.playSignerGift({
  type: "gift",
  giftId: "7934",
  giftType: 4,
  primaryEffectId: "2996",
  duration: 3000,
});
```

También puedes usar **Gifts → Replay signer JSON** con `target/probes/events/7934.json`, generado por `bun run test:signer`. La prueba usa el decodificador real y mensajes de prueba construidos con datos del catálogo. No se conectó a una sala LIVE.

Si tu aplicación ya tiene un emisor con métodos `on` y `off` en la misma página, usa `const desconectar = window.effectBridge.bindSigner(emisor)`. Llama a `desconectar()` para dejar de escuchar. Si el emisor está en otro proceso, inicia desde allí el [servidor local de eventos](docs/live.md) con `startEditor({ gifts: live, assetsRoot })`, importado de `@remakelive/effect-bridge/node`. Al usar el paquete instalado, `assetsRoot` permite indicar la ruta de la carpeta `web/` donde preparaste los modelos y regalos. El editor recibe los campos necesarios para elegir el regalo por un canal local y separado de OBS. Para ensayarlo sin una cuenta, ejecuta `bun examples/live.ts`, abre el enlace privado que imprime y pulsa Enter en la terminal. El editor no abre una sesión de TikTok.

El [adaptador](web/signer.ts) acepta campos de Rust y JavaScript. Ignora el historial, da prioridad a la variante de color y rechaza tipos o efectos incompatibles y composiciones personalizadas no instaladas. Si llega un `colorId` y el decodificador solo aporta el efecto principal, se omite la selección. Ninguno de los cinco regalos instalados confirma esa combinación. En el editor, cada evento aceptado sustituye la capa actual.

## OBS, exportación y pruebas

Para exportar vídeos o ejecutar las pruebas, instala FFmpeg con ffprobe, ejecuta `bun run build` y prepara Chromium con `bunx playwright install chromium`.

- Para OBS, usa **OBS output**, copia la URL generada y añádela como **Fuente de navegador**. Activa **Transparent layer only** para enviar únicamente el regalo. Conserva el editor abierto y visible. Si superpones el resultado a otra captura, alinea la relación de aspecto, el recorte y el espejo de ambas fuentes.
- Para probar con tus propias grabaciones en lugar de los archivos incluidos (`web/head-turns.mp4` y `web/portrait.jpg`), graba en OBS como siempre (**Start Recording** y, si quieres foto, **Screenshot**) y conviértelos con `bun run obs-media --photo "/ruta/captura.png"` (toma la grabación más reciente de OBS) o `bun run obs-media --video "/home/meme/2026-12-29 18-30-00.mp4" --start 3 --seconds 9`. Con lienzo vertical usa `--fit pad` para no recortar el encuadre. El script deja el H.264 768 × 432 a 12 fps y el JPEG 1280 × 720 que espera el editor, guarda copia de los originales en `target/test-media-backup/` y `bun run obs-media --restore` los recupera. Con `--frame-at 0.5` la foto se saca del mismo vídeo, sin captura aparte. Después ejecuta `bun run build`. Si solo quieres usar un archivo una vez, sin reemplazar los de prueba, usa **Open media** en el editor.
- El último regalo previsualizado se guarda en el navegador y se restaura al reabrir el editor, en lugar del vídeo original sin efecto. Al activar el seguimiento facial o los landmarks sin regalo se selecciona el guardado (o Cap 6104 si no hay ninguno). Los regalos en directo no cambian esa selección, y **Remove**/**Clear** la olvida a propósito.
- Para exportar un ejemplo, ejecuta `bun run render web/head-turns.mp4 presets/heart-me.json heart-me.mp4`. El preset mantiene la capa durante el vídeo.
- `bun run test:turns` analiza el vídeo completo. En la prueba local hubo detección en 162 de 162 fotogramas, sin reintentos. El giro estimado fue de −34° a +42°. La prueba también comprueba que un fotograma vacío borre la detección. Mide continuidad en este vídeo, sin certificar la precisión del ajuste en otras caras o cámaras.

El vídeo y la foto de prueba son una grabación propia de nglmercer realizada en OBS el 2026-12-29 (13,5 s); la foto es el frame de 0,5 s. Ambos archivos son © 2026 nglmercer y se distribuyen con el repositorio bajo la licencia MIT: conserva este crédito al compartirlos. El vídeo se entrega sin audio, a 768 × 432 y 12 fps.
