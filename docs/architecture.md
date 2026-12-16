# Arquitectura y decisiones

## Catálogo implementado

ODEPA aporta observaciones semanales. El importador normaliza unidades y asocia factores ambientales por categoría. PostgreSQL conserva tres entidades bajo el esquema catalog.

- markets identifica una combinación de región, sector y canal. No identifica una sucursal.
- products conserva descripción, variedad, calidad y presentación. El nombre base sirve para buscar.
- prices vincula un mercado y una presentación con una semana, un rango y un promedio en CLP.

El índice principal comienza con mercado y semana para recuperar candidatos antes de optimizar. Los identificadores numéricos son internos al corte. Para conservar selecciones entre actualizaciones, usar claves de negocio o una versión de catálogo y revalidar los artículos.

## Consulta de precios

`GET /api/coverage` agrupa las semanas observadas por región, sector y canal. Se excluyen mercados mayoristas y presentaciones cuyo paquete mínimo supera la cantidad cotizada. El catálogo es inmutable durante la ejecución. La API conserva la cobertura en memoria hasta reiniciar el proceso.

`GET /api/catalog` acepta `region_id`, `sector`, `week`, `channel`, `q`, `page` y `size`. Por defecto compara feria libre y supermercado de RM Centro en la semana del 7 de diciembre de 2026. Solo empareja observaciones de la misma presentación y fechas. Seleccionar un canal permite ver también los productos sin par. Las cotizaciones incluyen mínimos, máximos y promedios en CLP. Sin coincidencias se devuelve una lista vacía.

`region_id=0` consulta todas las regiones con datos en la semana indicada e ignora `sector`. En ese modo, `region` y `sector` de la respuesta general son nulos. Cada fila conserva `region_id`, `region` y `sector`. Una presentación puede repetirse en varias zonas con sus propias cotizaciones. Feria y supermercado se emparejan solo dentro de la misma zona y con las mismas fechas. La búsqueda y la paginación operan sobre las filas de zona y presentación, ordenadas por región, sector, categoría, descripción e identificador.

SQLAlchemy limita primero por semana y canal, y también por mercado si se consulta una zona concreta. La búsqueda por palabras sin tildes y la paginación se resuelven en Python sobre ese corte. La API devuelve 50 elementos por defecto y hasta 100 por página. La interfaz solicita 10. FastAPI valida las respuestas con Pydantic y publica el contrato en `/openapi.json`.

`GET /api/price-series` consulta los promedios semanales de una presentación exacta por `category`, `description` y `unit`, la clave de negocio de la tabla de productos. Requiere una región concreta (`region_id`), `sector`, `channel` y dos lunes inclusivos (`start` y `end`), con un máximo de 52 semanas. Aplica las mismas exclusiones mayoristas y de formato que el catálogo. La consulta reutiliza los índices y el rol de lectura existentes.

La respuesta incluye `source`, un elemento por lunes en `weeks` dentro del tramo `[start, end]` y el resumen multianual `seasonality`. Cada elemento de `weeks` contiene `week_start` y `observation`, con `week_end` y `mean_clp` cuando hay datos, o `null` cuando faltan. En la misma lectura, la API consulta hasta 260 semanas hacia atrás desde `end` y calcula en Python puro (`backend/seasonality.py`) las medianas por semana ISO equivalente, años cubiertos, semanas comparables y hasta cuatro semanas con ahorro estacional repetido. Una combinación válida sin filas devuelve todas las semanas vacías y `seasonality.status` en `insufficient_data`. Un rango invertido, demasiado largo o con fechas que no son lunes devuelve 422.

La ficha consulta 52 semanas hasta la seleccionada en el catálogo y usa la región y el sector de la fila, incluso desde **Todas las regiones**. Busca un canal por solicitud. Con una observación muestra importe y fechas. Con varias, el gráfico y la tabla usan como extremos la primera y la última semana con datos y conservan los huecos intermedios. El usuario puede acotar el período entre semanas observadas sin enviar otra solicitud. Debajo de la serie, **Orientación estacional** informa años, observaciones, semanas comparables, medianas o falta de evidencia, y aclara que las medianas nominales pasadas no garantizan precios futuros. La evolución requiere una conexión a la API y no escribe en el almacenamiento del navegador.

