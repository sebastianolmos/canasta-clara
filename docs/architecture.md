# Arquitectura y decisiones

## Catálogo implementado

ODEPA aporta observaciones semanales. El importador normaliza unidades y asocia factores ambientales por categoría. PostgreSQL conserva tres entidades bajo el esquema catalog.

- markets identifica una combinación de región, sector y canal. No identifica una sucursal.
- products conserva descripción, variedad, calidad y presentación. El nombre base sirve para buscar.
- prices vincula un mercado y una presentación con una semana, un rango y un promedio en CLP.

El índice principal comienza con mercado y semana para recuperar candidatos antes de optimizar. Los identificadores numéricos son internos al corte. Para conservar selecciones entre actualizaciones, usar claves de negocio o una versión de catálogo y revalidar los artículos.

## Diseño de la aplicación

React, TypeScript y Vite servirán la interfaz responsive. FastAPI consultará PostgreSQL y expondrá búsqueda, análisis, ficha por código, comparación y optimización. La lógica de cálculo no requiere acceso a red. El catálogo público se consulta con permisos de lectura. La carga usa credenciales distintas.

El sitio estático de Render podrá mostrar data/sample.json, aceptar cambios de cantidades y calcular el subtotal mientras se inicia la API. Mostrar la fecha de la muestra y ofrecer reintento ante fallos. Conservar las ediciones al conectar. Las recomendaciones personalizadas requieren respuesta del servidor. Localmente, Vite podrá usar un proxy. En producción limitar CORS al origen del sitio.

Para Supabase usar un esquema privado, conexión cifrada y credenciales de servidor. No exponer cadenas de conexión al frontend. Separar el modo de precios personales del catálogo compartido. Guardar lista, precios y preferencias solo en el navegador. Un cálculo remoto puede recibir esos importes de forma transitoria sin persistirlos ni registrarlos en logs.

## Cobertura y fallos

La selección de región debe admitir las 16 regiones. Ofrecer precios personales en zonas sin observaciones y permitir elegir explícitamente otra referencia. Mostrar semanas y sectores con datos reales. Excluir por defecto mercados mayoristas, formatos de volumen y canales no seleccionados.

Consultar Open Food Facts por código bajo demanda con identificación de la aplicación, límites y tiempo de espera. Una ficha externa puede carecer de precio, cantidad o factor. Permitir análisis parcial y solicitar datos faltantes. No atribuir el promedio de un alimento a un código de barras. Mantener estas fichas separadas de la distribución del catálogo.

Validar cantidades, presupuesto, tamaños de entrada y procedencia de precios. Acotar solicitudes externas y trabajo del optimizador. Devolver errores accionables y distinguir una canasta inviable de una caída del servicio.
