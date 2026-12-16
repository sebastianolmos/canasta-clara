# Canasta Clara

Compara precios promedio de alimentos en Chile, consulta códigos de barras y arma una lista de compras privada. La muestra contiene 44 presentaciones y 88 precios de ODEPA para feria libre y supermercado en el sector Centro de la Región Metropolitana, del 7 al 11 de diciembre de 2026. Los promedios históricos pueden diferir de los precios y la disponibilidad de cada local.

## Probar en línea

[Abrir Canasta Clara](https://canasta-clara.onrender.com) · [Documentación de la API](https://canasta-clara-api.onrender.com/docs)

La demo permite explorar el histórico de nueve regiones. Tras un período de inactividad, la API puede tardar varias decenas de segundos en responder. Mientras tanto, puedes editar la muestra. La comparación necesita conexión. Si aparece **Reintentar**, úsalo para conectar sin perder la lista.

Prueba la [canasta de ejemplo](#comparar-y-comprar) para comparar presupuestos y probar el marcado de productos.

## Inicio rápido local

Necesitas Docker con Compose y contenedores Linux, con los puertos 5173 y 8000 libres. Desde la raíz del repositorio ejecuta

```sh
docker compose up --build
```

La primera compilación requiere internet para descargar imágenes y dependencias. Los datos vienen en [sample.json](data/sample.json). No necesitas crear un archivo de configuración, instalar Python o Node en tu equipo ni tener cuentas externas.

Abre [Canasta Clara](http://localhost:5173) cuando arranque el servicio web. Puedes editar la muestra mientras conecta la API.

1. Busca «papa» y abre la ficha Asterix de primera. Compara los rangos y promedios por kilo de feria ($1.100) y supermercado ($2.153).
2. Agrega la de feria y pulsa +. El subtotal para dos kilos es $2.200. Abre **Opciones**, ingresa 1250 como precio personal y recarga la página. Debes conservar los dos kilos y el subtotal de $2.500.
3. En **Ajustar filtros** elige Tarapacá y usa «Ingreso manual». Las 16 regiones admiten productos propios. Los artículos sin precio quedan pendientes y se excluyen del subtotal.
4. En «Código de barras» consulta `7800159081409`. Si hay conexión con Open Food Facts verás los datos disponibles de la etiqueta. Prueba también `0000000000000` como ejemplo de código desconocido. Puedes completar el nombre, presentación y precio localmente. Si el servidor admite aportes, puedes usar la mediana colaborativa cuando existan al menos cinco orígenes vigentes en la región o compartir por separado un precio observado con consentimiento explícito.

La lista y sus precios se guardan en el almacenamiento local del navegador para este sitio. Las pestañas del mismo perfil sincronizan la lista. Si dos cambios se contradicen, revisa la versión guardada. Para una edición en conflicto puedes agregar tu versión como otra línea. Al cambiar la lista debes volver a comparar. Cambiar de región conserva las líneas con su origen. Quitar una línea borra también su precio personal. Si borras los datos del sitio se pierde la lista.

| Dirección | Resultado esperado |
| --- | --- |
| [Estado](http://localhost:8000/api/health) | `{"status":"ok"}` con acceso al catálogo |
| [Catálogo](http://localhost:8000/api/catalog) | Zona, período, fuente y 44 registros en `items` |
| [Cobertura](http://localhost:8000/api/coverage) | Sectores, canales y semanas con observaciones |
| [Búsqueda](http://localhost:8000/api/catalog?q=limon&page=1&size=2) | Dos de tres presentaciones de limón en la muestra |
| [Swagger UI](http://localhost:8000/docs) | Consulta y ejecución de la API |
| [OpenAPI](http://localhost:8000/openapi.json) | Esquema de la API |

Usa Ctrl+C para detener los servicios en primer plano. Para trabajar en segundo plano y comprobar la persistencia, ejecuta

```sh
docker compose up -d --wait
docker compose ps
docker compose exec db psql -U postgres -c "SELECT (SELECT count(*) FROM catalog.products) AS products, count(*) AS prices FROM catalog.prices"
docker compose down
docker compose up -d --wait
docker compose exec db psql -U postgres -c "SELECT (SELECT count(*) FROM catalog.products) AS products, count(*) AS prices FROM catalog.prices"
```

Los tres servicios deben aparecer como saludables y ambas consultas deben devolver 44 y 88. El volumen de PostgreSQL se conserva al ejecutar `down`. **La opción `down -v` elimina los datos del proyecto**. Si falla la carga inicial revisa `docker compose logs db`, corrige la causa y usa un volumen nuevo.

## Instalar y usar sin conexión

Abre la versión compilada en HTTPS o en [localhost:5173](http://localhost:5173) con Docker. En Chrome, usa la opción de instalación de la barra de direcciones o **Más → Transmitir, guardar y compartir → Instalar página como aplicación**. Luego puedes abrir Canasta Clara desde el lanzador del sistema. También funciona sin instalarla, una vez que el navegador termine de guardar los archivos del sitio durante una visita conectada. [Ayuda de Chrome](https://support.google.com/chrome/answer/9658361?hl=es).

Para probarlo, agrega un producto desde el catálogo a tu lista personal, activa **Sin conexión** en la pestaña **Red** de las herramientas de desarrollo y recarga. En **Marcar productos** marca un producto y vuelve a recargar. La marca debe conservarse. Al volver a activar la red, comprueba que el catálogo vuelve a cargar y desaparece el aviso de muestra local.

Sin conexión puedes consultar y editar tu lista, usar el checklist y ver tu historial. El subtotal usa los precios personales y las referencias que guardaste. La muestra incluida lleva su fecha y zona. El catálogo completo, la evolución de precios, la comparación de canastas, la consulta de códigos y los aportes necesitan el servidor. Para compartir un precio, abre el formulario y confirma el envío con conexión.

Cuando aparezca **Actualización lista**, cierra todas las pestañas y ventanas de Canasta Clara y vuelve a abrirla. La nueva versión conserva los datos locales. La apertura offline depende de que el navegador mantenga esos datos y los archivos del sitio.

## Configuración e histórico opcional

Para una base administrada, sigue la [guía de carga y acceso de lectura](data/README.md#base-administrada). La API usa hasta cuatro conexiones por proceso y espera hasta tres segundos por una libre. Los volúmenes locales existentes conservan su configuración.

[.env.example](.env.example) documenta las opciones. Compose usa valores locales de desarrollo y mantiene PostgreSQL dentro de su red. Usa el nombre de host `localhost` en el navegador para coincidir con el origen permitido.

| Variable | Uso |
| --- | --- |
| `CATALOG_MODE` | `sample` por defecto o `full` al crear un volumen |
| `WEB_ORIGIN` | Origen único permitido por CORS, con esquema y sin ruta, por defecto `http://localhost:5173` |
| `VITE_API_URL` | URL pública de la API sin barra final, por defecto `http://localhost:8000`. Recompila el sitio tras cambiarla |
| `DATABASE_URL` | Conexión privada de lectura (`reader`) de FastAPI al catálogo ODEPA mediante `postgresql+psycopg://` |
| `COMMUNITY_PRICES_ENABLED` | `false` por defecto fuera de Compose (`true` en desarrollo local). Habilita consultas y aportes colaborativos |
| `COMMUNITY_DATABASE_URL` | Conexión separada con permisos mínimos (`community_app`) para `community.price_reports` cuando los precios colaborativos están habilitados |
| `COMMUNITY_HMAC_SECRET` | Secreto de al menos 16 caracteres para derivar seudónimos de red (`HMAC-SHA256`) sin guardar direcciones IP |
| `PRICE_REPORT_REQUESTS_PER_MINUTE` | Cuota de escritura por IP para `POST /api/price-reports`, por defecto 5 |
| `PORT` | Puerto del contenedor independiente de la API, por defecto 8000 |
| `OFF_USER_AGENT` | Identificador de la aplicación para Open Food Facts. En un despliegue propio configura nombre, versión y correo de contacto del servicio |

La consulta de etiquetas usa la [API v3 de Open Food Facts](https://openfoodfacts.github.io/openfoodfacts-server/api/) bajo demanda y sin clave. Solo se consulta el código. Los datos de [Open Food Facts](https://world.openfoodfacts.org/data) se ofrecen bajo ODbL y pueden estar incompletos. El catálogo y la lista funcionan sin ese proveedor.

Para usar el histórico, comprueba primero que tengas los [archivos preparados](data/README.md). Detén el proyecto de muestra con `docker compose down`. Crea un archivo local `.env.history` con una línea `CATALOG_MODE=full` y ejecuta

```sh
docker compose --env-file .env.history -p canasta-history up --build -d --wait
docker compose --env-file .env.history -p canasta-history exec db psql -U postgres -c "SELECT count(*) FROM catalog.prices"
```

El corte de referencia tiene 983.191 precios. La carga puede tardar varios minutos. Cuando esté disponible, elige región, sector, semana y canal para explorar la cobertura de nueve regiones. Cambiar el modo sobre un volumen inicializado conserva los datos anteriores. Para volver a la muestra ejecuta `docker compose --env-file .env.history -p canasta-history down` y luego el comando de inicio rápido.

## Pruebas y desarrollo

Para ejecutar Ruff y pytest con una muestra aislada, sin publicar puertos, usa

```sh
docker compose -p canasta-tests run --build --rm test
docker compose -p canasta-tests down
```

La imagen de pruebas incluye solo la muestra. La prueba opcional de integridad del histórico se ejecuta si los archivos están presentes al correr `python -m unittest discover -s tests` en la raíz con Python 3.11 o superior.

Para iterar sobre la interfaz con Node 24 y la API local, detén el servicio web antes de iniciar Vite.

```sh
docker compose stop web
docker compose up -d --wait api
cd frontend
npm ci
npm run lint
npm run build
npm run dev
```

El build valida TypeScript y genera `frontend/dist`. Con la aplicación de muestra iniciada mediante Docker Compose en localhost:5173, Google Chrome instalado y las dependencias instaladas con `npm ci`, ejecuta `npm run test:e2e` desde `frontend`. Si la muestra usa otro puerto, indica la URL del sitio en `E2E_URL`. Cada ejecución inicia una API temporal con cuotas propias sobre la misma base de muestra y la detiene al terminar. Los aportes sintéticos quedan en esa base. Playwright usa un perfil temporal, simula las consultas de etiquetas y comprueba la recuperación del catálogo, el flujo de compra y los totales del historial.

Después de `npm run build`, ejecuta `npm run test:pwa` desde `frontend` con Chrome instalado. La prueba levanta su propio sitio local, simula la API y comprueba la recarga offline, la reconexión y el paso a una segunda versión. Para volver al servidor Vite en el mismo origen tras probar la PWA, usa otro perfil de navegador o pulsa **Unregister** en **Application → Service Workers** y recarga. La baja del service worker conserva el almacenamiento de la lista.

GitHub Actions construye las imágenes, verifica HTTP y ejecuta las pruebas de Python antes y después de recrear los contenedores con el mismo volumen. Los casos que registran aportes usan códigos de prueba nuevos en cada ejecución para aislarlos de los datos que dejó la pasada anterior. El flujo usa PostgreSQL local con la muestra y funciona sin secretos de producción. Consulta la [configuración de Render](docs/architecture.md#despliegue-en-render) para conectar el histórico.

## Decisiones y alcance

- [Arquitectura, separación de servicios y privacidad](docs/architecture.md)
- [Modelo de optimización y ejemplos](docs/algorithms.md)
- [Fuentes, atribución, preparación y controles](data/README.md)

### Comparar y comprar

1. Pulsa **Probar con un ejemplo** en la portada o en **Cómo funciona**. La simulación usa un kilo de papa, tomate y manzana por producto en supermercado ($6.779). Conserva tu lista personal y se descarta al salir.
2. Autoriza el cambio a plátano en las opciones de la manzana y pulsa **Optimizar mi lista** con $4.300. Elige las tarjetas para revisar los cuatro perfiles. **Menor precio** propone plátano por un total de $4.050 (3,41 kg CO₂e). **Equilibrado** y **Menor huella** conservan la manzana por $4.250 (2,98 kg CO₂e).
3. Pulsa **Mantener mi lista** y vuelve a optimizar con $4.000. El mínimo es $4.050 y faltan $50. **Salir del ejemplo** vuelve a tu lista sin guardar comparaciones ni compras.
4. Para trabajar con tu lista personal, agrega referencias desde el catálogo. En **Opciones** puedes editar el precio, fijar el producto y canal o permitir sustituciones compatibles. Después de optimizar, pulsa **Aplicar cambios a mi lista** y luego **Marcar productos**. Al recargar, vuelve a entrar al marcado para ver las marcas guardadas.

También puedes priorizar el menor precio o la feria libre. Se comparan referencias de una misma zona y semana. Las líneas con precio personal se mantienen fijas y se descuentan del presupuesto en el dispositivo. Completa los precios pendientes antes de comparar. Si una referencia antigua carece de datos de origen, vuelve a agregarla desde el catálogo. La comparación requiere conexión con la API.

En [Swagger UI](http://localhost:8000/docs) abre `POST /api/optimizations`, pulsa **Try it out** y luego **Execute**. El ejemplo prioriza el ambiente y permite sustituir la manzana. Con `budget_clp` de 4300 la propuesta cuesta $4.250 y ahorra $2.529. Prueba 4100 para ver el cambio de fruta o 4000 para comprobar el faltante de $50.

### Revisar el historial

Usa **Guardar comparación** para conservar una propuesta sin cambiar la lista. **Aplicar cambios a mi lista** o **Aceptar solo este cambio** guardan la opción elegida como pendiente. Después de comprar, abre **Historial** y pulsa **Registrar compra realizada** en ese registro. Se registra la instantánea aceptada, aunque la lista actual haya cambiado o queden productos sin marcar. **Deshacer registro** revierte los totales y conserva la comparación.

El panel suma el ahorro estimado frente a la línea base y la variación de huella en las líneas comparables de las compras confirmadas. Puedes filtrar por fecha, ver las referencias guardadas y borrar registros. Los datos quedan en este navegador y se pierden al borrar el almacenamiento del sitio.

### Explorar la evolución de precios

Abre una presentación del catálogo y pulsa **Evolución semanal**. La consulta usa la zona de la ficha y revisa hasta 52 semanas, incluida la seleccionada en el catálogo. Puedes cambiar entre los canales disponibles en la ficha. Si hay una sola observación, verás su fecha y precio. Si hay varias, el gráfico muestra los promedios semanales de ODEPA por unidad de venta y permite acotar el período usando semanas con datos. **Ver tabla semanal** muestra fechas, importes y los huecos intermedios como **Sin observación**.

Con la muestra y la API local, busca papa Asterix. Verás un único precio semanal del 7 al 11 de diciembre de 2026, de $1.100 por kilo en feria libre o $2.153 en supermercado, e indicación de cobertura insuficiente para comparar años. Con el histórico opcional cargado, **Orientación estacional** compara semanas equivalentes de años anteriores mediante medianas cuando existen al menos 12 semanas con observaciones en dos o más años, distingue patrones repetidos de series estables y señala las limitaciones históricas sin prometer precios futuros.

### Explorar resultados y alternativas

En Opciones autoriza cada variedad por separado. La comparación muestra el gasto en feria sobre referencias ODEPA y el costo de priorizar la huella. Consulta el historial para ver el neto mensual, el acumulado y la variación ambiental de las compras registradas. En Evolución semanal usa el deslizador para consultar cada semana. Junto a la consulta por código, **Ver ejemplo de precios colaborativos** muestra una mediana ficticia sin guardar aportes.

## Uso de IA

Se usó Codex como apoyo en la revisión del diseño, la implementación, la documentación y el despliegue. La validación de la aplicación incluyó pruebas automatizadas y comprobaciones locales y en la demo pública. Para el historial y su panel, Codex implementó la interfaz y el almacenamiento local, documentó sus límites y verificó los recorridos en Chrome contra la muestra local. También implementó la sincronización entre pestañas, los avisos de compra y disponibilidad de aportes, y las pruebas de concurrencia y visibilidad del historial.

Para la evolución semanal, Codex implementó la consulta y la vista del catálogo, actualizó la documentación y ejecutó las verificaciones locales del incremento. Para la planificación temporal y orientación estacional, y para el sistema opcional de precios colaborativos por código de barras (migración aislada, seudonimización por HMAC, cálculo de medianas con umbral de cobertura e integración con referencias fijas), Antigravity diseñó e implementó los módulos de dominio, la API y la interfaz, documentó sus límites y ejecutó las pruebas automatizadas y en navegador local.

Para la aplicación instalable y el uso sin conexión, Codex diseñó e implementó el ciclo de la caché, el estado de conexión y la recuperación del catálogo. También documentó sus límites y verificó el flujo en Chrome.

Codex implementó la comparación de perfiles, la simulación temporal, la edición compacta y el registro reversible. La validación local incluye pruebas de equivalencia con el cálculo individual y recorridos de navegador.

Codex implementó las reglas por variedad, la explicación de perfiles, el resumen mensual, la demostración y las mejoras de catálogo. La validación automatizada incluye el contrato de permisos y la agregación de la muestra ficticia.