`GET /api/health` comprueba la lectura de al menos un precio. Los fallos de acceso a PostgreSQL producen HTTP 503 sin exponer la cadena de conexión. El navegador limita la espera a doce segundos por solicitud y reintenta la conexión inicial.

Compose arranca PostgreSQL 17 con un volumen persistente y monta los datos en modo de solo lectura. El inicializador ejecuta el importador transaccional solo al crear el clúster. Después concede al rol local de la API acceso de lectura al esquema. La comprobación por TCP espera a que termine la carga. La API arranca cuando la base está lista. Nginx puede iniciar de forma independiente.

## Lista local

Vite incluye `data/sample.json` desde la raíz del repositorio. La muestra se identifica como RM Centro y solo se presenta para su semana y canales, incluso al explorar **Todas las regiones**. En esa vista el sector queda en **Todos los sectores** y el catálogo conectado indica cuántas regiones tienen observaciones en la semana. Código de barras e ingreso manual conservan la última región concreta seleccionada. La conexión sustituye los resultados de búsqueda y conserva la lista.

Cada línea guarda una instantánea del producto, presentación, procedencia, cantidad, bloqueo, permiso de cambio y marca de compra en `localStorage` bajo `canasta-clara.lista.v1`. El precio personal en CLP prevalece hasta borrarlo. El subtotal suma únicamente presentaciones con precio y señala las pendientes. Los filtros no recalculan la lista. El presupuesto, la prioridad y la propuesta son temporales.

Las líneas nuevas tienen un UUID. Las antiguas reciben un identificador por posición al leerlas, que se conserva en la siguiente escritura. Cada edición relee la lista bajo un bloqueo de Web Locks del mismo origen. Sin Web Locks se mantiene la relectura, pero dos escrituras simultáneas no tienen garantía de exclusión mutua. Los cambios de cantidad se suman y las ediciones de campos independientes se combinan por línea. Ante un conflicto se conserva lo guardado y se ofrece recuperar la edición como copia. La aceptación de una propuesta requiere que la lista coincida con la comparada. El aviso consulta el registro por su identificador y cambia al confirmar o borrar la compra.

Cada referencia agregada usa la región, el sector y la semana de su resultado. Cuando la lista ya tiene una referencia ODEPA sin precio personal, una ficha de otro contexto desactiva su incorporación y ofrece volver a la región, sector y semana de esa referencia. Quitar la referencia o asignarle un precio personal permite usar otro contexto para las cotizaciones ODEPA activas.

Las referencias colaborativas incorporadas desde **Código de barras** guardan `community: true` y su mediana en `reference`, sin `source` de ODEPA. Se distinguen visualmente tanto de ODEPA como del precio personal, permanecen fijas frente al optimizador y se descuentan una sola vez del presupuesto disponible. Si el usuario ingresa un precio personal en esa línea, este reemplaza localmente a la mediana colaborativa sin publicar ningún reporte.

El cliente agrupa solo referencias de una zona y semana, multiplica las presentaciones por la cantidad cotizada y compara feria libre, supermercado y canales originales. El cliente envía los pesos del perfil como `economy`, `environment` y `fair`. Se descarta la respuesta si cambia la entrada o si el importe o la cantidad original difieren de la instantánea. Al aceptar, las líneas públicas se actualizan en orden y se reinician sus marcas y permisos de sustitución. Las líneas personales conservan sus datos.

## Optimización

`POST /api/optimizations` consulta una sola región, sector y semana. Revalida descripción exacta, unidad de venta, medida y canal contra el catálogo minorista. Solo compara cotizaciones con la misma fecha de cierre que la original de cada línea. El cliente debe comprobar la procedencia de sus instantáneas antes de agruparlas. Las líneas manuales y los precios personales permanecen en el dispositivo. Para combinarlos con referencias públicas, reservar su coste localmente antes de solicitar la optimización y bloquear el cálculo si falta un precio.

