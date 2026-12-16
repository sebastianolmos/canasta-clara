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

SQLAlchemy limita primero por mercado y semana. Con 429 presentaciones en el histórico completo, la búsqueda por palabras sin tildes y la paginación se resuelven en Python sobre ese corte. La API devuelve 50 elementos por defecto y hasta 100 por página. La interfaz solicita 10. FastAPI valida las respuestas con Pydantic y publica el contrato en `/openapi.json`.

`GET /api/health` comprueba la lectura de al menos un precio. Los fallos de acceso a PostgreSQL producen HTTP 503 sin exponer la cadena de conexión. El navegador limita la espera a doce segundos por solicitud y reintenta la conexión inicial.

Compose arranca PostgreSQL 17 con un volumen persistente y monta los datos en modo de solo lectura. El inicializador ejecuta el importador transaccional solo al crear el clúster. Después concede al rol local de la API acceso de lectura al esquema. La comprobación por TCP espera a que termine la carga. La API arranca cuando la base está lista. Nginx puede iniciar de forma independiente.

## Lista local

Vite incluye `data/sample.json` desde la raíz del repositorio. La muestra se identifica como RM Centro y solo se presenta para su semana y canales. Cambiar a otra zona sin cobertura mantiene disponible el ingreso personal. La conexión sustituye los resultados de búsqueda y conserva la lista.

Cada línea guarda una instantánea del producto, presentación, procedencia y cantidad en `localStorage` bajo `canasta-clara.lista.v1`. Las referencias ODEPA conservan zona, canal, semana e importe original. El precio personal en CLP prevalece hasta borrarlo. El subtotal suma únicamente presentaciones con precio y señala las pendientes. Los cambios de filtro no recalculan la lista. Antes de optimizar habrá que revalidar las referencias y unidades.

## Despliegue previsto

Para el sitio estático de Render mantener la raíz del repositorio como contexto, ejecutar `cd frontend && npm ci && npm run build` y publicar `frontend/dist`. Configurar `VITE_API_URL` durante la compilación. El servicio web independiente usará `backend/Dockerfile` desde la raíz, con `PORT`, `WEB_ORIGIN` y `DATABASE_URL` en ejecución. CORS admite un único origen. Las credenciales de Compose son solo para el entorno local.

Para Supabase usar un esquema privado, conexión cifrada y credenciales de servidor. No exponer cadenas de conexión al frontend. Separar el modo de precios personales del catálogo compartido. Guardar lista, precios y preferencias solo en el navegador. Un cálculo remoto puede recibir esos importes de forma transitoria sin persistirlos ni registrarlos en logs.

## Cobertura y fallos

`GET /api/products/{code}` permite 8, 12, 13 o 14 dígitos y consulta [Open Food Facts v3](https://openfoodfacts.github.io/openfoodfacts-server/api/) al enviar el formulario. Se valida el formato sin comprobar el dígito verificador. Las fichas pueden carecer de nombre, marca, cantidad, Nutri-Score o Green-Score. Ninguna ficha recibe precios de ODEPA. Las calificaciones provienen del proveedor y son independientes del factor de emisiones por categoría.

El adaptador usa identificación de aplicación, espera de red de cinco segundos y un máximo de 15 consultas externas por minuto por proceso. Mantiene hasta 256 resultados o ausencias por 15 minutos. Si se escala a varios procesos habrá que coordinar el límite por IP. Se distinguen código desconocido (404), límite (429), error externo (502) y espera agotada (504). El ingreso manual sigue disponible.

Validar cantidades, presupuesto, tamaños de entrada y procedencia de precios. Acotar solicitudes externas y trabajo del optimizador. Devolver errores accionables y distinguir una canasta inviable de una caída del servicio.
