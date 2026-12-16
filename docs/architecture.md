# Arquitectura y decisiones

## Catálogo implementado

ODEPA aporta observaciones semanales. El importador normaliza unidades y asocia factores ambientales por categoría. PostgreSQL conserva tres entidades bajo el esquema catalog.

- markets identifica una combinación de región, sector y canal. No identifica una sucursal.
- products conserva descripción, variedad, calidad y presentación. El nombre base sirve para buscar.
- prices vincula un mercado y una presentación con una semana, un rango y un promedio en CLP.

El índice principal comienza con mercado y semana para recuperar candidatos antes de optimizar. Los identificadores numéricos son internos al corte. Para conservar selecciones entre actualizaciones, usar claves de negocio o una versión de catálogo y revalidar los artículos.

## Consulta de precios

React y TypeScript consumen `GET /api/catalog`. La consulta SQLAlchemy empareja por presentación, región, sector y fechas los promedios en CLP de feria libre y supermercado. Por ahora se fija el período del 7 al 11 de diciembre de 2026 en RM Centro, incluso al cargar el histórico. Si falta un canal se omite el par. Sin coincidencias se devuelve una lista vacía. FastAPI valida las respuestas con Pydantic y publica el contrato en `/openapi.json`.

`GET /api/health` comprueba la lectura de al menos un precio. Los fallos de acceso a PostgreSQL producen HTTP 503 sin exponer la cadena de conexión. El navegador limita la espera a diez segundos y ofrece reintento.

Compose arranca PostgreSQL 17 con un volumen persistente y monta los datos en modo de solo lectura. El inicializador ejecuta el importador transaccional solo al crear el clúster. Después concede al rol local de la API acceso de lectura al esquema. La comprobación por TCP espera a que termine la carga. La API arranca cuando la base está lista y Nginx sirve el build de Vite cuando responde la API.

## Despliegue previsto

El sitio estático de Render podrá compilarse desde `frontend` con `npm ci && npm run build` y publicar `dist`. Configurar `VITE_API_URL` durante la compilación. El servicio web independiente usará `backend/Dockerfile` desde la raíz, con `PORT`, `WEB_ORIGIN` y `DATABASE_URL` en ejecución. CORS admite un único origen. Las credenciales de Compose son solo para el entorno local.

En una etapa posterior el sitio podrá mostrar data/sample.json y aceptar cambios mientras arranca la API. Conservar las ediciones al conectar. Las recomendaciones personalizadas requieren respuesta del servidor. Mantener los cálculos independientes de la red.

Para Supabase usar un esquema privado, conexión cifrada y credenciales de servidor. No exponer cadenas de conexión al frontend. Separar el modo de precios personales del catálogo compartido. Guardar lista, precios y preferencias solo en el navegador. Un cálculo remoto puede recibir esos importes de forma transitoria sin persistirlos ni registrarlos en logs.

## Cobertura y fallos

La selección de región debe admitir las 16 regiones. Ofrecer precios personales en zonas sin observaciones y permitir elegir explícitamente otra referencia. Mostrar semanas y sectores con datos reales. Excluir por defecto mercados mayoristas, formatos de volumen y canales no seleccionados.

Consultar Open Food Facts por código bajo demanda con identificación de la aplicación, límites y tiempo de espera. Una ficha externa puede carecer de precio, cantidad o factor. Permitir análisis parcial y solicitar datos faltantes. No atribuir el promedio de un alimento a un código de barras. Mantener estas fichas separadas de la distribución del catálogo.

Validar cantidades, presupuesto, tamaños de entrada y procedencia de precios. Acotar solicitudes externas y trabajo del optimizador. Devolver errores accionables y distinguir una canasta inviable de una caída del servicio.