Se aceptan de 1 a 40 líneas, hasta seis canales incluidos los originales, presupuesto de 0 a 100 millones de CLP y cantidades enteras de 1 a 100.000 en g, ml o unidades (`unit`). El servicio libera la conexión antes de ejecutar los [algoritmos](algorithms.md) en Python puro. Devuelve 422 si falta una referencia, la entrada es inválida o el cálculo supera el límite de trabajo. Una compra inviable devuelve 200 con `proposal` nula, `minimum_clp` y `shortfall_clp`.

Las líneas mantienen el orden de entrada. Cada opción incluye cantidad comprada en la medida solicitada, coste en CLP e impacto decimal en kg CO₂e o nulo. `environment_unavailable` enumera desde 1 las líneas sin cobertura completa para puntuar. Cada subtotal ambiental incluye solo las líneas cubiertas. `avoided_kg_co2e` compara exclusivamente las líneas cubiertas en ambas canastas y es nulo si no hay coincidencias. Un valor negativo indica aumento.

`alternatives` devuelve un ranking para cada línea, incluso ante presupuesto insuficiente. Cada opción incluye los motivos del perfil, `delta_clp` y `delta_kg_co2e` (opción menos original, con huella nula si falta un factor), `balance_if_only_change_clp` (negativo ante faltante) y `minimum_with_option_clp` (el mínimo si se fija solo esa opción). Estos importes corresponden al presupuesto ODEPA de la solicitud. La interfaz incorpora después los precios personales reservados localmente.

El campo opcional `choice` identifica una opción por `line` desde 1, `description` y `channel`. La API vuelve a validar la disponibilidad, el bloqueo, el permiso de sustitución y las reglas del perfil. Una elección fuera de las opciones permitidas devuelve 422. La elección fija una línea para la propuesta recalculada, mientras la referencia original y los rankings se mantienen como base de comparación.

`POST /api/optimizations/profiles` acepta la misma canasta y devuelve un resultado por nombre de perfil. Los cuatro conjuntos de pesos predefinidos sustituyen los pesos individuales. Una sola consulta y una preparación de candidatos alimentan cuatro ejecuciones independientes del cálculo. El cliente conserva los resultados en memoria para cambiar de perfil. Probar una opción recalcula el conjunto con esa restricción y quitarla recupera el conjunto inicial.

El ejemplo monta una lista temporal independiente con las referencias de la muestra. No lee ni escribe la lista persistente ni permite registrar comparaciones o compras. Al cerrarlo se descarta su estado. La edición personal sigue montada durante la simulación.

En **Ver alternativas**, **Probar esta opción** actualiza la vista previa sin escribir la lista. Se puede quitar la elección o probar otra. **Aceptar solo este cambio** guarda la línea elegida y conserva las demás. La interfaz avisa si ese cambio deja la lista sobre el presupuesto. **Aplicar cambios a mi lista** guarda la canasta completa cuando es viable y **Mantener mi lista** cierra la comparación. La elección de la vista previa es temporal. El bloqueo de una línea sigue controlándose en la lista.

## Historial personal

El historial conserva cada comparación guardada en `localStorage` bajo `canasta-clara.historial.v1.<id>`. Registra fecha, prioridad, presupuesto y las dos canastas con precios, presentaciones, cantidades, huella estimada por línea y procedencia. Un cambio individual conserva las opciones originales de las demás líneas. El historial se puede consultar con la API desconectada y su contenido permanece en el navegador. Editar la lista o actualizar el catálogo deja intactas las instantáneas.

Guardar una simulación requiere una propuesta viable. Aceptar la propuesta completa o un cambio individual registra la opción aceptada. Si ya se guardó esa propuesta completa como simulación, la aceptación actualiza el mismo registro. La confirmación explícita registra una fecha de compra una sola vez por identificador. Las simulaciones y las propuestas aceptadas pendientes quedan fuera de los totales. Deshacer el registro retira la fecha de compra y conserva la instantánea pendiente. Borrar un registro elimina su instantánea del dispositivo y actualiza el acumulado.

El período usa días locales inclusivos. Las compras entran por fecha de confirmación y las simulaciones por fecha de comparación. El ahorro neto suma «costo base menos costo elegido» en CLP. Un ahorro negativo representa un costo adicional. La variación suma «huella elegida menos huella base» solo para pares de líneas con ambas estimaciones. La cobertura indica cuántas líneas tienen un par comparable sobre el total de líneas de las compras del período. Si no hay pares se muestra «Sin cobertura comparable». Los precios personales entran en los importes y carecen de estimación ambiental.

## Instalación y uso sin conexión

El manifiesto define la identidad en `/` y la apertura independiente. El build de Vite emite `sw.js` en la raíz con una versión derivada del contenido del worker, el HTML, los recursos compilados, el manifiesto y los iconos. El worker guarda esa lista de archivos completa antes de activarse. Sirve la entrada y los recursos de la versión activa desde su caché. La primera visita requiere HTTPS o localhost y tiempo para terminar la instalación del worker.

Una versión nueva se descarga en una caché propia y espera hasta que se cierren los clientes de la anterior. La interfaz avisa cuando está lista. Al activarse, elimina las cachés anteriores del sitio. La lista y el historial siguen en `localStorage`, que tiene un ciclo independiente del worker. [Ciclo de vida de los service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers).

Para revertir entre versiones de la PWA, publicar el build anterior completo con `/sw.js` en la misma URL. Si se retira la PWA, publicar primero en esa ruta un worker de retiro que elimine las cachés de Canasta Clara y cancele su registro.

Solo se guardan archivos del sitio, incluida la muestra histórica incorporada en el build. Las lecturas de API pasan por la red con `cache: 'no-store'`. Las comparaciones y los aportes se envían desde la interfaz tras una acción explícita, sin cola ni reenvío por reconexión. El navegador informa cambios de conexión y la interfaz comprueba `/api/coverage` al iniciar, tras reconectar y ante fallos de transporte. Mientras se recupera el servidor, el sitio ofrece la muestra fechada y los datos ya elegidos por el usuario como referencias guardadas. Al recuperar cobertura se vuelve a consultar el catálogo.

## Despliegue en Render

Conectar ambos servicios a `main` desde la raíz del repositorio y seleccionar **After CI Checks Pass**. Render consulta los resultados de GitHub Actions directamente. Verificar el primer commit antes de crear los servicios.

| Servicio | Configuración |
|---|---|
| Static Site | Node 24, comando `cd frontend && npm ci && npm run build`, directorio de publicación `frontend/dist`. Definir `VITE_API_URL` con la URL HTTPS pública de la API sin barra final ni `/api`. Recompilar si cambia. |
| Web Service | Docker con `backend/Dockerfile`, contexto `.` y comprobación de salud `/api/health`. Render asigna `PORT`. Configurar `WEB_ORIGIN` con el origen HTTPS exacto del sitio. |

Guardar `DATABASE_URL` solo en el Web Service con el [lector de PostgreSQL](../data/README.md#base-administrada). Añadir el certificado de la CA como archivo secreto `supabase.crt` y usar `sslmode=verify-full&sslrootcert=/etc/secrets/supabase.crt` en la conexión. Las variables `VITE_*` son públicas. Las credenciales de Compose son solo para desarrollo.

Si la API gratuita está suspendida por inactividad, la muestra permite editar la lista mientras se restablece la conexión. Si se agotan los intentos automáticos, pulsar **Reintentar**. Verificar el origen permitido y el estado de la API si la conexión no se recupera.

Para Supabase usar un esquema privado, conexión cifrada y credenciales de servidor. No exponer cadenas de conexión al frontend. Mantener los precios personales fuera del catálogo compartido y de las solicitudes de optimización.

El contenedor de la API desactiva el registro de accesos de Uvicorn para evitar guardar búsquedas y códigos de barras. SQLAlchemy oculta los parámetros de consulta y la validación de configuración omite los valores recibidos en los mensajes de error. Estas medidas no cubren registros de proxies externos. Para comprobar disponibilidad usar `GET /api/health`.

CORS limita la lectura desde navegadores al origen indicado en `WEB_ORIGIN`, sin ruta. Los clientes externos al navegador pueden consultar la API pública. El servidor valida la canasta y rechaza campos adicionales, incluidos precios personales.

## Cuotas de la API

Las cuotas son independientes por dirección IP y operación. Cada solicitud admitida ocupa un lugar durante 60 segundos, incluso si el resultado viene de caché o termina en error. Ante exceso, la API devuelve 429 y `Retry-After` en segundos, visible desde el origen web autorizado. La interfaz conserva la lista y permite reintentar. `GET /api/health` y las comprobaciones CORS quedan fuera de las cuotas.

| Variable | Solicitudes por minuto | Operación y criterio |
|---|---:|---|
| `CATALOG_REQUESTS_PER_MINUTE` | 90 | `GET /api/catalog`, `GET /api/coverage`, `GET /api/price-series`, `GET /api/products/{code}/price-summary` y `GET /api/products/{code}/prices` comparten cuota de lectura en PostgreSQL. |
| `OPTIMIZATION_REQUESTS_PER_MINUTE` | 30 | Cuota compartida de `POST /api/optimizations` y `POST /api/optimizations/profiles`. Da margen para comparar repetidamente presupuestos y perfiles y limita la frecuencia del cálculo. |
| `BARCODE_REQUESTS_PER_MINUTE` | 10 | `GET /api/products/{code}`. Cada consulta requiere enviar el formulario. Se aplica también a fichas en caché. |
| `PRICE_REPORT_REQUESTS_PER_MINUTE` | 5 | `POST /api/price-reports`. Acota el registro voluntario de precios observados por dirección IP. |

Los valores aceptan enteros de 1 a 300. Compose lee las variables del entorno o de `.env`. En Render se pueden ajustar en el entorno del Web Service. Cada operación conserva en memoria hasta 4.096 direcciones por proceso y descarta las entradas vencidas al recibir otra solicitud de esa operación. Al llenarse, una dirección nueva recibe 429 hasta que expire una entrada. El reinicio borra el estado. El contenedor usa un proceso de Uvicorn. Varias réplicas tendrían cuotas independientes, incluida la cuota externa de Open Food Facts.

En local se usa la IP de la conexión. En Render, la variable automática `RENDER=true` habilita `CF-Connecting-IP`, la IP única que el borde de Cloudflare entrega al origen detrás del ingreso administrado. La API valida el valor y usa la IP de conexión si falta, viene duplicado o es inválido. El contenedor deshabilita la interpretación automática de encabezados de proxy por Uvicorn. Este modo presupone que el tráfico público pasa por el borde administrado de Render. Si cambia la topología, verificar en un entorno de pruebas qué encabezado entrega el ingreso y si reemplaza valores enviados por el cliente. Las personas que comparten una IP también comparten cuota. Las direcciones se usan en memoria y la aplicación no las persiste. [Ingreso de Render](https://render.com/articles/how-render-handles-ddos-attacks) · [Encabezados de Cloudflare](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip) · [Variables de Render](https://render.com/docs/environment-variables).

## Cobertura y fallos

`GET /api/products/{code}` permite 8, 12, 13 o 14 dígitos y consulta [Open Food Facts v3](https://openfoodfacts.github.io/openfoodfacts-server/api/) al enviar el formulario. Se valida el formato sin comprobar el dígito verificador. Las fichas pueden carecer de nombre, marca, cantidad, Nutri-Score o Green-Score. Ninguna ficha recibe precios de ODEPA. Las calificaciones provienen del proveedor y son independientes del factor de emisiones por categoría.

El adaptador usa identificación de aplicación, espera de red de cinco segundos y un máximo compartido de 15 consultas externas por minuto por proceso. Mantiene hasta 256 resultados o ausencias por 15 minutos. Los aciertos en caché consumen solo cuota de la API. Se distinguen código desconocido (404), límite (429), error externo (502) y espera agotada (504). El ingreso manual y la consulta colaborativa local siguen disponibles ante fallos del proveedor externo.

Validar cantidades, presupuesto, tamaños de entrada y procedencia de precios. Acotar solicitudes externas y trabajo del optimizador. Devolver errores accionables y distinguir una canasta inviable de una caída del servicio.

## Precios colaborativos

Los aportes voluntarios de precios por código de barras residen en el esquema independiente `community` (`community.price_reports`), administrado con `scripts/migrate_community.py` (`up`, `down` y `purge`). La creación o reversión de `community` deja intactos `catalog` y el rol `reader`.

- **Separación de permisos.** `reader` (`DATABASE_URL`) conserva acceso exclusivo de lectura sobre `catalog` y ningún permiso sobre `community`. El rol dedicado `community_app` (`COMMUNITY_DATABASE_URL`, `statement_timeout = 5s`) solo posee `USAGE` en `community`, `SELECT, INSERT` sobre `community.price_reports` y `USAGE` en su secuencia, sin `UPDATE`, `DELETE`, `TRUNCATE` ni visibilidad sobre `catalog`.
- **Activación explícita.** `COMMUNITY_PRICES_ENABLED` es `false` por defecto en la configuración de la API (y `true` en Compose local). Habilitarlo exige configurar `COMMUNITY_DATABASE_URL` y `COMMUNITY_HMAC_SECRET` (mínimo 16 caracteres). Cuando está deshabilitado, las rutas colaborativas devuelven HTTP 503 con `detail.code = community_disabled`. La interfaz mantiene Open Food Facts y el ingreso privado disponibles. Otros fallos de consulta permiten reintentar la referencia regional.
- **Identidad, privacidad y retención.** La aplicación no tiene cuentas de usuario ni asume que cada navegador o pestaña equivale a una persona. El servidor deriva `reporter_hash` mediante `HMAC-SHA256(COMMUNITY_HMAC_SECRET, origen)` sobre la IPv4 normalizada o el prefijo IPv6 `/64`. No se almacenan direcciones IP ni identificadores en el navegador: distintas sesiones o navegadores detrás de una misma conexión comparten un único origen seudónimo, y la interfaz declara expresamente que el conteo corresponde a orígenes de red distintos. Los precios personales de **Mi lista** nunca generan envíos; `POST /api/price-reports` requiere acción separada y `consent: true`. La ventana activa es de 30 días y los registros con más de 90 días pueden purgarse administrativamente (`migrate_community.py purge`).
- **Validación y lecturas agregadas.** `POST /api/price-reports` valida código de 8, 12, 13 o 14 dígitos, fecha observada entre hoy y hace 30 días, precio entero minorista (`50` a `500.000` CLP), relación plausible con masa o volumen, ausencia de desvío extremo (`> 20×` o `< 0,1×`) respecto de una mediana vigente y unicidad diaria por origen, producto, formato normalizado, región, comuna y tienda (`409` en reintentos duplicados). `GET /api/products/{code}/price-summary` y `GET /api/products/{code}/prices` excluyen filas `rejected` y vencidas, toman solo el reporte más reciente por `reporter_hash` en cada grupo y publican mediana y rango central únicamente desde cinco orígenes distintos; las tiendas o comunas con menos de cinco orígenes no se exponen.

## Disponibilidad de sustituciones y demostración

GET /api/substitutions recibe region_id, sector, week y channels repetido. Devuelve destinos y motivos por descripción. El optimizador valida allowed_targets por línea contra las mismas reglas y cotizaciones. allow_fruit_swap conserva exclusivamente el par Fuji royal y plátano. Las listas anteriores se leen sin migración y pueden carecer de rango y factor hasta actualizar la referencia.

GET /api/community-example calcula una mediana en memoria con registros ficticios y el agregador habitual. Es independiente de la conexión de aportes. El panel mensual agrupa compras por fecha local de confirmación. Para intervalos mayores de diez años solo presenta meses con compras.
